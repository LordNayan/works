jest.mock('@src/generators/data-generator/data-generator.service', () => ({
    DataGeneratorService: class DataGeneratorService {},
}));

import { WorkQueryService } from '../work-query.service';
import { WorkMemberRole, GenerateStatusType } from '@src/entities/types';
import type { WorkDeploymentRepository } from '@src/database/repositories/work-deployment.repository';
import type { WorkCustomDomainRepository } from '@src/database/repositories/work-custom-domain.repository';
import { WorkDeployment, DeploymentEnvironment } from '@src/entities/work-deployment.entity';
import { WorkCustomDomain } from '@src/entities/work-custom-domain.entity';
import { cpuMs } from '../../../test/cpu-time';

describe('WorkQueryService', () => {
    const user = { id: 'user-1' } as any;

    let workRepository: any;
    let workMemberRepository: any;
    let dataGenerator: any;
    let generationHistoryRepository: any;
    let workDeploymentRepository: jest.Mocked<
        Pick<
            WorkDeploymentRepository,
            'findLatestForWorks' | 'findLatest' | 'findLatestReadyForWorks'
        >
    >;
    let workCustomDomainRepository: jest.Mocked<
        Pick<WorkCustomDomainRepository, 'findVerifiedProductionForWorks'>
    >;
    let ownershipService: any;
    let websiteRepositoryState: any;
    let service: WorkQueryService;

    beforeEach(() => {
        workRepository = {
            findAllAccessible: jest.fn(),
            countAllAccessible: jest.fn(),
            existsByUserAndSlug: jest.fn(),
        };
        workMemberRepository = {
            getAccessibleWorkIds: jest.fn(),
            getMemberRolesForWorks: jest.fn(),
        };
        dataGenerator = {};
        generationHistoryRepository = {
            findLatestPositiveItemCounts: jest.fn(),
        };
        workDeploymentRepository = {
            findLatestForWorks: jest.fn().mockResolvedValue(new Map()),
            findLatest: jest.fn().mockResolvedValue(null),
            findLatestReadyForWorks: jest.fn().mockResolvedValue(new Map()),
        };
        workCustomDomainRepository = {
            findVerifiedProductionForWorks: jest.fn().mockResolvedValue(new Map()),
        };
        ownershipService = {};
        websiteRepositoryState = {
            isInitialized: jest.fn().mockResolvedValue(false),
        };

        service = new WorkQueryService(
            workRepository,
            workMemberRepository,
            dataGenerator as any,
            generationHistoryRepository,
            ownershipService as any,
            websiteRepositoryState,
            workDeploymentRepository as unknown as WorkDeploymentRepository,
            workCustomDomainRepository as unknown as WorkCustomDomainRepository,
        );
    });

    describe('directory chat settings', () => {
        const work = { id: 'w1', userId: 'owner', kind: 'directory', websiteTemplateId: 'minimal' };
        const chat = {
            enabled: true,
            position: 'page',
            connection: 'custom',
            endpoint: '/ask',
        } as const;

        it('returns only public fields and writes the chat patch outside settings', async () => {
            ownershipService.ensureCanView = jest.fn().mockResolvedValue({ work });
            ownershipService.ensureCanEdit = jest.fn().mockResolvedValue({ work });
            dataGenerator.getConfig = jest
                .fn()
                .mockResolvedValue({ aiChat: { ...chat, secret: 'private' } });
            dataGenerator.updateWebsiteSettings = jest.fn();
            const result = await service.getWebsiteSettings(work.id, user);
            expect(result.directoryChat?.config).toEqual(chat);
            await service.updateWebsiteSettings(work.id, user, { aiChat: chat });
            expect(ownershipService.ensureCanEdit).toHaveBeenCalledWith(work.id, user.id);
            expect(dataGenerator.updateWebsiteSettings).toHaveBeenCalledWith(
                work,
                user,
                {},
                undefined,
                undefined,
                undefined,
                chat,
            );
        });

        it('publishes the assigned Work SI route and rechecks it after a scope change', async () => {
            const scoped = { ...work, tenantId: 't1', organizationId: 'org1' };
            const endpoint = 'https://chat.example.com/time-tracking/ask';
            const aiChat = { enabled: true, connection: 'work-si', position: 'canvas' } as const;
            const env = jest.replaceProperty(process, 'env', {
                ...process.env,
                WORK_SI_PUBLIC_BINDINGS: JSON.stringify([
                    {
                        workId: work.id,
                        userId: work.userId,
                        tenantId: 't1',
                        organizationId: 'org1',
                        endpoint,
                    },
                ]),
            });
            try {
                ownershipService.ensureCanView = jest.fn().mockResolvedValue({ work: scoped });
                ownershipService.ensureCanEdit = jest.fn().mockResolvedValue({ work: scoped });
                dataGenerator.getConfig = jest.fn().mockResolvedValue({});
                dataGenerator.updateWebsiteSettings = jest.fn();
                const settings = await service.getWebsiteSettings(work.id, user);
                expect(settings.directoryChat?.workSiEndpoint).toBe(endpoint);
                await service.updateWebsiteSettings(work.id, user, { aiChat });
                expect(dataGenerator.updateWebsiteSettings).toHaveBeenCalledWith(
                    scoped,
                    user,
                    {},
                    undefined,
                    undefined,
                    undefined,
                    { ...aiChat, endpoint },
                );
                ownershipService.ensureCanEdit.mockResolvedValue({
                    work: { ...scoped, organizationId: 'org2' },
                });
                await expect(
                    service.updateWebsiteSettings(work.id, user, { aiChat }),
                ).rejects.toThrow('available visitor chat');
                expect(dataGenerator.updateWebsiteSettings).toHaveBeenCalledTimes(1);
            } finally {
                env.restore();
            }
        });

        it('checks edit permission before binding or writing', async () => {
            ownershipService.ensureCanEdit = jest.fn().mockRejectedValue(new Error('forbidden'));
            dataGenerator.updateWebsiteSettings = jest.fn();
            await expect(
                service.updateWebsiteSettings(work.id, user, { aiChat: chat }),
            ).rejects.toThrow('forbidden');
            expect(dataGenerator.updateWebsiteSettings).not.toHaveBeenCalled();
        });

        it('refuses chat on a general website even for an editor', async () => {
            ownershipService.ensureCanEdit = jest
                .fn()
                .mockResolvedValue({ work: { ...work, websiteTemplateId: 'web' } });
            dataGenerator.updateWebsiteSettings = jest.fn();
            await expect(
                service.updateWebsiteSettings(work.id, user, { aiChat: chat }),
            ).rejects.toThrow('Unsupported');
            expect(dataGenerator.updateWebsiteSettings).not.toHaveBeenCalled();
        });
    });

    it('workItems answers a Repository Work with an empty list — no clone of the wrapped code repository', async () => {
        // Self-build slice D (EW-766): a read is not refused, it is simply
        // empty; what must not happen is `getItems` cloning somebody's code
        // repository into the shared checkout to discover there are no items.
        const work = { id: 'w-repo', kind: 'repo', userId: user.id } as any;
        ownershipService.ensureCanView = jest.fn().mockResolvedValue({ work });
        dataGenerator.getItems = jest.fn();

        const result = await service.workItems('w-repo', user);

        expect(result).toEqual({ status: 'success', items: [] });
        expect(ownershipService.ensureCanView).toHaveBeenCalledWith('w-repo', user.id);
        expect(dataGenerator.getItems).not.toHaveBeenCalled();
    });

    describe('a Work with no repository (EW-P2-4 Project Work) — repo-backed reads answer empty, never clone', () => {
        const project = {
            id: 'w-proj',
            kind: 'project',
            name: 'Relaunch',
            slug: 'relaunch',
            userId: user.id,
        } as any;
        const generatorCalls = () => [
            dataGenerator.getItems,
            dataGenerator.getConfig,
            dataGenerator.count,
            dataGenerator.getCategoriesTags,
            dataGenerator.updateWebsiteSettings,
        ];

        beforeEach(() => {
            ownershipService.ensureCanView = jest.fn().mockResolvedValue({ work: project });
            ownershipService.ensureCanEdit = jest.fn().mockResolvedValue({ work: project });
            dataGenerator.getItems = jest.fn();
            dataGenerator.getConfig = jest.fn();
            dataGenerator.count = jest.fn();
            dataGenerator.getCategoriesTags = jest.fn();
            dataGenerator.updateWebsiteSettings = jest.fn();
        });

        afterEach(() => {
            for (const call of generatorCalls()) expect(call).not.toHaveBeenCalled();
        });

        it('workItems → []', async () => {
            await expect(service.workItems('w-proj', user)).resolves.toEqual({
                status: 'success',
                items: [],
            });
        });

        it('workConfig → null', async () => {
            await expect(service.workConfig('w-proj', user)).resolves.toEqual({
                status: 'success',
                config: null,
            });
        });

        it('workCount → zeros', async () => {
            await expect(service.workCount('w-proj', user)).resolves.toEqual({
                status: 'success',
                items: 0,
                categories: 0,
                tags: 0,
            });
        });

        it('workCategoriesTags → empty lists', async () => {
            await expect(service.workCategoriesTags('w-proj', user)).resolves.toEqual({
                status: 'success',
                categories: [],
                tags: [],
                collections: [],
            });
        });

        it('getWebsiteSettings → the defaults', async () => {
            await expect(service.getWebsiteSettings('w-proj', user)).resolves.toEqual({
                status: 'success',
                company_name: 'Relaunch',
                company_website: '',
                settings: {},
                custom_menu: { header: [], footer: [] },
            });
        });

        it('updateWebsiteSettings is refused with the Project refusal (no data repository to write to)', async () => {
            await expect(
                service.updateWebsiteSettings('w-proj', user, { company_name: 'X' } as any),
            ).rejects.toMatchObject({ status: 400 });
        });
    });

    it('recovers the last known positive items count for errored works', async () => {
        const work = {
            id: 'dir-1',
            userId: user.id,
            owner: 'ever-works',
            itemsCount: 0,
            generateStatus: { status: GenerateStatusType.ERROR },
            getRepoOwner: jest.fn().mockReturnValue('ever-works'),
        } as any;

        workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
        workRepository.findAllAccessible.mockResolvedValue([work]);
        workRepository.countAllAccessible.mockResolvedValue(1);
        workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
        generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(
            new Map([['dir-1', 42]]),
        );

        const result = await service.getWorks({}, user);

        expect(generationHistoryRepository.findLatestPositiveItemCounts).toHaveBeenCalledWith([
            'dir-1',
        ]);
        expect(result.works[0]).toEqual(
            expect.objectContaining({
                id: 'dir-1',
                itemsCount: 42,
                userRole: WorkMemberRole.OWNER,
            }),
        );
    });

    it('does not override zero counts for completed works', async () => {
        const work = {
            id: 'dir-2',
            userId: user.id,
            owner: 'ever-works',
            itemsCount: 0,
            generateStatus: { status: GenerateStatusType.GENERATED },
            getRepoOwner: jest.fn().mockReturnValue('ever-works'),
        } as any;

        workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
        workRepository.findAllAccessible.mockResolvedValue([work]);
        workRepository.countAllAccessible.mockResolvedValue(1);
        workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
        generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(new Map());

        const result = await service.getWorks({}, user);

        expect(generationHistoryRepository.findLatestPositiveItemCounts).toHaveBeenCalledWith([]);
        expect(result.works[0]).toEqual(
            expect.objectContaining({
                id: 'dir-2',
                itemsCount: 0,
            }),
        );
    });

    it('separates historical failures from a paused, ready current projection', async () => {
        const work = {
            id: 'dir-health',
            userId: user.id,
            owner: 'ever-works',
            website: 'https://recovered-site.ever.works',
            deploymentState: 'READY',
            scheduledStatus: 'paused',
            generateStatus: {
                status: GenerateStatusType.ERROR,
                error: 'Unknown remote target: TemplateRepository',
            },
            generationStartedAt: new Date('2026-05-01T10:00:00.000Z'),
            generationFinishedAt: new Date('2026-05-01T10:05:00.000Z'),
            itemsCount: 12,
            getRepoOwner: jest.fn().mockReturnValue('ever-works'),
        } as any;
        const deployment = Object.assign(new WorkDeployment(), {
            state: 'TIMEOUT',
            startedAt: new Date('2026-05-01T10:06:00.000Z'),
            completedAt: new Date('2026-05-01T10:16:00.000Z'),
        });

        workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
        workRepository.findAllAccessible.mockResolvedValue([work]);
        workRepository.countAllAccessible.mockResolvedValue(1);
        workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
        generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(new Map());
        workDeploymentRepository.findLatestForWorks.mockResolvedValue(
            new Map([['dir-health', deployment]]),
        );

        const result = await service.getWorks({}, user);

        expect(result.works[0]).toEqual(
            expect.objectContaining({
                lastRun: {
                    generation: {
                        status: GenerateStatusType.ERROR,
                        startedAt: '2026-05-01T10:00:00.000Z',
                        finishedAt: '2026-05-01T10:05:00.000Z',
                    },
                    deployment: {
                        status: 'TIMEOUT',
                        startedAt: '2026-05-01T10:06:00.000Z',
                        finishedAt: '2026-05-01T10:16:00.000Z',
                    },
                },
                currentHealth: {
                    state: 'paused',
                    deployment: {
                        readiness: 'ready',
                        source: 'deployment_projection',
                        observedAt: null,
                    },
                },
            }),
        );
    });

    it('reports the readiness observation time when the latest deployment completed READY', async () => {
        const work = {
            id: 'dir-ready',
            userId: user.id,
            owner: 'ever-works',
            website: 'https://ready-site.ever.works',
            deploymentState: 'READY',
            itemsCount: 1,
            getRepoOwner: jest.fn().mockReturnValue('ever-works'),
        } as any;
        const deployment = Object.assign(new WorkDeployment(), {
            state: 'READY',
            startedAt: new Date('2026-08-22T07:55:00.000Z'),
            completedAt: new Date('2026-08-22T08:00:00.000Z'),
        });

        workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
        workRepository.findAllAccessible.mockResolvedValue([work]);
        workRepository.countAllAccessible.mockResolvedValue(1);
        workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
        generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(new Map());
        workDeploymentRepository.findLatestForWorks.mockResolvedValue(
            new Map([['dir-ready', deployment]]),
        );

        const result = await service.getWorks({}, user);

        expect(result.works[0].currentHealth.deployment).toEqual({
            readiness: 'ready',
            source: 'deployment_projection',
            observedAt: '2026-08-22T08:00:00.000Z',
        });
    });

    /**
     * The list query passes `user.id` straight through to
     * `findAllAccessible` — this test pins that handoff so a future
     * refactor that, say, derives `userId` from a different field can't
     * silently filter out everyone's data.
     */
    it('passes the authenticated user.id through to findAllAccessible', async () => {
        workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
        workRepository.findAllAccessible.mockResolvedValue([]);
        workRepository.countAllAccessible.mockResolvedValue(0);
        workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
        generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(new Map());

        await service.getWorks({ limit: 20, offset: 0 }, user);

        expect(workRepository.findAllAccessible).toHaveBeenCalledTimes(1);
        const arg = workRepository.findAllAccessible.mock.calls[0][0];
        expect(arg.userId).toBe(user.id);
        expect(arg.limit).toBe(20);
        expect(arg.offset).toBe(0);
        expect(arg.memberWorkIds).toEqual([]);

        expect(workRepository.countAllAccessible).toHaveBeenCalledWith(
            expect.objectContaining({ userId: user.id }),
        );
    });

    describe('getWorks page bounds', () => {
        const pageFor = async (limit?: number, offset?: number) => {
            workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
            workRepository.findAllAccessible.mockResolvedValue([]);
            workRepository.countAllAccessible.mockResolvedValue(0);
            workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
            generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(new Map());

            const result = await service.getWorks({ limit, offset }, user);
            const calls = workRepository.findAllAccessible.mock.calls;
            const arg = calls[calls.length - 1][0];
            // The echoed page and the query page must always agree.
            expect(result.limit).toBe(arg.limit);
            expect(result.offset).toBe(arg.offset);
            return { limit: arg.limit, offset: arg.offset };
        };

        it.each([
            [undefined, undefined, 20, 0],
            [-5, -10, 20, 0],
            [0, 0, 20, 0],
            [Number.NaN, Number.NaN, 20, 0],
            [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 20, 0],
            [2.7, 3.9, 2, 3],
            [999_999_999, 40, 1000, 40],
            [20, 1e21, 20, Number.MAX_SAFE_INTEGER],
            [20, 1e19, 20, Number.MAX_SAFE_INTEGER],
        ])('limit %p / offset %p -> %p / %p', async (limit, offset, wantLimit, wantOffset) => {
            expect(await pageFor(limit, offset)).toEqual({
                limit: wantLimit,
                offset: wantOffset,
            });
        });

        it('keeps in-range values unchanged (the Work switcher asks for 1000)', async () => {
            expect(await pageFor(1, 0)).toEqual({ limit: 1, offset: 0 });
            expect(await pageFor(100, 200)).toEqual({ limit: 100, offset: 200 });
            expect(await pageFor(1000, 0)).toEqual({ limit: 1000, offset: 0 });
        });
    });

    describe('workGenerationHistory page bounds', () => {
        const historyPageFor = async (limit?: number, offset?: number) => {
            ownershipService.ensureCanView = jest.fn().mockResolvedValue({ work: { id: 'w-1' } });
            generationHistoryRepository.findByWorkFiltered = jest.fn().mockResolvedValue([]);
            generationHistoryRepository.countByWork = jest.fn().mockResolvedValue(0);

            const result = await service.workGenerationHistory('w-1', user, { limit, offset });
            const [, queryLimit, queryOffset] =
                generationHistoryRepository.findByWorkFiltered.mock.calls[0];
            // The echoed page and the query page must always agree.
            expect(result.limit).toBe(queryLimit);
            expect(result.offset).toBe(queryOffset);
            return { limit: queryLimit, offset: queryOffset };
        };

        it.each([
            [undefined, undefined, 10, 0],
            [-5, -10, 1, 0],
            [0, 0, 1, 0],
            [Number.NaN, Number.NaN, 10, 0],
            [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 100, Number.MAX_SAFE_INTEGER],
            [2.7, 3.9, 2, 3],
            [500, 40, 100, 40],
            [20, 1e21, 20, Number.MAX_SAFE_INTEGER],
            [20, 1e19, 20, Number.MAX_SAFE_INTEGER],
        ])('limit %p / offset %p -> %p / %p', async (limit, offset, wantLimit, wantOffset) => {
            expect(await historyPageFor(limit, offset)).toEqual({
                limit: wantLimit,
                offset: wantOffset,
            });
        });

        it('keeps in-range values unchanged', async () => {
            expect(await historyPageFor(1, 0)).toEqual({ limit: 1, offset: 0 });
            expect(await historyPageFor(25, 50)).toEqual({ limit: 25, offset: 50 });
            expect(await historyPageFor(100, 200)).toEqual({ limit: 100, offset: 200 });
        });
    });

    it('returns Work rows owned by the user with the OWNER role', async () => {
        const ownedWork = {
            id: 'owned-work-1',
            userId: user.id,
            owner: 'work-owner',
            slug: 'my-work',
            name: 'My Work',
            itemsCount: 5,
            generateStatus: { status: GenerateStatusType.GENERATED },
            getRepoOwner: jest.fn().mockReturnValue('work-owner'),
        } as any;

        workMemberRepository.getAccessibleWorkIds.mockResolvedValue([]);
        workRepository.findAllAccessible.mockResolvedValue([ownedWork]);
        workRepository.countAllAccessible.mockResolvedValue(1);
        workMemberRepository.getMemberRolesForWorks.mockResolvedValue(new Map());
        generationHistoryRepository.findLatestPositiveItemCounts.mockResolvedValue(new Map());

        const result = await service.getWorks({}, user);

        expect(result.total).toBe(1);
        expect(result.works).toHaveLength(1);
        expect(result.works[0]).toEqual(
            expect.objectContaining({
                id: 'owned-work-1',
                slug: 'my-work',
                userRole: WorkMemberRole.OWNER,
            }),
        );
    });

    describe('checkSlugAvailability', () => {
        it('reports a free slug as available, scoped to the user', async () => {
            workRepository.existsByUserAndSlug.mockResolvedValue(false);

            const result = await service.checkSlugAvailability('My Awesome Tools', user);

            expect(workRepository.existsByUserAndSlug).toHaveBeenCalledWith(
                user.id,
                'my-awesome-tools',
            );
            expect(result).toEqual({ available: true, slug: 'my-awesome-tools' });
        });

        it('returns the first free `<slug>-N` suggestion when taken', async () => {
            // base + "-2" taken, "-3" free
            workRepository.existsByUserAndSlug.mockImplementation(
                async (_userId: string, slug: string) =>
                    slug === 'awesome-tools' || slug === 'awesome-tools-2',
            );

            const result = await service.checkSlugAvailability('awesome-tools', user);

            expect(result).toEqual({
                available: false,
                slug: 'awesome-tools',
                suggestion: 'awesome-tools-3',
            });
        });

        it('shortens a slug derived from a long name to the 92 characters a new Work may have', async () => {
            workRepository.existsByUserAndSlug.mockResolvedValue(false);

            const result = await service.checkSlugAvailability('Long name '.repeat(25), user, {
                fromName: true,
            });

            expect(result.available).toBe(true);
            expect(result.slug.length).toBeLessThanOrEqual(92);
            expect(result.slug).toMatch(/^long-name(-[a-z]+)+$/);
        });

        it('answers about the very slug that was typed, however long it is', async () => {
            workRepository.existsByUserAndSlug.mockResolvedValue(false);
            const typed = 'a'.repeat(120);

            await expect(service.checkSlugAvailability(typed, user)).resolves.toEqual({
                available: true,
                slug: typed,
            });
        });

        it('suggests a slug a new Work may have when the taken one is already at the limit', async () => {
            const taken = 'a'.repeat(92);
            workRepository.existsByUserAndSlug.mockImplementation(
                async (_userId: string, slug: string) => slug === taken,
            );

            const result = await service.checkSlugAvailability(taken, user);

            expect(result.suggestion).toBe(`${'a'.repeat(90)}-2`);
        });

        it('keeps the last-resort suggestion within the limit as well', async () => {
            workRepository.existsByUserAndSlug.mockResolvedValue(true);

            const result = await service.checkSlugAvailability('a'.repeat(92), user);

            expect(result.suggestion).toHaveLength(92);
        });

        it('treats an empty/symbol-only slug as unavailable without hitting the repo', async () => {
            const result = await service.checkSlugAvailability('***', user);

            expect(workRepository.existsByUserAndSlug).not.toHaveBeenCalled();
            expect(result).toEqual({ available: false, slug: '' });
        });

        it.each<[string, string]>([
            ['  --My -- Tools!!  ', 'my-tools'],
            ['-a-', 'a'],
            [`${'-'.repeat(50_000)}x${'!'.repeat(50_000)}`, 'x'],
        ])('normalises %p to %p', async (rawSlug, slug) => {
            workRepository.existsByUserAndSlug.mockResolvedValue(false);

            const result = await service.checkSlugAvailability(rawSlug, user);

            expect(result).toEqual({ available: true, slug });
        });

        // The linearity guard times the normaliser itself, never the whole async
        // service call: a "< 200 ms" around `checkSlugAvailability` (mocks,
        // promise hops) was one scheduler stall on a CPU-throttled CI runner
        // from red (develop CI, 2026-10-09). The shape is an interior hyphen
        // run — what `/^-+|-+$/g` is quadratic on (~40 s at 200,000 on a dev
        // box) if it ever runs before the collapse; the collapse-then-scan
        // answers in milliseconds, so 2 s separates the two on any runner.
        it('normalises a 200,000-character interior hyphen run in linear time', () => {
            const normalizeSlug = (value: string): string =>
                (service as unknown as { normalizeSlug(value: string): string }).normalizeSlug(
                    value,
                );
            const rawSlug = `a${'-'.repeat(200_000)}b`;

            let slug: unknown;
            const ceilingMs = 2_000;
            expect(cpuMs(() => (slug = normalizeSlug(rawSlug)), ceilingMs)).toBeLessThan(ceilingMs);
            expect(slug).toBe('a-b');
        });
    });

    it('returns the authoritative website repository initialization state on getWork', async () => {
        const work = {
            id: 'work-1',
            userId: user.id,
            owner: 'ever-works',
            slug: 'my-work',
            name: 'My Work',
            getRepoOwner: jest.fn().mockReturnValue('ever-works'),
        } as any;

        ownershipService.ensureAccess = jest.fn().mockResolvedValue({
            work,
            role: WorkMemberRole.EDITOR,
        });
        websiteRepositoryState.isInitialized.mockResolvedValue(true);

        const result = await service.getWork(work.id, user);

        expect(websiteRepositoryState.isInitialized).toHaveBeenCalledWith(work, user);
        expect(result.work).toEqual(
            expect.objectContaining({
                id: 'work-1',
                userRole: WorkMemberRole.EDITOR,
                websiteRepositoryInitialized: true,
            }),
        );
    });

    it('follows a completed owner-claim transfer before it answers the repository owner', async () => {
        const work = {
            id: 'work-1',
            userId: user.id,
            owner: 'ever-works',
            slug: 'my-work',
            name: 'My Work',
            getRepoOwner(this: { owner: string }) {
                return this.owner;
            },
        } as any;
        ownershipService.ensureAccess = jest.fn().mockResolvedValue({
            work,
            role: WorkMemberRole.OWNER,
        });
        const claimTransfers = {
            followCompletedTransfers: jest.fn(async (followed: { owner: string }) => {
                followed.owner = 'alice';
                return true;
            }),
        };
        const following = new WorkQueryService(
            workRepository,
            workMemberRepository,
            dataGenerator as any,
            generationHistoryRepository,
            ownershipService as any,
            websiteRepositoryState,
            workDeploymentRepository as unknown as WorkDeploymentRepository,
            workCustomDomainRepository as unknown as WorkCustomDomainRepository,
            undefined,
            undefined,
            claimTransfers as any,
        );

        const result = await following.getWork(work.id, user);

        expect(claimTransfers.followCompletedTransfers).toHaveBeenCalledWith(work);
        expect(result.work).toEqual(expect.objectContaining({ id: 'work-1', owner: 'alice' }));
    });

    /**
     * APW-11 T7 (plan §4.4, spec FR-15/FR-19/FR-23) — the Work detail payload
     * gains `appLauncher: { exposed, effectiveExposed, live }` so the exposure
     * toggle renders without a second call. `exposed` is the stored choice
     * (`null` = follow the kind), `effectiveExposed` is what the Work does
     * today (`null ?? (kind === 'app')`), and `live` follows FR-15: an address
     * candidate AND a succeeded production deployment.
     */
    describe('appLauncher exposure projection', () => {
        function buildDeployment(state: string, website?: string): WorkDeployment {
            return Object.assign(new WorkDeployment(), { state, website });
        }

        function buildDomain(domain: string): WorkCustomDomain {
            return Object.assign(new WorkCustomDomain(), {
                domain,
                createdAt: new Date('2026-05-01T00:00:00.000Z'),
            });
        }

        function grantAccess(work: Record<string, unknown>): void {
            ownershipService.ensureAccess = jest.fn().mockResolvedValue({
                work: { getRepoOwner: jest.fn().mockReturnValue('ever-works'), ...work },
                role: WorkMemberRole.EDITOR,
            });
        }

        it('answers the stored choice, the app kind default and liveness in one payload', async () => {
            grantAccess({
                id: 'app-1',
                userId: user.id,
                name: 'Rockets',
                kind: 'app',
                status: 'active',
                managedSubdomain: 'rockets',
                appLauncherExposed: null,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['app-1', buildDeployment('READY', 'https://rockets.ever.works/')]]),
            );

            const result = await service.getWork('app-1', user);

            expect(result.work.appLauncher).toEqual({
                exposed: null,
                effectiveExposed: true,
                live: true,
            });
            // One batched read each, scoped to this Work and to production.
            expect(workDeploymentRepository.findLatestReadyForWorks).toHaveBeenCalledWith(
                ['app-1'],
                DeploymentEnvironment.PRODUCTION,
            );
            expect(workCustomDomainRepository.findVerifiedProductionForWorks).toHaveBeenCalledWith([
                'app-1',
            ]);
        });

        it('defaults every other kind to off and lets an explicit choice win', async () => {
            grantAccess({
                id: 'dir-1',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: 'directory',
                appLauncherExposed: null,
            });

            const unset = await service.getWork('dir-1', user);
            expect(unset.work.appLauncher).toEqual({
                exposed: null,
                effectiveExposed: false,
                live: false,
            });

            grantAccess({
                id: 'dir-1',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: 'directory',
                appLauncherExposed: true,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['dir-1', buildDeployment('READY')]]),
            );

            const explicit = await service.getWork('dir-1', user);
            expect(explicit.work.appLauncher).toEqual({
                exposed: true,
                effectiveExposed: true,
                live: true,
            });
        });

        it('is live off a verified production domain alone (FR-16 first preference)', async () => {
            grantAccess({
                id: 'dir-2',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: null,
                appLauncherExposed: true,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['dir-2', buildDeployment('READY')]]),
            );
            workCustomDomainRepository.findVerifiedProductionForWorks.mockResolvedValue(
                new Map([['dir-2', [buildDomain('rockets.example.test')]]]),
            );

            const result = await service.getWork('dir-2', user);

            expect(result.work.appLauncher?.live).toBe(true);
        });

        it('is live off the address the latest READY deployment reported (FR-16 last)', async () => {
            grantAccess({
                id: 'dir-3',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: null,
                appLauncherExposed: null,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['dir-3', buildDeployment('READY', 'https://deployed.example.test/')]]),
            );

            const result = await service.getWork('dir-3', user);

            expect(result.work.appLauncher?.live).toBe(true);
        });

        it('is NOT live without a succeeded production deployment, even with an address (FR-15)', async () => {
            grantAccess({
                id: 'dir-4',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: 'directory',
                appLauncherExposed: true,
            });
            // A preview-only / never-ready history leaves the READY read empty.
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(new Map());
            workCustomDomainRepository.findVerifiedProductionForWorks.mockResolvedValue(
                new Map([['dir-4', [buildDomain('rockets.example.test')]]]),
            );

            const result = await service.getWork('dir-4', user);

            expect(result.work.appLauncher).toEqual({
                exposed: true,
                effectiveExposed: true,
                live: false,
            });
        });

        it('is NOT live when a READY deployment exists but no address candidate does', async () => {
            grantAccess({
                id: 'dir-5',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: '   ',
                appLauncherExposed: null,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['dir-5', buildDeployment('READY', '')]]),
            );

            const result = await service.getWork('dir-5', user);

            expect(result.work.appLauncher?.live).toBe(false);
        });

        it('is NOT live for an archived Work, whatever else is true (FR-56, Work-level half)', async () => {
            grantAccess({
                id: 'dir-6',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'archived',
                managedSubdomain: 'directory',
                appLauncherExposed: true,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['dir-6', buildDeployment('READY', 'https://directory.ever.works/')]]),
            );
            workCustomDomainRepository.findVerifiedProductionForWorks.mockResolvedValue(
                new Map([['dir-6', [buildDomain('rockets.example.test')]]]),
            );

            const result = await service.getWork('dir-6', user);

            expect(result.work.appLauncher?.live).toBe(false);
        });

        it('still answers the payload when the custom-domain repository is not bound', async () => {
            // An existing positional construction that stops before the new
            // (optional) slot must keep working — it simply cannot see a
            // verified domain.
            const legacy = new WorkQueryService(
                workRepository,
                workMemberRepository,
                dataGenerator as any,
                generationHistoryRepository,
                ownershipService as any,
                websiteRepositoryState,
                workDeploymentRepository as unknown as WorkDeploymentRepository,
            );
            grantAccess({
                id: 'dir-7',
                userId: user.id,
                name: 'Directory',
                kind: 'directory',
                status: 'active',
                managedSubdomain: 'directory',
                appLauncherExposed: null,
            });
            workDeploymentRepository.findLatestReadyForWorks.mockResolvedValue(
                new Map([['dir-7', buildDeployment('READY', 'https://directory.ever.works/')]]),
            );

            const result = await legacy.getWork('dir-7', user);

            expect(result.work.appLauncher).toEqual({
                exposed: null,
                effectiveExposed: false,
                live: true,
            });
        });
    });
});
