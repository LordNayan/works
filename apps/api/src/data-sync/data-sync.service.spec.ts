// The `@ever-works/agent/{activity-log,generators}` barrels transitively
// import NestJS modules whose source uses the agent-side `@src/...` path
// alias — but the API jest config maps `@src/...` to `apps/api/src/...`
// (where those subdirectories do NOT exist). Stub the barrels to expose
// only the service classes we use as DI tokens. Class identity is
// preserved because both prod and test resolve to the same mocked module.
jest.mock('@ever-works/agent/activity-log', () => ({
    ActivityLogService: class ActivityLogService {},
}));
jest.mock('@ever-works/monitoring', () => ({
    AnalyticsService: class AnalyticsService {},
}));
jest.mock('@ever-works/agent/generators', () => ({
    MarkdownGeneratorService: class MarkdownGeneratorService {},
}));
jest.mock('@ever-works/agent/database', () => ({
    WorkRepository: class WorkRepository {},
}));
jest.mock('@ever-works/agent/config', () => ({
    config: {
        subscriptions: {
            dataSync: {
                getLockTtlSeconds: () => 300,
                getRetryBackoffSeconds: () => 300,
                getGenInProgressNoiseWindowMs: () => 900_000,
                getSkipNoiseWindowMs: () => 3_600_000,
                // The real getter (DATA_SYNC_MAX_DATA_REPO_SIZE_MB, default 50 MB, 0 = off),
                // so the tests cannot drift from its parse.
                getMaxDataRepoSizeKb: (): number => {
                    type RealConfig = typeof import('@ever-works/agent/config');
                    const real = jest.requireActual<RealConfig>('@ever-works/agent/config');
                    return real.config.subscriptions.dataSync.getMaxDataRepoSizeKb();
                },
            },
        },
    },
}));

import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ActivityActionType, CacheEntry, GenerateStatusType } from '@ever-works/agent/entities';
import { CACHE_MANAGER, DistributedTaskLockService } from '@ever-works/agent/cache';
import { ActivityLogService } from '@ever-works/agent/activity-log';
import { WorkRepository } from '@ever-works/agent/database';
import { MarkdownGeneratorService } from '@ever-works/agent/generators';
import { AnalyticsService } from '@ever-works/monitoring';
import { DataSyncService } from './data-sync.service';
import { DataRepositoryChangedEvent } from './data-repository-changed.event';
import type { SyncSource } from './data-sync.types';

/**
 * Tests for {@link DataSyncService}.
 *
 * Coverage split:
 *   - `isLocked` — G2 (this file) — cache_entries peek paths.
 *   - `runDataSync` — G3 (this file) — three-gate body + outcome shape.
 *     The render gate calls into `MarkdownGeneratorService.syncFromDataRepo`
 *     and the activity-feed writes through `ActivityLogService.log` — both
 *     are mocked so the unit test focuses on the orchestration. The
 *     end-to-end Path A / Path B / lock-contention scenarios live in the
 *     Playwright spec (apps/web/e2e/data-sync.spec.ts) and the API e2e
 *     spec the dispatcher commit adds.
 */
describe('DataSyncService (EW-628)', () => {
    // The size-limit tests restore DATA_SYNC_MAX_DATA_REPO_SIZE_MB in their own
    // `finally`; this puts it back after every test as well, so no value can
    // reach a later test through the real getter.
    const sizeLimitEnv = process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB;
    afterEach(() => {
        if (sizeLimitEnv === undefined) delete process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB;
        else process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB = sizeLimitEnv;
    });

    let service: DataSyncService;
    let taskLockService: jest.Mocked<DistributedTaskLockService>;
    let cacheEntryRepository: { findOne: jest.Mock };
    let cacheManager: { get: jest.Mock; set: jest.Mock; del: jest.Mock };
    let activityLogService: { log: jest.Mock };
    let workRepository: { findById: jest.Mock; update: jest.Mock };
    let markdownGenerator: { syncFromDataRepo: jest.Mock; readDataRepoHead: jest.Mock };
    let analyticsService: { track: jest.Mock };
    let eventEmitter: { emit: jest.Mock };

    /**
     * Resolve `runExclusive` for the acquired path: invoke the callback,
     * return `{ acquired: true, result }`. For the contended path, call
     * `onLocked` once and return `{ acquired: false }`.
     */
    const stubLockServiceAcquired = () => {
        taskLockService.runExclusive.mockImplementation(async (_key, fn) => ({
            acquired: true,
            result: await fn(),
        }));
    };
    const stubLockServiceContended = () => {
        taskLockService.runExclusive.mockImplementation(async (_key, _fn, options) => {
            options?.onLocked?.();
            return { acquired: false };
        });
    };

    beforeEach(async () => {
        taskLockService = {
            runExclusive: jest.fn(),
        } as unknown as jest.Mocked<DistributedTaskLockService>;
        cacheEntryRepository = { findOne: jest.fn() };
        cacheManager = { get: jest.fn(), set: jest.fn(), del: jest.fn() };
        activityLogService = { log: jest.fn().mockResolvedValue({}) };
        workRepository = {
            findById: jest.fn(),
            update: jest.fn().mockResolvedValue({}),
        };
        markdownGenerator = {
            syncFromDataRepo: jest.fn(),
            readDataRepoHead: jest.fn().mockResolvedValue({}),
        };
        analyticsService = { track: jest.fn() };
        eventEmitter = { emit: jest.fn() };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                DataSyncService,
                { provide: DistributedTaskLockService, useValue: taskLockService },
                { provide: getRepositoryToken(CacheEntry), useValue: cacheEntryRepository },
                { provide: CACHE_MANAGER, useValue: cacheManager },
                { provide: ActivityLogService, useValue: activityLogService },
                { provide: WorkRepository, useValue: workRepository },
                { provide: MarkdownGeneratorService, useValue: markdownGenerator },
                { provide: AnalyticsService, useValue: analyticsService },
                { provide: EventEmitter2, useValue: eventEmitter },
            ],
        }).compile();

        service = module.get(DataSyncService);
    });

    it('is provided as an injectable NestJS service', () => {
        expect(service).toBeInstanceOf(DataSyncService);
    });

    describe('isLocked', () => {
        it('returns false when no cache_entries row exists for the work', async () => {
            cacheEntryRepository.findOne.mockResolvedValueOnce(null);

            await expect(service.isLocked('work-123')).resolves.toBe(false);
            expect(cacheEntryRepository.findOne).toHaveBeenCalledWith({
                where: { key: 'task-lock:data-sync:work-123' },
                select: ['key', 'expiresAt'],
            });
        });

        it('returns true when a row exists with expiresAt in the future', async () => {
            const future = Date.now() + 60_000;
            cacheEntryRepository.findOne.mockResolvedValueOnce({
                key: 'task-lock:data-sync:work-456',
                expiresAt: future,
            });

            await expect(service.isLocked('work-456')).resolves.toBe(true);
        });

        it('returns false when the row exists but expiresAt is in the past (stale lock)', async () => {
            const past = Date.now() - 60_000;
            cacheEntryRepository.findOne.mockResolvedValueOnce({
                key: 'task-lock:data-sync:work-789',
                expiresAt: past,
            });

            await expect(service.isLocked('work-789')).resolves.toBe(false);
        });

        it('returns true (defensive) when expiresAt is null — no TTL set means treat as held', async () => {
            cacheEntryRepository.findOne.mockResolvedValueOnce({
                key: 'task-lock:data-sync:work-ttlless',
                expiresAt: null,
            });

            await expect(service.isLocked('work-ttlless')).resolves.toBe(true);
        });

        it('does not invoke the task-lock service (peek-only, no acquire)', async () => {
            cacheEntryRepository.findOne.mockResolvedValueOnce(null);

            await service.isLocked('work-peek-only');
            expect(taskLockService.runExclusive).not.toHaveBeenCalled();
        });
    });

    describe('runDataSync — lock contention (no body run)', () => {
        const sources: SyncSource[] = ['webhook', 'poll', 'manual'];

        it.each(sources)(
            'returns skipped:sync-in-progress when the lock cannot be acquired (source=%s)',
            async (source) => {
                stubLockServiceContended();

                await expect(service.runDataSync('work-busy', source)).resolves.toEqual({
                    status: 'skipped',
                    reason: 'sync-in-progress',
                });
                // onLocked emits the activity row.
                expect(activityLogService.log).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                        details: expect.objectContaining({ reason: 'sync-in-progress', source }),
                    }),
                );
                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
            },
        );
    });

    describe('runDataSync — three gates inside the lock', () => {
        beforeEach(() => stubLockServiceAcquired());

        it('Gate 1: returns skipped:retry-backoff when the retry-after cache key is set', async () => {
            cacheManager.get.mockImplementation(async (key: string) =>
                key === 'data-sync:retry-after:work-1' ? '1' : null,
            );

            await expect(service.runDataSync('work-1', 'webhook')).resolves.toEqual({
                status: 'skipped',
                reason: 'retry-backoff',
            });
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                    details: expect.objectContaining({ reason: 'retry-backoff' }),
                }),
            );
            // Pipeline-RUNNING gate (Gate 2) is not exercised — markdown generator
            // is never invoked even though `findById` runs once for the row lookup
            // shared with the activity-row attribution.
            expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
        });

        it('Gate 2: returns skipped:generation-in-progress when work.generateStatus === GENERATING, and rate-limits the noise row', async () => {
            cacheManager.get.mockResolvedValue(null); // no backoff, no recent noise.
            workRepository.findById.mockResolvedValue({
                id: 'work-2',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATING },
            });

            await expect(service.runDataSync('work-2', 'poll')).resolves.toEqual({
                status: 'skipped',
                reason: 'generation-in-progress',
            });
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                    details: expect.objectContaining({ reason: 'generation-in-progress' }),
                }),
            );
            expect(cacheManager.set).toHaveBeenCalledWith(
                'data-sync:gen-in-progress-noise:work-2',
                '1',
                expect.any(Number),
            );
            expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
        });

        it('Gate 2: does NOT re-emit the skip row when the noise window is active (still returns skipped)', async () => {
            cacheManager.get.mockImplementation(async (key: string) =>
                key.startsWith('data-sync:gen-in-progress-noise:') ? '1' : null,
            );
            workRepository.findById.mockResolvedValue({
                id: 'work-noise',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATING },
            });

            const outcome = await service.runDataSync('work-noise', 'poll');
            expect(outcome).toEqual({ status: 'skipped', reason: 'generation-in-progress' });
            expect(activityLogService.log).not.toHaveBeenCalled();
        });

        it('Gate 3 success: calls markdown generator, updates the Work, clears noise window, emits success row', async () => {
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'work-ok',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            markdownGenerator.syncFromDataRepo.mockResolvedValue({
                beforeSha: 'aaa1111',
                afterSha: 'bbb2222',
                filesChanged: 3,
                durationMs: 1234,
            });

            await expect(service.runDataSync('work-ok', 'webhook')).resolves.toEqual({
                status: 'success',
                stats: {
                    beforeSha: 'aaa1111',
                    afterSha: 'bbb2222',
                    filesChanged: 3,
                    durationMs: 1234,
                },
            });
            expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'work-ok' }),
                expect.objectContaining({ id: 'owner-1' }),
                expect.any(Object),
            );
            expect(workRepository.update).toHaveBeenCalledWith(
                'work-ok',
                expect.objectContaining({
                    lastSyncedDataRepoSha: 'bbb2222',
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                }),
            );
            expect(cacheManager.del).toHaveBeenCalledWith(
                'data-sync:gen-in-progress-noise:work-ok',
            );
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    actionType: ActivityActionType.DATA_SYNC_SUCCESS,
                    details: expect.objectContaining({
                        source: 'webhook',
                        afterSha: 'bbb2222',
                        filesChanged: 3,
                    }),
                }),
            );
        });

        it('Gate 3 failed: catches render errors, sets retry-after cache, emits failed row, never throws', async () => {
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'work-fail',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            const renderError = Object.assign(new Error('GitHub 404 Not Found'), {
                stderr: 'remote: Repository not found.',
            });
            markdownGenerator.syncFromDataRepo.mockRejectedValue(renderError);

            const outcome = await service.runDataSync('work-fail', 'webhook');
            expect(outcome).toMatchObject({
                status: 'failed',
                errorClass: 'data-repo-unreachable',
            });
            expect(outcome).toHaveProperty('errorTail');
            expect(workRepository.update).not.toHaveBeenCalled(); // No success write.
            expect(cacheManager.set).toHaveBeenCalledWith(
                'data-sync:retry-after:work-fail',
                '1',
                expect.any(Number),
            );
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    actionType: ActivityActionType.DATA_SYNC_FAILED,
                    details: expect.objectContaining({
                        errorClass: 'data-repo-unreachable',
                        source: 'webhook',
                    }),
                }),
            );
        });

        it('Gate 3 failed: maps push-rejected errors to errorClass main-repo-push-rejected', async () => {
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'work-pushfail',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            markdownGenerator.syncFromDataRepo.mockRejectedValue(
                new Error('push rejected: non-fast-forward'),
            );

            const outcome = await service.runDataSync('work-pushfail', 'manual');
            expect(outcome).toMatchObject({
                status: 'failed',
                errorClass: 'main-repo-push-rejected',
            });
        });

        it('Gate 3 failed: logs the error class and message, not just the class', async () => {
            const warnSpy = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'work-logged',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            markdownGenerator.syncFromDataRepo.mockRejectedValue(
                new Error(
                    'something odd happened in https://x-access-token:ghs_secret@github.com/acme/repo',
                ),
            );

            const outcome = await service.runDataSync('work-logged', 'poll');

            expect(outcome).toMatchObject({ status: 'failed', errorClass: 'unknown' });
            const logged = warnSpy.mock.calls.map((call) => String(call[0])).join('\n');
            expect(logged).toContain('work=work-logged');
            expect(logged).toContain('class=unknown');
            expect(logged).toContain('something odd happened');
            // The credential in the remote URL never reaches the log.
            expect(logged).not.toContain('ghs_secret');
            warnSpy.mockRestore();
        });

        describe('nothing to sync (skipped on purpose, no failure row)', () => {
            const generatedWork = (id: string) => ({
                id,
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });

            it('data repository without data/: skipped:data-repo-empty, Work stamped, one rate-limited skip row, no backoff', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-empty'));
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    skipped: 'no-data',
                    filesChanged: 0,
                    durationMs: 12,
                });

                await expect(service.runDataSync('work-empty', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'data-repo-empty',
                });

                expect(workRepository.update).toHaveBeenCalledTimes(1);
                expect(workRepository.update).toHaveBeenCalledWith('work-empty', {
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                });
                expect(activityLogService.log).toHaveBeenCalledTimes(1);
                expect(activityLogService.log).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                        details: expect.objectContaining({
                            reason: 'data-repo-empty',
                            source: 'poll',
                        }),
                    }),
                );
                expect(cacheManager.set).toHaveBeenCalledWith(
                    'data-sync:skip-noise:data-repo-empty:work-empty',
                    '1',
                    3_600_000,
                );
                expect(cacheManager.set).not.toHaveBeenCalledWith(
                    'data-sync:retry-after:work-empty',
                    expect.anything(),
                    expect.anything(),
                );
            });

            it('data repository without data/: no second skip row inside the noise window', async () => {
                cacheManager.get.mockImplementation(async (key: string) =>
                    key === 'data-sync:skip-noise:data-repo-empty:work-empty' ? '1' : null,
                );
                workRepository.findById.mockResolvedValue(generatedWork('work-empty'));
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    skipped: 'no-data',
                    filesChanged: 0,
                    durationMs: 12,
                });

                await expect(service.runDataSync('work-empty', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'data-repo-empty',
                });
                expect(activityLogService.log).not.toHaveBeenCalled();
                expect(workRepository.update).toHaveBeenCalledWith(
                    'work-empty',
                    expect.objectContaining({ pendingSyncRequestedAt: null }),
                );
            });

            // Prod 2026-12-12: the Work whose data repository is the 233 MB
            // platform monorepo (no data/) passed the raised size gate and
            // cloned it in full on every poll that landed on a pod without a
            // checkout; each clone ran the API pod out of memory. The provider
            // now reports the missing data/ before any clone.
            it('no data/ at the data-repo HEAD (provider check, no clone): skipped:no-data-dir, HEAD recorded, one warning and one skip row per window, no backoff', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                const debugSpy = jest
                    .spyOn(Logger.prototype, 'debug')
                    .mockImplementation(() => undefined);
                const cached = new Set<string>();
                cacheManager.get.mockImplementation(async (key: string) =>
                    cached.has(key) ? '1' : null,
                );
                cacheManager.set.mockImplementation(async (key: string) => {
                    cached.add(key);
                });
                workRepository.findById.mockResolvedValue(generatedWork('work-monorepo'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sha: 'sha-monorepo',
                    sizeKb: 233_383,
                });
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    skipped: 'no-data-dir',
                    filesChanged: 0,
                    durationMs: 3,
                });
                process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB = '300';

                for (const source of ['poll', 'manual'] as const) {
                    await expect(service.runDataSync('work-monorepo', source)).resolves.toEqual({
                        status: 'skipped',
                        reason: 'no-data-dir',
                    });
                }

                expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledWith(
                    expect.objectContaining({ id: 'work-monorepo' }),
                    expect.anything(),
                    { expectedSourceSha: 'sha-monorepo' },
                );
                expect(workRepository.update).toHaveBeenCalledWith('work-monorepo', {
                    lastSyncedDataRepoSha: 'sha-monorepo',
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                });
                expect(activityLogService.log).toHaveBeenCalledTimes(1);
                expect(activityLogService.log).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                        summary: 'Sync skipped: no-data-dir',
                        details: expect.objectContaining({ reason: 'no-data-dir', source: 'poll' }),
                    }),
                );
                const notCloned = expect.stringContaining(
                    'the data repository has no data/ directory at sha-monorepo; not cloned',
                );
                expect(
                    warnSpy.mock.calls.filter(([message]) => /not cloned/.test(String(message))),
                ).toEqual([[notCloned]]);
                expect(debugSpy).toHaveBeenCalledWith(notCloned);
                expect(cached.has('data-sync:retry-after:work-monorepo')).toBe(false);
                warnSpy.mockRestore();
                debugSpy.mockRestore();
            });

            it('data repository without data/ found by the clone: the HEAD read before it is recorded too', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-empty'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-empty' });
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    skipped: 'no-data',
                    filesChanged: 0,
                    durationMs: 12,
                });

                await expect(service.runDataSync('work-empty', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'data-repo-empty',
                });
                expect(workRepository.update).toHaveBeenCalledWith('work-empty', {
                    lastSyncedDataRepoSha: 'sha-empty',
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                });
            });

            // Prod 2026-12-09: a Work whose data repository was the 228 MB Works
            // monorepo OOMKilled the API pod on every poll, because the render
            // clones the data repository inside the process.
            it('data repository over the size limit: skipped:data-repo-too-large before any clone, no failure row, no backoff', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-huge'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sha: 'sha-huge',
                    sizeKb: 233_383,
                });

                for (const source of ['poll', 'webhook', 'manual'] as const) {
                    await expect(service.runDataSync('work-huge', source)).resolves.toEqual({
                        status: 'skipped',
                        reason: 'data-repo-too-large',
                    });
                }

                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
                expect(activityLogService.log).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                        details: expect.objectContaining({
                            reason: 'data-repo-too-large',
                            source: 'poll',
                        }),
                    }),
                );
                expect(activityLogService.log).not.toHaveBeenCalledWith(
                    expect.objectContaining({ actionType: ActivityActionType.DATA_SYNC_FAILED }),
                );
                expect(cacheManager.set).not.toHaveBeenCalledWith(
                    'data-sync:retry-after:work-huge',
                    expect.anything(),
                    expect.anything(),
                );
                expect(warnSpy).toHaveBeenCalledWith(
                    expect.stringContaining('the data repository is 228 MB, over the 50 MB limit'),
                );
                warnSpy.mockRestore();
            });

            // Prod 2026-12-09: the "not cloned" warning was logged on every poll
            // of the oversized Work, while its skip row is written once an hour.
            it.each([
                [
                    'data-repo-too-large',
                    () =>
                        markdownGenerator.readDataRepoHead.mockResolvedValue({
                            sha: 'sha-quiet',
                            sizeKb: 233_383,
                        }),
                    'not cloned',
                ],
                [
                    'app-not-installed-and-no-credentials',
                    () =>
                        markdownGenerator.syncFromDataRepo.mockRejectedValue(
                            Object.assign(new Error('No connected account found'), {
                                name: 'NoGitCredentialsError',
                            }),
                        ),
                    'No connected account found',
                ],
            ])(
                'skipped as %s inside its noise window: logged at debug level, not as a warning',
                async (reason, arrange, text) => {
                    const warnSpy = jest
                        .spyOn(Logger.prototype, 'warn')
                        .mockImplementation(() => undefined);
                    const debugSpy = jest
                        .spyOn(Logger.prototype, 'debug')
                        .mockImplementation(() => undefined);
                    cacheManager.get.mockImplementation(async (key: string) =>
                        key === `data-sync:skip-noise:${reason}:work-quiet` ? '1' : null,
                    );
                    workRepository.findById.mockResolvedValue(generatedWork('work-quiet'));
                    arrange();

                    await expect(service.runDataSync('work-quiet', 'poll')).resolves.toEqual({
                        status: 'skipped',
                        reason,
                    });
                    const logged = (spy: jest.SpyInstance) =>
                        spy.mock.calls.map((call) => String(call[0])).join('\n');
                    expect(logged(warnSpy)).not.toContain(text);
                    expect(logged(debugSpy)).toContain(text);
                    expect(activityLogService.log).not.toHaveBeenCalled();
                    warnSpy.mockRestore();
                    debugSpy.mockRestore();
                },
            );

            it('latest-commit read failed but the size is known: still skipped:data-repo-too-large', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-huge'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sizeKb: 233_383,
                    commitError: new Error('502 Bad Gateway'),
                });

                await expect(service.runDataSync('work-huge', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'data-repo-too-large',
                });
                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
                warnSpy.mockRestore();
            });

            it('over the size limit with a moved HEAD: not announced, and the size is remembered', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-huge'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sha: 'sha-huge-new',
                    sizeKb: 233_383,
                });

                await expect(service.runDataSync('work-huge', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'data-repo-too-large',
                });
                expect(eventEmitter.emit).not.toHaveBeenCalledWith(
                    DataRepositoryChangedEvent.EVENT_NAME,
                    expect.anything(),
                );
                expect(cacheManager.set).toHaveBeenCalledWith(
                    'data-sync:too-large:work-huge',
                    '233383',
                    7 * 24 * 60 * 60 * 1000,
                );
                warnSpy.mockRestore();
            });

            describe('the provider does not report the size (its API failed)', () => {
                const rememberedSize = (kb: string | null) =>
                    cacheManager.get.mockImplementation(async (key: string) =>
                        key === 'data-sync:too-large:work-huge' ? kb : null,
                    );

                it.each([
                    [
                        'the repository read threw',
                        () => Promise.reject(new Error('502 Bad Gateway')),
                    ],
                    ['the size was missing', () => Promise.resolve({ sha: 'sha-huge-new' })],
                ])(
                    'last seen over the limit (%s): fails closed, skipped:data-repo-too-large without a clone',
                    async (_case, read) => {
                        const warnSpy = jest
                            .spyOn(Logger.prototype, 'warn')
                            .mockImplementation(() => undefined);
                        rememberedSize('233383');
                        workRepository.findById.mockResolvedValue(generatedWork('work-huge'));
                        markdownGenerator.readDataRepoHead.mockImplementation(read);

                        await expect(service.runDataSync('work-huge', 'poll')).resolves.toEqual({
                            status: 'skipped',
                            reason: 'data-repo-too-large',
                        });
                        expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
                        expect(eventEmitter.emit).not.toHaveBeenCalledWith(
                            DataRepositoryChangedEvent.EVENT_NAME,
                            expect.anything(),
                        );
                        expect(warnSpy).toHaveBeenCalledWith(
                            expect.stringContaining(
                                'is 228 MB (last size seen; the provider did not report it now), over the 50 MB limit',
                            ),
                        );
                        warnSpy.mockRestore();
                    },
                );

                it('never seen over the limit, or the limit since raised above it: fails open and renders as before', async () => {
                    workRepository.findById.mockResolvedValue(generatedWork('work-huge'));
                    markdownGenerator.readDataRepoHead.mockRejectedValue(
                        new Error('502 Bad Gateway'),
                    );
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({
                        beforeSha: undefined,
                        afterSha: 'sha-after',
                        filesChanged: 1,
                        durationMs: 5,
                    });

                    rememberedSize(null);
                    await expect(service.runDataSync('work-huge', 'poll')).resolves.toMatchObject({
                        status: 'success',
                    });

                    rememberedSize('233383');
                    process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB = '300';
                    try {
                        await expect(
                            service.runDataSync('work-huge', 'poll'),
                        ).resolves.toMatchObject({ status: 'success' });
                    } finally {
                        delete process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB;
                    }
                    expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledTimes(2);
                });
            });

            it('a read under the limit forgets a size remembered from an earlier skip, even when the render then fails', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-shrunk'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sha: 'sha-new',
                    sizeKb: 2_048,
                });
                markdownGenerator.syncFromDataRepo.mockRejectedValue(new Error('clone failed'));

                await expect(service.runDataSync('work-shrunk', 'poll')).resolves.toMatchObject({
                    status: 'failed',
                });
                expect(cacheManager.del).toHaveBeenCalledWith('data-sync:too-large:work-shrunk');
                expect(cacheManager.set).not.toHaveBeenCalledWith(
                    'data-sync:too-large:work-shrunk',
                    expect.anything(),
                    expect.anything(),
                );
                warnSpy.mockRestore();
            });

            it('latest-commit read failed for a missing git account: rethrown as before, even with the size known', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-nocreds'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sizeKb: 10,
                    commitError: Object.assign(new Error('No connected account found'), {
                        name: 'NoGitCredentialsError',
                    }),
                });

                await expect(service.runDataSync('work-nocreds', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'app-not-installed-and-no-credentials',
                });
                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
            });

            it('data repository at the size limit, or of unreported size: rendered as before', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-big'));
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    beforeSha: undefined,
                    afterSha: 'sha-big',
                    filesChanged: 1,
                    durationMs: 5,
                });

                markdownGenerator.readDataRepoHead.mockResolvedValue({
                    sha: 'sha-big',
                    sizeKb: 50 * 1024,
                });
                await expect(service.runDataSync('work-big', 'poll')).resolves.toMatchObject({
                    status: 'success',
                });
                markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-big' });
                await expect(service.runDataSync('work-big', 'manual')).resolves.toMatchObject({
                    status: 'success',
                });
                expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledTimes(2);
            });

            it('data repository over the limit with the gate turned off (DATA_SYNC_MAX_DATA_REPO_SIZE_MB=0): rendered', async () => {
                const previous = process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB;
                process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB = '0';
                try {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(generatedWork('work-huge'));
                    markdownGenerator.readDataRepoHead.mockResolvedValue({
                        sha: 'sha-huge',
                        sizeKb: 233_383,
                    });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({
                        afterSha: 'sha-huge',
                        filesChanged: 0,
                        durationMs: 5,
                    });

                    await expect(service.runDataSync('work-huge', 'poll')).resolves.toMatchObject({
                        status: 'success',
                    });
                    expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledTimes(1);
                } finally {
                    if (previous === undefined) delete process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB;
                    else process.env.DATA_SYNC_MAX_DATA_REPO_SIZE_MB = previous;
                }
            });

            it('owner without a connected git account: skipped:app-not-installed-and-no-credentials, no failure row, no backoff', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(generatedWork('work-nocreds'));
                const noCredentials = new Error(
                    'No connected account found for user owner-1 with provider github',
                );
                noCredentials.name = 'NoGitCredentialsError';
                markdownGenerator.syncFromDataRepo.mockRejectedValue(noCredentials);

                await expect(service.runDataSync('work-nocreds', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'app-not-installed-and-no-credentials',
                });

                expect(activityLogService.log).toHaveBeenCalledTimes(1);
                expect(activityLogService.log).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                        details: expect.objectContaining({
                            reason: 'app-not-installed-and-no-credentials',
                        }),
                    }),
                );
                expect(activityLogService.log).not.toHaveBeenCalledWith(
                    expect.objectContaining({ actionType: ActivityActionType.DATA_SYNC_FAILED }),
                );
                expect(cacheManager.set).not.toHaveBeenCalledWith(
                    'data-sync:retry-after:work-nocreds',
                    expect.anything(),
                    expect.anything(),
                );
                expect(warnSpy.mock.calls.map((call) => String(call[0])).join('\n')).toContain(
                    'No connected account found for user owner-1 with provider github',
                );
                warnSpy.mockRestore();
            });
        });

        // The poller re-rendered, committed and pushed every Work every 5 min
        // (prod 2026-11-20: 4,382 files per poll for one Work). A poll whose
        // data-repo HEAD equals `lastSyncedDataRepoSha` now ends before the
        // render (spec §5.2).
        describe('data-repo HEAD pre-check (poll)', () => {
            const syncedWork = (
                id: string,
                lastSyncedDataRepoSha: string | null = 'sha-synced',
            ) => ({
                id,
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
                lastSyncedDataRepoSha,
            });
            const renderStats = {
                beforeSha: 'sha-synced',
                afterSha: 'sha-new',
                filesChanged: 4,
                durationMs: 50,
            };

            it('HEAD unchanged: skipped:no-changes, no render, Work stamped, one rate-limited skip row, no backoff', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(syncedWork('work-same'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-synced' });

                await expect(service.runDataSync('work-same', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'no-changes',
                });

                expect(markdownGenerator.readDataRepoHead).toHaveBeenCalledWith(
                    expect.objectContaining({ id: 'work-same' }),
                );
                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
                expect(workRepository.update).toHaveBeenCalledTimes(1);
                expect(workRepository.update).toHaveBeenCalledWith('work-same', {
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                });
                expect(activityLogService.log).toHaveBeenCalledTimes(1);
                expect(activityLogService.log).toHaveBeenCalledWith(
                    expect.objectContaining({
                        actionType: ActivityActionType.DATA_SYNC_SKIPPED,
                        summary: 'Sync skipped: no-changes',
                        details: { kind: 'skipped', source: 'poll', reason: 'no-changes' },
                    }),
                );
                expect(cacheManager.set).toHaveBeenCalledWith(
                    'data-sync:skip-noise:no-changes:work-same',
                    '1',
                    3_600_000,
                );
                expect(cacheManager.set).not.toHaveBeenCalledWith(
                    'data-sync:retry-after:work-same',
                    expect.anything(),
                    expect.anything(),
                );
            });

            it('HEAD unchanged inside the noise window: no second skip row, Work still stamped', async () => {
                cacheManager.get.mockImplementation(async (key: string) =>
                    key === 'data-sync:skip-noise:no-changes:work-same' ? '1' : null,
                );
                workRepository.findById.mockResolvedValue(syncedWork('work-same'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-synced' });

                await expect(service.runDataSync('work-same', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'no-changes',
                });

                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
                expect(activityLogService.log).not.toHaveBeenCalled();
                expect(cacheManager.set).not.toHaveBeenCalled();
                expect(workRepository.update).toHaveBeenCalledWith('work-same', {
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                });
            });

            it('HEAD moved: renders against it (expectedSourceSha) and records the rendered SHA', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(syncedWork('work-moved'));
                markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-new' });
                markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);

                await expect(service.runDataSync('work-moved', 'poll')).resolves.toMatchObject({
                    status: 'success',
                    stats: { afterSha: 'sha-new', filesChanged: 4 },
                });

                expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledWith(
                    expect.objectContaining({ id: 'work-moved' }),
                    expect.objectContaining({ id: 'owner-1' }),
                    { expectedSourceSha: 'sha-new' },
                );
                expect(workRepository.update).toHaveBeenCalledWith(
                    'work-moved',
                    expect.objectContaining({ lastSyncedDataRepoSha: 'sha-new' }),
                );
            });

            it('first sync (no SHA recorded yet): renders', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(syncedWork('work-first', null));
                markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-first' });
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    ...renderStats,
                    beforeSha: undefined,
                    afterSha: 'sha-first',
                });

                await expect(service.runDataSync('work-first', 'poll')).resolves.toMatchObject({
                    status: 'success',
                });
                expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.anything(),
                    { expectedSourceSha: 'sha-first' },
                );
            });

            it('HEAD read fails (provider error): renders as before, without an expected SHA', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(syncedWork('work-flaky'));
                markdownGenerator.readDataRepoHead.mockRejectedValue(
                    new Error('HTTP Error: 502 Bad Gateway'),
                );
                markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);

                await expect(service.runDataSync('work-flaky', 'poll')).resolves.toMatchObject({
                    status: 'success',
                });
                expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.anything(),
                    { expectedSourceSha: undefined },
                );
                expect(activityLogService.log).not.toHaveBeenCalledWith(
                    expect.objectContaining({ actionType: ActivityActionType.DATA_SYNC_FAILED }),
                );
            });

            it('HEAD read without git credentials: skipped:app-not-installed-and-no-credentials, no render', async () => {
                const warnSpy = jest
                    .spyOn(Logger.prototype, 'warn')
                    .mockImplementation(() => undefined);
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(syncedWork('work-nocreds'));
                const noCredentials = new Error(
                    'No connected account found for user owner-1 with provider github',
                );
                noCredentials.name = 'NoGitCredentialsError';
                markdownGenerator.readDataRepoHead.mockRejectedValue(noCredentials);

                await expect(service.runDataSync('work-nocreds', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'app-not-installed-and-no-credentials',
                });
                expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
                expect(activityLogService.log).not.toHaveBeenCalledWith(
                    expect.objectContaining({ actionType: ActivityActionType.DATA_SYNC_FAILED }),
                );
                warnSpy.mockRestore();
            });

            it.each<SyncSource>(['manual', 'webhook'])(
                '%s sync with an unchanged HEAD still renders',
                async (source) => {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(syncedWork('work-forced'));
                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-synced' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({
                        ...renderStats,
                        afterSha: 'sha-synced',
                    });

                    await expect(service.runDataSync('work-forced', source)).resolves.toMatchObject(
                        {
                            status: 'success',
                        },
                    );
                    expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledWith(
                        expect.objectContaining({ id: 'work-forced' }),
                        expect.anything(),
                        { expectedSourceSha: 'sha-synced' },
                    );
                    expect(activityLogService.log).not.toHaveBeenCalledWith(
                        expect.objectContaining({
                            details: expect.objectContaining({ reason: 'no-changes' }),
                        }),
                    );
                },
            );

            // The HEAD a no-data/ skip records is what stops the next polls: on
            // whichever pod they run, they end at `no-changes` without asking
            // the provider again, let alone cloning, until a commit lands.
            it.each([
                ['no-data-dir', 'no-data-dir'],
                ['no-data', 'data-repo-empty'],
            ] as const)(
                'skipped as %s: the next poll with the same HEAD stops at no-changes; a new HEAD is checked again',
                async (renderSkip, reason) => {
                    cacheManager.get.mockResolvedValue(null);
                    // The Work row as the database holds it between polls.
                    const row: Record<string, unknown> = syncedWork('work-no-data', null);
                    workRepository.findById.mockImplementation(async () => ({ ...row }));
                    workRepository.update.mockImplementation(
                        async (_id: string, patch: Record<string, unknown>) => {
                            Object.assign(row, patch);
                        },
                    );
                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-1' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({
                        skipped: renderSkip,
                        filesChanged: 0,
                        durationMs: 3,
                    });

                    await expect(service.runDataSync('work-no-data', 'poll')).resolves.toEqual({
                        status: 'skipped',
                        reason,
                    });
                    expect(row.lastSyncedDataRepoSha).toBe('sha-1');

                    await expect(service.runDataSync('work-no-data', 'poll')).resolves.toEqual({
                        status: 'skipped',
                        reason: 'no-changes',
                    });
                    expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledTimes(1);

                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-2' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({
                        ...renderStats,
                        afterSha: 'sha-2',
                    });
                    await expect(
                        service.runDataSync('work-no-data', 'poll'),
                    ).resolves.toMatchObject({
                        status: 'success',
                    });
                    expect(markdownGenerator.syncFromDataRepo).toHaveBeenCalledTimes(2);
                    expect(markdownGenerator.syncFromDataRepo).toHaveBeenLastCalledWith(
                        expect.anything(),
                        expect.anything(),
                        { expectedSourceSha: 'sha-2' },
                    );
                    expect(row.lastSyncedDataRepoSha).toBe('sha-2');
                },
            );

            it('HEAD unknown (read failed) and no data/: skipped, nothing recorded as synced', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue(syncedWork('work-flaky', null));
                markdownGenerator.readDataRepoHead.mockRejectedValue(new Error('502'));
                markdownGenerator.syncFromDataRepo.mockResolvedValue({
                    skipped: 'no-data',
                    filesChanged: 0,
                    durationMs: 3,
                });

                await expect(service.runDataSync('work-flaky', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'data-repo-empty',
                });
                expect(workRepository.update).toHaveBeenCalledWith('work-flaky', {
                    pendingSyncRequestedAt: null,
                    lastPolledAt: expect.any(Date),
                });
            });

            describe('announces a moved data repository (sites that build from it)', () => {
                const announced = () =>
                    eventEmitter.emit.mock.calls.filter(
                        ([name]) => name === DataRepositoryChangedEvent.EVENT_NAME,
                    );

                it.each<SyncSource>(['poll', 'webhook', 'manual'])(
                    'HEAD moved (%s): announced with the Work and the new HEAD, and the render runs',
                    async (source) => {
                        cacheManager.get.mockResolvedValue(null);
                        workRepository.findById.mockResolvedValue(syncedWork('work-moved'));
                        markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-new' });
                        markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);

                        await expect(
                            service.runDataSync('work-moved', source),
                        ).resolves.toMatchObject({
                            status: 'success',
                        });

                        expect(announced()).toEqual([
                            [
                                DataRepositoryChangedEvent.EVENT_NAME,
                                new DataRepositoryChangedEvent('work-moved', 'sha-new'),
                            ],
                        ]);
                    },
                );

                it('first sync (no SHA recorded yet): announced', async () => {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(syncedWork('work-first', null));
                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-first' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);

                    await service.runDataSync('work-first', 'poll');

                    expect(announced()).toHaveLength(1);
                });

                it('a landing page (no data/ folder, the render skips) is announced too', async () => {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(syncedWork('work-landing'));
                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-new' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({ skipped: true });

                    await expect(service.runDataSync('work-landing', 'webhook')).resolves.toEqual({
                        status: 'skipped',
                        reason: 'data-repo-empty',
                    });
                    expect(announced()).toHaveLength(1);
                });

                it('a data repository the provider reports without data/ (not cloned) is announced too', async () => {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(syncedWork('work-landing'));
                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-new' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue({
                        skipped: 'no-data-dir',
                        filesChanged: 0,
                        durationMs: 3,
                    });

                    await expect(service.runDataSync('work-landing', 'poll')).resolves.toEqual({
                        status: 'skipped',
                        reason: 'no-data-dir',
                    });
                    expect(announced()).toEqual([
                        [
                            DataRepositoryChangedEvent.EVENT_NAME,
                            new DataRepositoryChangedEvent('work-landing', 'sha-new'),
                        ],
                    ]);
                });

                it.each<SyncSource>(['poll', 'webhook'])(
                    'HEAD unchanged (%s): not announced',
                    async (source) => {
                        cacheManager.get.mockResolvedValue(null);
                        workRepository.findById.mockResolvedValue(syncedWork('work-same'));
                        markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-synced' });
                        markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);

                        await service.runDataSync('work-same', source);

                        expect(announced()).toEqual([]);
                    },
                );

                it('HEAD unknown (read failed): not announced, the render runs as before', async () => {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(syncedWork('work-flaky'));
                    markdownGenerator.readDataRepoHead.mockRejectedValue(new Error('502'));
                    markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);

                    await expect(service.runDataSync('work-flaky', 'poll')).resolves.toMatchObject({
                        status: 'success',
                    });
                    expect(announced()).toEqual([]);
                });

                it('a listener that throws does not fail the sync', async () => {
                    cacheManager.get.mockResolvedValue(null);
                    workRepository.findById.mockResolvedValue(syncedWork('work-moved'));
                    markdownGenerator.readDataRepoHead.mockResolvedValue({ sha: 'sha-new' });
                    markdownGenerator.syncFromDataRepo.mockResolvedValue(renderStats);
                    eventEmitter.emit.mockImplementation(() => {
                        throw new Error('listener blew up');
                    });
                    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

                    await expect(service.runDataSync('work-moved', 'poll')).resolves.toMatchObject({
                        status: 'success',
                    });
                    expect(warn).toHaveBeenCalledWith(
                        expect.stringContaining('Failed to announce the data-repository change'),
                    );
                    warn.mockRestore();
                });
            });

            it('runs after the pipeline-running gate: a generating Work is not even read', async () => {
                cacheManager.get.mockResolvedValue(null);
                workRepository.findById.mockResolvedValue({
                    ...syncedWork('work-gen'),
                    generateStatus: { status: GenerateStatusType.GENERATING },
                });

                await expect(service.runDataSync('work-gen', 'poll')).resolves.toEqual({
                    status: 'skipped',
                    reason: 'generation-in-progress',
                });
                expect(markdownGenerator.readDataRepoHead).not.toHaveBeenCalled();
            });
        });

        it('Gate 2 work-not-found: returns failed:work-not-found when the row is missing', async () => {
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue(null);

            const outcome = await service.runDataSync('work-ghost', 'poll');
            expect(outcome).toMatchObject({
                status: 'failed',
                errorClass: 'work-not-found',
            });
            expect(markdownGenerator.syncFromDataRepo).not.toHaveBeenCalled();
            expect(workRepository.update).not.toHaveBeenCalled();
        });
    });

    // EW-628 G10 — telemetry counter increments via the optional
    // AnalyticsService. Names locked by DATA_SYNC_METRICS in
    // packages/agent/src/cache/data-sync-metrics.ts and the Phase 8
    // contract spec (data-sync-metrics.spec.ts).
    describe('telemetry counters (EW-628 G10)', () => {
        beforeEach(() => stubLockServiceAcquired());

        it('lock contention emits data_sync_lock_contention_total once with the source label', async () => {
            stubLockServiceContended();
            await service.runDataSync('work-busy', 'webhook');
            expect(analyticsService.track).toHaveBeenCalledWith(
                'work-busy',
                'data_sync_lock_contention_total',
                expect.objectContaining({ source: 'webhook' }),
            );
        });

        it('success emits data_sync_success_total + data_sync_duration_ms with stats labels', async () => {
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'w-ok',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            markdownGenerator.syncFromDataRepo.mockResolvedValue({
                afterSha: 'sha-x',
                filesChanged: 4,
                durationMs: 250,
            });

            await service.runDataSync('w-ok', 'manual');

            expect(analyticsService.track).toHaveBeenCalledWith('w-ok', 'data_sync_success_total', {
                source: 'manual',
            });
            expect(analyticsService.track).toHaveBeenCalledWith(
                'w-ok',
                'data_sync_duration_ms',
                expect.objectContaining({ source: 'manual', value: 250, filesChanged: 4 }),
            );
        });

        it('skipped emits data_sync_skipped_total with reason + source labels', async () => {
            cacheManager.get.mockImplementation(async (key: string) =>
                key === 'data-sync:retry-after:w-skip' ? '1' : null,
            );

            await service.runDataSync('w-skip', 'poll');

            expect(analyticsService.track).toHaveBeenCalledWith(
                'w-skip',
                'data_sync_skipped_total',
                expect.objectContaining({ source: 'poll', reason: 'retry-backoff' }),
            );
        });

        it('failed emits data_sync_failed_total with errorClass + source labels (errorTail not sent)', async () => {
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'w-fail',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            markdownGenerator.syncFromDataRepo.mockRejectedValue(
                Object.assign(new Error('404 Not Found'), {
                    stderr: 'remote: Repository not found.',
                }),
            );

            await service.runDataSync('w-fail', 'webhook');

            const failCall = analyticsService.track.mock.calls.find(
                (c) => c[1] === 'data_sync_failed_total',
            );
            expect(failCall).toBeDefined();
            expect(failCall![0]).toBe('w-fail');
            expect(failCall![2]).toEqual({
                source: 'webhook',
                errorClass: 'data-repo-unreachable',
            });
            // errorTail (potentially PII / high-cardinality) must NOT leak into PostHog.
            expect(failCall![2]).not.toHaveProperty('errorTail');
        });

        it('telemetry failures never break the sync path', async () => {
            analyticsService.track.mockImplementation(() => {
                throw new Error('PostHog down');
            });
            cacheManager.get.mockResolvedValue(null);
            workRepository.findById.mockResolvedValue({
                id: 'w-resilient',
                user: { id: 'owner-1' },
                generateStatus: { status: GenerateStatusType.GENERATED },
            });
            markdownGenerator.syncFromDataRepo.mockResolvedValue({
                afterSha: 'sha-y',
                filesChanged: 1,
                durationMs: 10,
            });

            const outcome = await service.runDataSync('w-resilient', 'webhook');
            expect(outcome.status).toBe('success');
        });
    });
});
