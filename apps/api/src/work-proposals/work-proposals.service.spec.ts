// Stub the deep import chain (database -> entities -> @src alias) that
// otherwise breaks Jest. We test the WorkProposalsApiService glue with
// fully mocked deps; deeper service correctness is covered in the agent
// package's own tests.
jest.mock(
    '@ever-works/agent/database',
    () => ({
        UserRepository: class {},
    }),
    { virtual: true },
);

jest.mock(
    '@ever-works/agent/entities',
    () => ({
        User: class {},
        WorkAgentPreference: class {},
    }),
    { virtual: true },
);

class StubRateLimitedError extends Error {
    constructor(_b: string, _c: number, _m: number) {
        super('rate-limited');
    }
}

jest.mock(
    '@ever-works/agent/user-research',
    () => ({
        DEFAULT_MAX_PENDING_WORK_PROPOSALS: 6,
        UserResearchRateLimitedError: StubRateLimitedError,
        UserResearchService: class {},
        WorkProposalService: class {},
        UserResearchLimitsService: class {},
        WorkProposalSource: {
            AUTO_SIGNUP: 'auto-signup',
            USER_REFRESH: 'user-refresh',
            DISCOVER: 'discover',
            SCHEDULED: 'scheduled',
            USER_MANUAL: 'user-manual',
            MISSION: 'mission',
        },
        WorkProposalStatus: {
            PENDING: 'pending',
            DISMISSED: 'dismissed',
            ACCEPTED: 'accepted',
            QUEUED: 'queued',
            BUILDING: 'building',
            FAILED: 'failed',
        },
    }),
    { virtual: true },
);

// Phase 1 PR B — WorkProposalsApiService now injects WorkAgentService.
// Stub the barrel for the same deep-import-chain reason as the others.
jest.mock(
    '@ever-works/agent/work-agent',
    () => ({
        DEFAULT_AUTO_GENERATE_CADENCE_MINUTES: 60,
        parseAutoGenerateCadenceMinutes: (cadence: string | null | undefined) => {
            const match = /^\*\/(\d+)\s+\*\s+\*\s+\*\s+\*$/.exec(cadence?.trim() ?? '');
            if (!match) return null;
            const minutes = Number(match[1]);
            return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : null;
        },
        WorkAgentService: class WorkAgentService {},
    }),
    { virtual: true },
);

import { ConflictException, ForbiddenException } from '@nestjs/common';
import { WorkProposalsApiService } from './work-proposals.service';

const flushMicrotasks = () => new Promise((r) => setImmediate(r));

describe('WorkProposalsApiService', () => {
    const makeDeps = () => {
        const research = { research: jest.fn().mockResolvedValue({ status: 'completed' }) };
        const proposals = {
            countPending: jest.fn().mockResolvedValue(0),
            generate: jest.fn().mockResolvedValue({ status: 'generated', proposals: [] }),
            list: jest.fn().mockResolvedValue([]),
            dismiss: jest.fn().mockResolvedValue(true),
            delete: jest.fn().mockResolvedValue({ deleted: true }),
            markAccepted: jest.fn().mockResolvedValue(true),
            getForUser: jest.fn().mockResolvedValue({ id: 'p1' }),
        };
        const limits = {
            assertCanRun: jest.fn().mockResolvedValue(undefined),
            canRun: jest.fn().mockResolvedValue(true),
        };
        const users = {
            findById: jest.fn(),
            update: jest.fn().mockResolvedValue(undefined),
        };
        const userOrmRepo = { find: jest.fn().mockResolvedValue([]) };
        const workAgentPreferences = { find: jest.fn().mockResolvedValue([]) };
        const config = { get: jest.fn((_k: string, d: unknown) => d) };
        const workAgent = {
            createBuildRequest: jest.fn().mockResolvedValue({
                buildRequest: { id: 'g1', instruction: '', status: 'waiting-for-approval' },
                run: { id: 'r1' },
            }),
            getPreferences: jest.fn().mockResolvedValue({
                enabled: false,
                autoApproveLowImpact: false,
                dailySuggestionsEnabled: true,
                guardrails: {},
                autoGenerateCadence: null,
                autoGenerateBatchSize: null,
                autoBuildThrottlePerDay: null,
                missionDefaultOutstandingCap: null,
                maxAutoRetries: 2,
                backoffSeconds: 60,
                exponentialBackoffFactor: 2.0,
                accountWideMonthlyCapCents: null,
                accountWideAllowOverage: true,
            }),
        };
        const taskLock = {
            isLocked: jest.fn().mockResolvedValue(false),
            runExclusive: jest.fn(async (_key: string, fn: () => Promise<void>) => ({
                acquired: true,
                result: await fn(),
            })),
        };
        const dispatcher = { enqueue: jest.fn().mockResolvedValue({ handleId: 'h1' }) };
        const buildChoices = {
            options: jest.fn().mockResolvedValue({ plugins: [], works: [] }),
            resolve: jest.fn().mockResolvedValue({ buildKind: 'blog' }),
            turnOnPlugins: jest.fn().mockResolvedValue([]),
        };
        const ideaBuilds = { startImprovement: jest.fn().mockResolvedValue(undefined) };
        const svc = new WorkProposalsApiService(
            research as never,
            proposals as never,
            limits as never,
            users as never,
            userOrmRepo as never,
            workAgentPreferences as never,
            config as never,
            workAgent as never,
            taskLock as never,
            dispatcher as never,
            undefined,
            buildChoices as never,
            ideaBuilds as never,
        );
        return {
            svc,
            research,
            proposals,
            limits,
            users,
            userOrmRepo,
            workAgentPreferences,
            config,
            workAgent,
            taskLock,
            dispatcher,
            buildChoices,
            ideaBuilds,
        };
    };

    it('queues a refresh when caps are within budget', async () => {
        const { svc, research, proposals } = makeDeps();
        const result = await svc.refresh('u1');
        expect(result.status).toBe('queued');
        await flushMicrotasks();
        await flushMicrotasks();
        expect(research.research).toHaveBeenCalledWith('u1', {
            timeoutMs: 1_800_000,
            maxSteps: 14,
        });
        expect(proposals.generate).toHaveBeenCalledWith('u1', {
            source: 'user-refresh',
            suppressLowConfidence: true,
            maxPendingProposals: 6,
            targetCount: null,
        });
    });

    it('allows low-confidence proposals for auto-signup runs', async () => {
        const { svc, proposals } = makeDeps();

        await svc.refresh('u1', 'auto-signup' as never);
        await flushMicrotasks();
        await flushMicrotasks();

        expect(proposals.generate).toHaveBeenCalledWith('u1', {
            source: 'auto-signup',
            suppressLowConfidence: false,
            maxPendingProposals: 6,
            targetCount: null,
        });
    });

    it('runs refresh pipelines through the distributed per-user lock', async () => {
        const { svc, taskLock } = makeDeps();

        await svc.refresh('u1');
        await flushMicrotasks();
        await flushMicrotasks();

        expect(taskLock.runExclusive).toHaveBeenCalledWith(
            'work-proposals:pipeline:u1',
            expect.any(Function),
            expect.objectContaining({ ttlMs: 7_200_000 }),
        );
    });

    it('passes configured research timeout and step limits to the agent', async () => {
        const { svc, research, config } = makeDeps();
        config.get.mockImplementation((key: string, d: unknown) => {
            if (key === 'USER_RESEARCH_TIMEOUT_MS') return '600000';
            return d;
        });

        await svc.refresh('u1');
        await flushMicrotasks();
        await flushMicrotasks();

        expect(research.research).toHaveBeenCalledWith('u1', {
            timeoutMs: 600_000,
            maxSteps: 14,
        });
    });

    it('returns at-limit before spending research tokens when pending proposals are full', async () => {
        const { svc, proposals, research } = makeDeps();
        proposals.countPending.mockResolvedValue(6);

        const result = await svc.refresh('u1');

        expect(result.status).toBe('at-limit');
        expect(research.research).not.toHaveBeenCalled();
    });

    it('returns rate-limited when cap is exceeded', async () => {
        const { svc, limits } = makeDeps();
        limits.assertCanRun.mockRejectedValue(new StubRateLimitedError('maxRunsPerDay', 3, 3));
        const result = await svc.refresh('u1');
        expect(result.status).toBe('rate-limited');
    });

    it('skips scheduled users whose auto-generate cadence is not due', async () => {
        const { svc, userOrmRepo, research } = makeDeps();
        const researchedAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
        userOrmRepo.find.mockResolvedValue([
            {
                id: 'u1',
                updatedAt: new Date(researchedAt),
                inferredInterests: { researchedAt },
            },
        ]);

        const result = await svc.runScheduledBatch();

        expect(result).toMatchObject({ candidates: 1, due: 0, queued: 0, skipped: 1 });
        expect(research.research).not.toHaveBeenCalled();
    });

    it('queues scheduled users when their auto-generate cadence has elapsed', async () => {
        const { svc, userOrmRepo, workAgentPreferences, research } = makeDeps();
        const researchedAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
        userOrmRepo.find.mockResolvedValue([
            {
                id: 'u1',
                updatedAt: new Date(researchedAt),
                inferredInterests: { researchedAt },
            },
        ]);
        workAgentPreferences.find.mockResolvedValue([
            {
                userId: 'u1',
                dailySuggestionsEnabled: true,
                autoGenerateCadence: '*/15 * * * *',
            },
        ]);

        const result = await svc.runScheduledBatch();
        await flushMicrotasks();
        await flushMicrotasks();

        expect(result).toMatchObject({ candidates: 1, due: 1, queued: 1, skipped: 0 });
        expect(research.research).toHaveBeenCalledWith('u1', {
            timeoutMs: 1_800_000,
            maxSteps: 14,
        });
    });

    it('skips proposal generation when research did not complete', async () => {
        const { svc, research, proposals } = makeDeps();
        research.research.mockResolvedValue({ status: 'no-data' });
        await svc.refresh('u1');
        await flushMicrotasks();
        await flushMicrotasks();
        expect(proposals.generate).not.toHaveBeenCalled();
    });

    it('getRefreshStatus reports researching=false and canRefresh=true on a fresh user', async () => {
        const { svc } = makeDeps();
        await expect(svc.getRefreshStatus('u1')).resolves.toEqual({
            researching: false,
            canRefresh: true,
        });
    });

    it('getRefreshStatus reports researching=true when another instance holds the pipeline lock', async () => {
        const { svc, taskLock } = makeDeps();
        taskLock.isLocked.mockResolvedValue(true);

        await expect(svc.getRefreshStatus('u1')).resolves.toEqual({
            researching: true,
            canRefresh: true,
        });
    });

    it('getRefreshStatus reports canRefresh=false when pending proposal limit is reached', async () => {
        const { svc, proposals } = makeDeps();
        proposals.countPending.mockResolvedValue(6);

        await expect(svc.getRefreshStatus('u1')).resolves.toEqual({
            researching: false,
            canRefresh: false,
            refreshDisabledReason: 'at-limit',
        });
    });

    it('getRefreshStatus reports canRefresh=false when daily limit reached', async () => {
        const { svc, limits } = makeDeps();
        limits.canRun.mockResolvedValue(false);
        await expect(svc.getRefreshStatus('u1')).resolves.toEqual({
            researching: false,
            canRefresh: false,
            refreshDisabledReason: 'rate-limited',
        });
    });

    it('getRefreshStatus reports researching=true while a run is in flight', async () => {
        // Relies on getRefreshStatus reading inFlight.has(userId) synchronously
        // before its first await — if that order ever changes, the pipeline
        // microtask queued by refresh() could drain first and inFlight would
        // be empty by the time we look. Reorder = flip; update the test then.
        const { svc } = makeDeps();
        await svc.refresh('u1');
        const status = await svc.getRefreshStatus('u1');
        expect(status.researching).toBe(true);
    });

    it('updates preferences via repo', async () => {
        const { svc, users } = makeDeps();
        await svc.updatePreferences('u1', true);
        expect(users.update).toHaveBeenCalledWith('u1', { userResearchOptOut: true });
    });

    it('ingestWorkCreated merges categories + tags into topics', async () => {
        const { svc, users } = makeDeps();
        users.findById.mockResolvedValue({
            inferredInterests: { topics: ['ai'], confidence: 'high' },
        });
        await svc.ingestWorkCreated('u1', { categories: ['design', 'ai'], tags: ['react'] });
        const call = users.update.mock.calls[0][1] as { inferredInterests: { topics: string[] } };
        expect(call.inferredInterests.topics).toEqual(
            expect.arrayContaining(['ai', 'design', 'react']),
        );
    });

    it('ingestWorkCreated is a no-op when there is no profile yet', async () => {
        const { svc, users } = makeDeps();
        users.findById.mockResolvedValue({ inferredInterests: null });
        await svc.ingestWorkCreated('u1', { categories: ['x'] });
        expect(users.update).not.toHaveBeenCalled();
    });

    it('delete forwards to the agent service with the caller as owner', async () => {
        const { svc, proposals } = makeDeps();
        await expect(svc.delete('u1', 'p1')).resolves.toEqual({ deleted: true });
        expect(proposals.delete).toHaveBeenCalledWith('u1', 'p1');
    });

    it('delete propagates the blocked 409 instead of swallowing it', async () => {
        const { svc, proposals } = makeDeps();
        const blocked = new ConflictException({ reason: 'idea-agents', count: 3 });
        proposals.delete.mockRejectedValue(blocked);
        await expect(svc.delete('u1', 'p1')).rejects.toBe(blocked);
    });

    describe('what a build is asked for', () => {
        const ideaIn = (status: string, overrides: Record<string, unknown> = {}) => ({
            id: 'p1',
            userId: 'u1',
            status,
            description: 'Reviews of garden tools',
            generatedPrompt: null,
            ...overrides,
        });
        const makeBuild = (status: string) => {
            const deps = makeDeps();
            const move = () => jest.fn().mockResolvedValue(ideaIn('queued'));
            const moves = {
                queueForBuild: move(),
                retryFailed: move(),
                beginRebuild: move(),
                recordBuildChoices: move(),
                acceptInternal: jest.fn().mockResolvedValue(true),
            };
            Object.assign(deps.proposals, moves);
            deps.proposals.getForUser.mockResolvedValue(ideaIn(status));
            return { ...deps, moves };
        };

        it.each([
            ['build', 'pending', 'queueForBuild'],
            ['retry', 'failed', 'retryFailed'],
            ['rebuild', 'accepted', 'beginRebuild'],
        ] as const)(
            '%s records the checked choices with the status move',
            async (method, status, move) => {
                const { svc, moves, buildChoices } = makeBuild(status);
                await svc[method]('u1', 'p1', { kind: 'blog' });
                expect(buildChoices.resolve).toHaveBeenCalledWith(
                    'u1',
                    expect.objectContaining({ id: 'p1' }),
                    { kind: 'blog' },
                );
                expect(moves[move]).toHaveBeenCalledWith('u1', 'p1', { buildKind: 'blog' });
            },
        );

        it('a build that asks for nothing checks and records nothing', async () => {
            const { svc, moves, buildChoices } = makeBuild('pending');
            await svc.build('u1', 'p1');
            expect(buildChoices.resolve).not.toHaveBeenCalled();
            expect(moves.queueForBuild).toHaveBeenCalledWith('u1', 'p1', {});
        });

        it('a refused choice leaves the Idea as it was', async () => {
            const { svc, moves, workAgent, buildChoices } = makeBuild('pending');
            buildChoices.resolve.mockRejectedValue(new ForbiddenException());
            await expect(svc.build('u1', 'p1', { targetWorkId: 'w9' })).rejects.toBeInstanceOf(
                ForbiddenException,
            );
            expect(moves.queueForBuild).not.toHaveBeenCalled();
            expect(workAgent.createBuildRequest).not.toHaveBeenCalled();
        });

        it('recordBuildChoices records without starting a build', async () => {
            const { svc, moves, workAgent } = makeBuild('pending');
            await svc.recordBuildChoices('u1', 'p1', { kind: 'blog' });
            expect(moves.recordBuildChoices).toHaveBeenCalledWith('u1', 'p1', {
                buildKind: 'blog',
            });
            expect(workAgent.createBuildRequest).not.toHaveBeenCalled();
        });

        it('recordBuildChoices takes a queued Idea: its build reads the choices when it starts', async () => {
            const { svc, moves } = makeBuild('queued');
            await svc.recordBuildChoices('u1', 'p1', { kind: 'blog' });
            expect(moves.recordBuildChoices).toHaveBeenCalledTimes(1);
        });

        it('recordBuildChoices refuses an Idea that is being built', async () => {
            const { svc, moves } = makeBuild('building');
            await expect(svc.recordBuildChoices('u1', 'p1', { kind: 'blog' })).rejects.toThrow(
                'This Idea is being built',
            );
            expect(moves.recordBuildChoices).not.toHaveBeenCalled();
        });

        it('accept turns the recorded plugins on for the linked Work', async () => {
            const { svc, proposals, buildChoices } = makeBuild('accepted');
            proposals.getForUser.mockResolvedValue(
                ideaIn('accepted', { buildPluginIds: ['web-search'] }),
            );
            await expect(svc.accept('u1', 'p1', 'w1')).resolves.toBe(true);
            expect(buildChoices.turnOnPlugins).toHaveBeenCalledWith('u1', 'w1', ['web-search']);
        });

        it('accept touches no plugin when none was chosen, or when the link is refused', async () => {
            const { svc, proposals, moves, buildChoices } = makeBuild('accepted');
            await svc.accept('u1', 'p1', 'w1');
            proposals.getForUser.mockResolvedValue(
                ideaIn('accepted', { buildPluginIds: ['web-search'] }),
            );
            moves.acceptInternal.mockResolvedValue(false);
            await expect(svc.accept('u1', 'p1', 'w1')).resolves.toBe(false);
            expect(buildChoices.turnOnPlugins).not.toHaveBeenCalled();
        });

        describe('improveWork', () => {
            const input = { targetWorkId: 'w1', pluginIds: ['web-search'] };
            const makeImprove = (status = 'pending') => {
                const deps = makeBuild(status);
                deps.users.findById.mockResolvedValue({ id: 'u1' });
                deps.buildChoices.resolve.mockResolvedValue({
                    targetWorkId: 'w1',
                    buildPluginIds: ['web-search'],
                });
                return deps;
            };

            it('checks and records, starts the update, then links the Idea', async () => {
                const { svc, moves, buildChoices, ideaBuilds, workAgent } = makeImprove();
                await expect(svc.improveWork('u1', 'p1', input)).resolves.toMatchObject({
                    id: 'p1',
                });

                expect(buildChoices.resolve).toHaveBeenCalledWith(
                    'u1',
                    expect.objectContaining({ id: 'p1' }),
                    input,
                );
                expect(ideaBuilds.startImprovement).toHaveBeenCalledWith(
                    expect.objectContaining({ id: 'p1' }),
                    { id: 'u1' },
                    'w1',
                );
                const order = [
                    moves.recordBuildChoices,
                    ideaBuilds.startImprovement,
                    moves.acceptInternal,
                ].map((mock) => mock.mock.invocationCallOrder[0]);
                expect(order).toEqual([...order].sort((a, b) => a - b));
                expect(workAgent.createBuildRequest).not.toHaveBeenCalled();
            });

            it('leaves the Idea unlinked when the update cannot start', async () => {
                const { svc, moves, ideaBuilds } = makeImprove();
                ideaBuilds.startImprovement.mockRejectedValue(
                    new ConflictException('Already generating'),
                );
                await expect(svc.improveWork('u1', 'p1', input)).rejects.toThrow(
                    'Already generating',
                );
                expect(moves.acceptInternal).not.toHaveBeenCalled();
            });

            it('reports a failed link after the update started', async () => {
                const { svc, moves, ideaBuilds } = makeImprove();
                moves.acceptInternal.mockRejectedValue(new Error('Database unavailable'));
                await expect(svc.improveWork('u1', 'p1', input)).rejects.toThrow(
                    'Database unavailable',
                );
                expect(ideaBuilds.startImprovement).toHaveBeenCalledTimes(1);
            });

            it('starts nothing on a Work the person may not edit', async () => {
                const { svc, moves, buildChoices, ideaBuilds } = makeImprove();
                buildChoices.resolve.mockRejectedValue(new ForbiddenException());
                await expect(svc.improveWork('u1', 'p1', input)).rejects.toBeInstanceOf(
                    ForbiddenException,
                );
                expect(moves.recordBuildChoices).not.toHaveBeenCalled();
                expect(ideaBuilds.startImprovement).not.toHaveBeenCalled();
            });

            it('refuses an Idea that is being built', async () => {
                const { svc, ideaBuilds } = makeImprove('building');
                await expect(svc.improveWork('u1', 'p1', input)).rejects.toThrow(
                    'This Idea is being built',
                );
                expect(ideaBuilds.startImprovement).not.toHaveBeenCalled();
            });

            it('takes a queued Idea only while no build runs on its own', async () => {
                const { svc, ideaBuilds, workAgent } = makeImprove('queued');
                await svc.improveWork('u1', 'p1', input);
                expect(ideaBuilds.startImprovement).toHaveBeenCalledTimes(1);

                const previous = { ...process.env };
                process.env.EVER_WORKS_IDEA_BUILD_EXECUTOR_ENABLED = 'true';
                process.env.EVER_WORKS_IDEA_BUILD_EXECUTOR_DRY_RUN = 'false';
                workAgent.getPreferences.mockResolvedValue({
                    enabled: true,
                    guardrails: { dryRunByDefault: false },
                } as never);
                try {
                    await expect(svc.improveWork('u1', 'p1', input)).rejects.toThrow(
                        'already queued for a build',
                    );
                } finally {
                    process.env = previous;
                }
                expect(ideaBuilds.startImprovement).toHaveBeenCalledTimes(1);
            });
        });

        describe('automaticBuilds', () => {
            const OLD_ENV = { ...process.env };
            afterEach(() => {
                process.env = { ...OLD_ENV };
            });
            const answer = async (
                env: Record<string, string>,
                preferences: { enabled: boolean; dryRunByDefault: boolean },
            ) => {
                delete process.env.EVER_WORKS_IDEA_BUILD_EXECUTOR_ENABLED;
                delete process.env.EVER_WORKS_IDEA_BUILD_EXECUTOR_DRY_RUN;
                Object.assign(process.env, env);
                const { svc, workAgent } = makeBuild('pending');
                workAgent.getPreferences.mockResolvedValue({
                    enabled: preferences.enabled,
                    guardrails: { dryRunByDefault: preferences.dryRunByDefault },
                } as never);
                return (await svc.buildOptions('u1', 'p1'))?.automaticBuilds;
            };
            const on = {
                EVER_WORKS_IDEA_BUILD_EXECUTOR_ENABLED: 'true',
                EVER_WORKS_IDEA_BUILD_EXECUTOR_DRY_RUN: 'false',
            };
            const ready = { enabled: true, dryRunByDefault: false };

            it('is true only when a queued build really produces a Work', async () => {
                expect(await answer(on, ready)).toBe(true);
                expect(await answer({}, ready)).toBe(false);
                expect(
                    await answer({ EVER_WORKS_IDEA_BUILD_EXECUTOR_ENABLED: 'true' }, ready),
                ).toBe(false);
                expect(await answer(on, { ...ready, enabled: false })).toBe(false);
                expect(await answer(on, { ...ready, dryRunByDefault: true })).toBe(false);
            });
        });

        it("answers null for the options of someone else's Idea", async () => {
            const { svc, proposals, buildChoices } = makeBuild('pending');
            proposals.getForUser.mockResolvedValue(null as never);
            await expect(svc.buildOptions('u1', 'p9')).resolves.toBeNull();
            expect(buildChoices.options).not.toHaveBeenCalled();
        });
    });
});
