import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { WorkRepository } from '@ever-works/agent/database';
import { config } from '@ever-works/agent/config';
import { DataSyncService } from './data-sync.service';
import type { DataSyncOutcome, SyncSource } from './data-sync.types';

/**
 * What one tick did with one due Work. Mirrors the shape
 * `WorkScheduleDispatcherService.dispatchDue` uses so the trigger run history
 * surfaces a consistent envelope across the two dispatchers.
 *
 * - `dispatched` — the Work was queued on this pod; its sync runs after the
 *   tick has answered.
 * - `skipped` — the Work was already queued or syncing on this pod
 *   (`message: 'already-queued'`), so this tick added nothing.
 * - `failed` — kept for the envelope; a tick no longer fails a Work, because
 *   it no longer runs the sync. A sync's own failure lands where it always
 *   did as well: the `data_sync_failed` activity row and the retry-backoff.
 */
export interface DataSyncDispatchEntry {
    workId: string;
    source: SyncSource;
    outcome: 'dispatched' | 'skipped' | 'failed';
    /** Short human-readable reason for skipped / failed rows. */
    message?: string;
}

export interface DataSyncDispatchSummary {
    /** Cap applied per path (`SCHEDULED_UPDATES_MAX_BATCH` env, default 25). */
    limit: number;
    /** Total candidate Works across both paths. */
    dueCount: number;
    /** Works queued on this pod by this tick. */
    dispatched: number;
    /** Works this tick found already queued or syncing on this pod. */
    skipped: number;
    /** Always 0 since the sync moved out of the tick (see {@link DataSyncDispatchEntry}). */
    failed: number;
    entries: DataSyncDispatchEntry[];
}

/** One Work waiting in this pod's queue. */
interface QueuedSync {
    workId: string;
    source: SyncSource;
}

/**
 * EW-628 dispatcher — picks the due Works on each cron tick and hands them to
 * {@link DataSyncService.runDataSync}. Spec:
 * `docs/specs/features/data-repo-instant-sync/spec.md` §5.3 + plan §3/§4.
 *
 * Two paths, read on the same tick:
 *
 *  - **Path A — webhook flush**: Works where the GitHub App `push`
 *    handler set `pendingSyncRequestedAt` and the 30 s debounce window
 *    has elapsed. Synced with `runDataSync(workId, 'webhook')`.
 *    A successful sync inside the three-gate body clears
 *    `pendingSyncRequestedAt`.
 *
 *  - **Path B — poller fallback**: Works without the App installed,
 *    whose `lastPolledAt` is older than `syncIntervalMinutes` minutes.
 *    Synced with `runDataSync(workId, 'poll')`. Inside the lock,
 *    `runDataSync` reads the data-repo HEAD (git-provider API, no clone)
 *    and, when it equals `lastSyncedDataRepoSha`, skips the render with
 *    `no-changes` (one activity row per `skipNoiseWindowMs`). Only a
 *    moved HEAD clones, renders and pushes.
 *
 * ## The tick answers at once; the syncs run after it (Gauzy Ever Works #560)
 *
 * The `data-repo-sync-dispatcher` Trigger task reaches {@link dispatchDue}
 * over the internal RPC channel, whose client gives up after 45 s
 * (`TRIGGER_INTERNAL_REQUEST_TIMEOUT_MS`). The tick used to await every
 * render inside that request, so one large Work (prod 2026-12-13: a 5.6 MB
 * README split into 170 category pages) failed the run and made every Work
 * behind it wait. Now the tick only claims the due Works and queues them;
 * a single runner per pod syncs the queue one Work at a time after the
 * response. What the tick used to guarantee still holds:
 *
 *  - **One sync per Work at a time, across pods.** The runner calls the same
 *    `runDataSync`, which takes the `data-sync:<workId>` lock. A Work is
 *    queued at most once per pod (`claimed`), and a webhook Work another
 *    pod has flushed meanwhile (its `pendingSyncRequestedAt` cleared) is
 *    dropped instead of rendered twice.
 *  - **Polls advance.** Every poller-due Work gets its `lastPolledAt`
 *    stamped before the tick answers, so no later tick on any pod picks it
 *    again before its next interval, whatever its sync does.
 *  - **Renders stay serial on a pod**, as they were inside one tick. Ticks
 *    that overlapped a slow render used to start a second serial chain on
 *    the same pod; the single runner now also bounds that.
 *
 * A pod that stops loses its queue: a webhook Work is still pending and the
 * next tick picks it again; a poller Work waits for its next interval, as a
 * failed poll does.
 *
 * Both paths gate on `subscriptions.dataSync.dispatcherEnabled` — when
 * `false` the dispatcher returns an empty summary so the cron stays
 * registered but the system stays inert.
 */
@Injectable()
export class DataSyncDispatcherService implements OnApplicationShutdown {
    private readonly logger = new Logger(DataSyncDispatcherService.name);

    /** Works claimed on this pod that have not started their sync, oldest first. */
    private readonly queue: QueuedSync[] = [];

    /** Every Work queued or syncing on this pod, so a later tick does not queue it twice. */
    private readonly claimed = new Set<string>();

    /** The runner draining {@link queue}; `null` while the pod has nothing to sync. */
    private running: Promise<void> | null = null;

    /** Set on shutdown: the runner starts no further sync. */
    private stopping = false;

    constructor(
        private readonly workRepository: WorkRepository,
        private readonly dataSyncService: DataSyncService,
    ) {}

    async dispatchDue(limit?: number): Promise<DataSyncDispatchSummary> {
        const summary: DataSyncDispatchSummary = {
            limit: limit ?? config.subscriptions.getMaxBatch(),
            dueCount: 0,
            dispatched: 0,
            skipped: 0,
            failed: 0,
            entries: [],
        };

        if (!config.subscriptions.dataSync.dispatcherEnabled()) {
            this.logger.debug(
                'Data-sync dispatcher disabled (subscriptions.dataSync.dispatcherEnabled=false); skipping tick',
            );
            return summary;
        }

        // A stopping pod syncs nothing more, so it claims nothing either: a
        // claim here would stamp `lastPolledAt` (delaying the poll by a whole
        // interval) and report Works as dispatched that no runner will sync.
        if (this.stopping) {
            this.logger.debug('Data-sync dispatcher shutting down; skipping tick');
            return summary;
        }

        const debounceMs = config.subscriptions.dataSync.getDebounceMs();
        const [webhookDue, pollerDue] = await Promise.all([
            this.workRepository.findWebhookFlushDueWorks(debounceMs, summary.limit),
            this.workRepository.findPollerDueWorks(summary.limit),
        ]);

        summary.dueCount = webhookDue.length + pollerDue.length;

        // Path A — webhook flush
        for (const work of webhookDue) {
            this.claim(work.id, 'webhook', summary);
        }

        // Path B — poller. Stamp `lastPolledAt` before answering: it is the
        // claim that keeps every later tick, on any pod, from picking the
        // Work again before its next interval, and a failed run still resets
        // the cadence — without it a broken Work would hot-loop every tick.
        // The successful render gate ALSO sets `lastPolledAt` (G3), so the
        // timestamp is representative of the actual poll moment regardless
        // of outcome.
        for (const work of pollerDue) {
            try {
                await this.workRepository.update(work.id, { lastPolledAt: new Date() });
            } catch (err) {
                this.logger.warn(
                    `Data-sync poller: failed to stamp lastPolledAt for work=${work.id}: ${(err as Error).message ?? err}`,
                );
            }
            this.claim(work.id, 'poll', summary);
        }

        this.startRunner();

        if (summary.dueCount > 0) {
            this.logger.debug(
                `Data-sync dispatch tick — webhook=${webhookDue.length} poller=${pollerDue.length} queued=${summary.dispatched} already-queued=${summary.skipped} waiting=${this.queue.length}`,
            );
        }
        return summary;
    }

    /**
     * Resolves once this pod has nothing queued and no sync running. The
     * dispatch never waits for it; specs do, to read what the syncs did.
     */
    async whenIdle(): Promise<void> {
        while (this.running) {
            await this.running;
        }
    }

    /**
     * Drop the queue on shutdown so a stopping pod starts no new clone. The
     * sync already running is left to finish or die with the process; its
     * lock row expires after `DATA_SYNC_LOCK_TTL_SECONDS` if it dies.
     * (Runs only where Nest's shutdown hooks are enabled.)
     */
    onApplicationShutdown(): void {
        this.stopping = true;
        for (const item of this.queue.splice(0)) {
            this.claimed.delete(item.workId);
        }
    }

    /** Queue `workId` unless this pod already has it queued or syncing. */
    private claim(workId: string, source: SyncSource, summary: DataSyncDispatchSummary): void {
        if (this.claimed.has(workId)) {
            summary.skipped += 1;
            summary.entries.push({ workId, source, outcome: 'skipped', message: 'already-queued' });
            return;
        }
        this.claimed.add(workId);
        this.queue.push({ workId, source });
        summary.dispatched += 1;
        summary.entries.push({ workId, source, outcome: 'dispatched' });
    }

    /** Start the runner unless it is already draining the queue. */
    private startRunner(): void {
        if (this.running || this.stopping || this.queue.length === 0) {
            return;
        }
        this.running = this.drain()
            .catch((err: unknown) => {
                // `drain` catches per Work; this is the last line of defence
                // so a bug can never surface as an unhandled rejection.
                this.logger.error(
                    `Data-sync runner stopped: ${err instanceof Error ? err.message : String(err)}`,
                );
            })
            .finally(() => {
                this.running = null;
                // A tick that queued between the last `shift()` and this
                // callback saw the runner still set and did not start one.
                this.startRunner();
            });
    }

    /** Sync the queued Works one at a time until the queue is empty. */
    private async drain(): Promise<void> {
        let next: QueuedSync | undefined;
        while (!this.stopping && (next = this.queue.shift())) {
            try {
                await this.runOne(next.workId, next.source);
            } finally {
                this.claimed.delete(next.workId);
            }
        }
    }

    /**
     * Sync one Work and log what happened. Never throws: `runDataSync` never
     * throws by contract and writes its own activity row; the try/catch is
     * defence in depth for the rare case where the lock service itself blows
     * up (DB outage, etc.), so one Work cannot stop the queue.
     */
    private async runOne(workId: string, source: SyncSource): Promise<void> {
        const startedAt = Date.now();
        try {
            if (source === 'webhook' && !(await this.stillPending(workId))) {
                this.logger.debug(
                    `Data-sync: work=${workId} was flushed by another sync while queued; dropped`,
                );
                return;
            }
            const outcome = await this.dataSyncService.runDataSync(workId, source);
            this.logOutcome(workId, source, outcome, Date.now() - startedAt);
        } catch (err) {
            this.logger.warn(
                `Data-sync dispatcher: runDataSync(${workId}, ${source}) threw: ${
                    err instanceof Error ? err.message : String(err)
                }`,
            );
        }
    }

    /**
     * Whether a webhook Work still waits for its flush. Another pod's tick
     * may have queued and synced the same Work while it sat in this queue;
     * that sync cleared `pendingSyncRequestedAt`, and rendering it again
     * would only repeat the clone and push. A push that landed since sets it
     * again, and then the Work is synced as usual. A Work deleted meanwhile
     * has nothing to flush either.
     */
    private async stillPending(workId: string): Promise<boolean> {
        const work = await this.workRepository.findById(workId);
        return Boolean(work?.pendingSyncRequestedAt);
    }

    private logOutcome(
        workId: string,
        source: SyncSource,
        outcome: DataSyncOutcome,
        durationMs: number,
    ): void {
        const prefix = `Data-sync run work=${workId} source=${source}`;
        if (outcome.status === 'success') {
            this.logger.log(`${prefix} succeeded in ${durationMs}ms`);
        } else if (outcome.status === 'skipped') {
            this.logger.debug(`${prefix} skipped (${outcome.reason}) in ${durationMs}ms`);
        } else {
            this.logger.warn(`${prefix} failed (${outcome.errorClass}) in ${durationMs}ms`);
        }
    }
}
