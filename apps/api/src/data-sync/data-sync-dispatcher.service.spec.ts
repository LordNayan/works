// EW-628 G7 — same barrel-mock pattern as data-sync.service.spec.ts.
// `@ever-works/agent/{database,config}` barrels transitively import
// NestJS modules whose source uses the agent-side `@src/...` path
// alias, which the API jest config rewrites to a non-existent dir.
jest.mock('@ever-works/agent/activity-log', () => ({
    ActivityLogService: class ActivityLogService {},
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
            getMaxBatch: () => 25,
            dataSync: {
                dispatcherEnabled: jest.fn().mockReturnValue(true),
                getDebounceMs: () => 30_000,
            },
        },
    },
}));

import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkRepository } from '@ever-works/agent/database';
import { config } from '@ever-works/agent/config';
import { DataSyncDispatcherService } from './data-sync-dispatcher.service';
import { DataSyncService } from './data-sync.service';
import type { DataSyncOutcome } from './data-sync.types';

const dispatcherEnabledMock = config.subscriptions.dataSync.dispatcherEnabled as jest.Mock;

/** A promise the test settles by hand: a render that takes as long as the test wants. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

/** Let every pending promise callback run (the runner chains a few between syncs). */
async function flushPromises(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await new Promise((r) => setImmediate(r));
    }
}

describe('DataSyncDispatcherService (EW-628 G7)', () => {
    let service: DataSyncDispatcherService;
    let workRepository: {
        findWebhookFlushDueWorks: jest.Mock;
        findPollerDueWorks: jest.Mock;
        findById: jest.Mock;
        update: jest.Mock;
    };
    let dataSyncService: { runDataSync: jest.Mock };

    beforeEach(async () => {
        dispatcherEnabledMock.mockReset();
        dispatcherEnabledMock.mockReturnValue(true);
        workRepository = {
            findWebhookFlushDueWorks: jest.fn().mockResolvedValue([]),
            findPollerDueWorks: jest.fn().mockResolvedValue([]),
            // A webhook Work is still waiting for its flush unless a test says otherwise.
            findById: jest.fn().mockImplementation(async (id: string) => ({
                id,
                pendingSyncRequestedAt: new Date(Date.now() - 60_000),
            })),
            update: jest.fn().mockResolvedValue(null),
        };
        dataSyncService = { runDataSync: jest.fn().mockResolvedValue(successOutcome()) };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                DataSyncDispatcherService,
                { provide: WorkRepository, useValue: workRepository },
                { provide: DataSyncService, useValue: dataSyncService },
            ],
        }).compile();

        service = module.get(DataSyncDispatcherService);
    });

    afterEach(async () => {
        await service.whenIdle();
        jest.restoreAllMocks();
    });

    const successOutcome = (): DataSyncOutcome => ({
        status: 'success',
        stats: { filesChanged: 1, durationMs: 10 },
    });
    const failedOutcome = (): DataSyncOutcome => ({
        status: 'failed',
        errorClass: 'data-repo-unreachable',
        errorTail: 'remote: Repository not found.',
    });

    describe('flag gate', () => {
        it('returns an empty summary and runs neither path when dispatcherEnabled = false', async () => {
            dispatcherEnabledMock.mockReturnValue(false);

            const summary = await service.dispatchDue();
            await service.whenIdle();
            expect(summary).toEqual({
                limit: expect.any(Number),
                dueCount: 0,
                dispatched: 0,
                skipped: 0,
                failed: 0,
                entries: [],
            });
            expect(workRepository.findWebhookFlushDueWorks).not.toHaveBeenCalled();
            expect(workRepository.findPollerDueWorks).not.toHaveBeenCalled();
            expect(dataSyncService.runDataSync).not.toHaveBeenCalled();
        });
    });

    describe('Path A — webhook flush', () => {
        it('queues every webhook-due Work and syncs each with runDataSync(workId, "webhook")', async () => {
            workRepository.findWebhookFlushDueWorks.mockResolvedValue([
                { id: 'w-1' },
                { id: 'w-2' },
            ]);

            const summary = await service.dispatchDue();
            await service.whenIdle();

            expect(workRepository.findWebhookFlushDueWorks).toHaveBeenCalledWith(
                30_000,
                expect.any(Number),
            );
            expect(dataSyncService.runDataSync).toHaveBeenNthCalledWith(1, 'w-1', 'webhook');
            expect(dataSyncService.runDataSync).toHaveBeenNthCalledWith(2, 'w-2', 'webhook');
            expect(summary).toMatchObject({ dueCount: 2, dispatched: 2, skipped: 0, failed: 0 });
            expect(summary.entries).toEqual([
                { workId: 'w-1', source: 'webhook', outcome: 'dispatched' },
                { workId: 'w-2', source: 'webhook', outcome: 'dispatched' },
            ]);
        });

        it('drops a queued webhook Work that another sync flushed while it waited', async () => {
            workRepository.findWebhookFlushDueWorks.mockResolvedValue([{ id: 'w-flushed' }]);
            workRepository.findById.mockResolvedValue({
                id: 'w-flushed',
                pendingSyncRequestedAt: null,
            });

            await service.dispatchDue();
            await service.whenIdle();

            expect(workRepository.findById).toHaveBeenCalledWith('w-flushed');
            expect(dataSyncService.runDataSync).not.toHaveBeenCalled();
        });
    });

    describe('Path B — poller', () => {
        it('stamps lastPolledAt for every poller-due Work before answering, then syncs each with "poll"', async () => {
            workRepository.findPollerDueWorks.mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }]);
            const render = deferred<DataSyncOutcome>();
            dataSyncService.runDataSync.mockReturnValue(render.promise);

            await service.dispatchDue();

            // Both claims are in before the tick answers, though p-1 is still rendering.
            expect(workRepository.update).toHaveBeenCalledTimes(2);
            expect(workRepository.update).toHaveBeenNthCalledWith(
                1,
                'p-1',
                expect.objectContaining({ lastPolledAt: expect.any(Date) }),
            );
            expect(workRepository.update).toHaveBeenNthCalledWith(
                2,
                'p-2',
                expect.objectContaining({ lastPolledAt: expect.any(Date) }),
            );

            render.resolve(successOutcome());
            await service.whenIdle();
            expect(dataSyncService.runDataSync).toHaveBeenNthCalledWith(1, 'p-1', 'poll');
            expect(dataSyncService.runDataSync).toHaveBeenNthCalledWith(2, 'p-2', 'poll');
            // A poll Work is never re-read: its claim is the lastPolledAt stamp.
            expect(workRepository.findById).not.toHaveBeenCalled();
        });

        it('still queues the sync even if the lastPolledAt UPDATE fails (defence in depth)', async () => {
            workRepository.findPollerDueWorks.mockResolvedValue([{ id: 'p-fail' }]);
            workRepository.update.mockRejectedValueOnce(new Error('row locked'));

            const summary = await service.dispatchDue();
            await service.whenIdle();
            expect(dataSyncService.runDataSync).toHaveBeenCalledWith('p-fail', 'poll');
            expect(summary.dispatched).toBe(1);
        });
    });

    describe('a slow render (Gauzy Ever Works #560)', () => {
        it('neither fails nor delays the dispatch response', async () => {
            workRepository.findWebhookFlushDueWorks.mockResolvedValue([{ id: 'w-huge' }]);
            workRepository.findPollerDueWorks.mockResolvedValue([{ id: 'p-small' }]);
            // The first render takes far longer than the worker's 45 s request budget.
            const hugeRender = deferred<DataSyncOutcome>();
            dataSyncService.runDataSync.mockImplementation((workId: string) =>
                workId === 'w-huge' ? hugeRender.promise : Promise.resolve(successOutcome()),
            );

            let timer: NodeJS.Timeout | undefined;
            const answered = await Promise.race([
                service.dispatchDue(),
                new Promise<'still waiting'>((r) => {
                    timer = setTimeout(() => r('still waiting'), 1_000);
                }),
            ]).finally(() => clearTimeout(timer));

            expect(answered).toEqual({
                limit: 25,
                dueCount: 2,
                dispatched: 2,
                skipped: 0,
                failed: 0,
                entries: [
                    { workId: 'w-huge', source: 'webhook', outcome: 'dispatched' },
                    { workId: 'p-small', source: 'poll', outcome: 'dispatched' },
                ],
            });
            // The huge render has started; the next Work waits for it (renders stay serial).
            await flushPromises();
            expect(dataSyncService.runDataSync).toHaveBeenCalledTimes(1);
            expect(dataSyncService.runDataSync).toHaveBeenCalledWith('w-huge', 'webhook');

            hugeRender.resolve(successOutcome());
            await service.whenIdle();
            expect(dataSyncService.runDataSync).toHaveBeenCalledTimes(2);
            expect(dataSyncService.runDataSync).toHaveBeenLastCalledWith('p-small', 'poll');
        });

        it('lets the next tick answer at once and not queue a Work this pod already has', async () => {
            workRepository.findWebhookFlushDueWorks.mockResolvedValue([{ id: 'w-huge' }]);
            const hugeRender = deferred<DataSyncOutcome>();
            dataSyncService.runDataSync.mockReturnValue(hugeRender.promise);

            await service.dispatchDue();
            await flushPromises();
            // One minute later the Work is still pending (its render has not finished).
            const nextTick = await service.dispatchDue();

            expect(nextTick).toMatchObject({ dueCount: 1, dispatched: 0, skipped: 1, failed: 0 });
            expect(nextTick.entries).toEqual([
                {
                    workId: 'w-huge',
                    source: 'webhook',
                    outcome: 'skipped',
                    message: 'already-queued',
                },
            ]);

            hugeRender.resolve(successOutcome());
            await service.whenIdle();
            expect(dataSyncService.runDataSync).toHaveBeenCalledTimes(1);

            // Once its sync is over, a later tick may queue the Work again.
            dataSyncService.runDataSync.mockResolvedValue(successOutcome());
            const later = await service.dispatchDue();
            await service.whenIdle();
            expect(later.dispatched).toBe(1);
            expect(dataSyncService.runDataSync).toHaveBeenCalledTimes(2);
        });
    });

    describe('runner', () => {
        it('keeps going after a failed outcome or a runDataSync throw, and logs both', async () => {
            const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
            workRepository.findWebhookFlushDueWorks.mockResolvedValue([
                { id: 'w-fail' },
                { id: 'w-throw' },
                { id: 'w-ok' },
            ]);
            dataSyncService.runDataSync
                .mockResolvedValueOnce(failedOutcome())
                .mockRejectedValueOnce(new Error('lock service crashed'))
                .mockResolvedValueOnce(successOutcome());

            await service.dispatchDue();
            await service.whenIdle();

            expect(dataSyncService.runDataSync).toHaveBeenCalledTimes(3);
            expect(dataSyncService.runDataSync).toHaveBeenLastCalledWith('w-ok', 'webhook');
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'work=w-fail source=webhook failed (data-repo-unreachable)',
                ),
            );
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'runDataSync(w-throw, webhook) threw: lock service crashed',
                ),
            );
        });

        it('starts no further sync once the application shuts down', async () => {
            workRepository.findWebhookFlushDueWorks.mockResolvedValue([
                { id: 'w-running' },
                { id: 'w-queued' },
            ]);
            const render = deferred<DataSyncOutcome>();
            dataSyncService.runDataSync.mockReturnValue(render.promise);

            await service.dispatchDue();
            await flushPromises();
            service.onApplicationShutdown();
            workRepository.findPollerDueWorks.mockResolvedValue([{ id: 'p-late' }]);
            // A tick that lands after shutdown claims nothing: no stamp, nothing reported.
            const lateTick = await service.dispatchDue();
            render.resolve(successOutcome());
            await service.whenIdle();

            expect(lateTick).toMatchObject({ dueCount: 0, dispatched: 0, skipped: 0, entries: [] });
            expect(workRepository.update).not.toHaveBeenCalled();
            expect(dataSyncService.runDataSync).toHaveBeenCalledTimes(1);
            expect(dataSyncService.runDataSync).toHaveBeenCalledWith('w-running', 'webhook');
        });
    });
});
