import { Injectable, Logger, Optional } from '@nestjs/common';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { config } from '../config';
import { AgentRepository } from '../database/repositories/agent.repository';
import { AgentRunRepository } from '../database/repositories/agent-run.repository';
import { ActivityActionType, ActivityStatus } from '../entities/activity-log.types';
import { AgentHaltReason, AgentIdleBehavior, AgentStatus } from '../entities/agent.entity';
import type { Agent } from '../entities/agent.entity';
import { AgentHaltService } from './agent-halt.service';
import { computeNextHeartbeat, isScheduledCadence } from './heartbeat-cron';
import { RunDispatchGateService } from './run-dispatch-gate.service';

export interface AgentDispatchEntry {
    agentId: string;
    scope: string;
    scheduledFor: string | null;
    outcome: 'dispatched' | 'skipped' | 'failed';
    message?: string;
    runId?: string;
}

export interface AgentDispatchSummary {
    limit: number;
    dueCount: number;
    dispatched: number;
    skipped: number;
    failed: number;
    recoveredStuck: number;
    entries: AgentDispatchEntry[];
}

/**
 * Side-effecting dispatcher contract injected at construction so the
 * service stays decoupled from `@ever-works/tasks`. The Trigger.dev
 * task wrapper supplies a real implementation that enqueues
 * `agent-heartbeat`; unit tests stub a synchronous one. Returns a
 * stable identifier (e.g. the Trigger.dev run handle) for the
 * dispatched run.
 */
export interface AgentHeartbeatTrigger {
    enqueue(payload: {
        agentId: string;
        userId: string;
        scheduledFor: Date;
        runId?: string;
    }): Promise<{ runId: string }>;
}

export const AGENT_HEARTBEAT_TRIGGER = 'AGENT_HEARTBEAT_TRIGGER' as const;

/** The Agent whose cadence produced no next heartbeat, and the run it last finished. */
export interface UnschedulableCadenceInput {
    agentId: string;
    userId: string;
    cadence: string;
    runId?: string | null;
}

/** Longest stretch of a cadence quoted in the error log line. */
const LOGGED_CADENCE_MAX_CHARS = 100;

/**
 * Agents/Skills/Tasks PR #1017 — Phase 6.2.
 *
 * Heartbeat dispatcher. Mirrors `WorkScheduleDispatcherService.dispatchDue`
 * — finds due Agents, atomically claims each one via
 * `AgentRepository.tryClaimForRun`, and hands them to the heartbeat
 * trigger. The CAS guard is what stops two concurrent dispatcher
 * invocations from racing the same Agent into a double-run.
 *
 * Stuck-running recovery (Agents whose RUNNING claim never released
 * because the worker died mid-run) happens at the top of each call
 * — older than `AGENT_STUCK_TIMEOUT_MINUTES`, status reset to
 * ACTIVE, nextHeartbeatAt computed fresh from the cadence.
 */
@Injectable()
export class AgentScheduleDispatcherService {
    private readonly logger = new Logger(AgentScheduleDispatcherService.name);

    constructor(
        private readonly agentRepository: AgentRepository,
        private readonly agentRunRepository: AgentRunRepository,
        // Run orchestration — the same concurrency choke point every
        // other dispatch path uses. Heartbeat runs DEFER rather than
        // park (see {@link admitHeartbeat}). Appended LAST + @Optional()
        // per the positional-spec arity rule; without it the dispatcher
        // behaves exactly as it did before.
        @Optional() private readonly dispatchGate?: RunDispatchGateService,
        // Both appended LAST + @Optional() for the same arity rule. Without
        // them an unschedulable cadence is logged and nothing else changes.
        @Optional() private readonly halt?: AgentHaltService,
        @Optional() private readonly activityLog?: ActivityLogService,
    ) {}

    /**
     * Stop an Agent whose heartbeat cadence has no upcoming time, and say why.
     *
     * `computeNextHeartbeat` answers null for a cadence that does not parse
     * or never matches again inside its lookahead: a 29 February cron after
     * its last leap day, or a cadence written by a path that does not run
     * the create/update check (an Agent import). Releasing such an Agent
     * with a null slot left it `active` with nothing scheduled, and every
     * surface read it as idle. It is paused through its halt record
     * instead, so its status states the reason, and an `AGENT_PAUSED` row
     * lands in its activity. Changing the cadence and resuming starts it
     * again.
     *
     * The caller has already found that the cadence is scheduled and has
     * no next slot; it is not recomputed here, since a cadence that never
     * matches walks the whole lookahead. Returns whether the Agent moved
     * to `paused`.
     */
    async pauseForUnschedulableCadence(input: UnschedulableCadenceInput): Promise<boolean> {
        const quoted = JSON.stringify(input.cadence.slice(0, LOGGED_CADENCE_MAX_CHARS));
        this.logger.error(
            `Agent ${input.agentId}: heartbeat cadence ${quoted} has no upcoming time; pausing it`,
        );
        if (!this.halt) return false;

        const result = await this.halt.halt(input.agentId, AgentHaltReason.SCHEDULE, {
            runId: input.runId ?? null,
        });
        if (result.written) {
            await this.logSchedulePause(input);
        }
        return result.transitioned;
    }

    /** Best-effort: the pause stands even when its activity row cannot be written. */
    private async logSchedulePause(input: UnschedulableCadenceInput): Promise<void> {
        if (!this.activityLog) return;
        try {
            await this.activityLog.log({
                userId: input.userId,
                action: ActivityActionType.AGENT_PAUSED,
                actionType: ActivityActionType.AGENT_PAUSED,
                status: ActivityStatus.COMPLETED,
                summary: `agent ${input.agentId} — ${ActivityActionType.AGENT_PAUSED}`,
                details: {
                    status: AgentStatus.PAUSED,
                    reason: AgentHaltReason.SCHEDULE,
                    runId: input.runId ?? null,
                    resourceType: 'agent',
                    resourceId: input.agentId,
                },
            });
        } catch (err) {
            this.logger.warn(`Failed to log the schedule pause of Agent ${input.agentId}: ${err}`);
        }
    }

    /**
     * Heartbeat admission.
     *
     * Heartbeat runs DEFER instead of parking: `drainForWork` promotes
     * concurrency-parked rows through the Task-keyed dispatch paths, and
     * a heartbeat run has no Task — a parked one would sit in `queued`
     * forever with nothing able to drain it (the drain says so out loud:
     * "parked run has no taskId — cannot drain"). Skipping is both
     * correct and self-healing: the cron re-offers the Agent on its next
     * tick, and run-now tells the caller to try again.
     *
     * Never throws: a broken valve must not stop the sweep, so a
     * counting failure admits.
     */
    private async admitHeartbeat(agent: Agent): Promise<boolean> {
        if (!this.dispatchGate) return true;
        try {
            // No `reserve` callback: nothing is created when a heartbeat
            // is refused, so there is no count+insert window to close.
            const admission = await this.dispatchGate.admit({
                userId: agent.userId,
                // Heartbeats are Agent-scoped, not Work-scoped — the
                // org/user valve is the one that applies.
                workId: null,
                organizationId: agent.organizationId ?? null,
            });
            return admission.admitted;
        } catch (err) {
            this.logger.warn(
                `Dispatch gate admit failed for Agent ${agent.id} — failing open: ${err}`,
            );
            return true;
        }
    }

    /**
     * The idle tick of a `noop` Agent: a scheduled heartbeat with no open
     * Task assigned to it (agents/spec.md §5.2). Only the scheduled sweep
     * asks; run-now and Task or chat runs never skip.
     *
     * Never throws: when the Tasks cannot be read the heartbeat runs, as it
     * did before the setting was honoured.
     */
    private async isIdleNoopTick(agent: Agent): Promise<boolean> {
        if (agent.idleBehavior !== AgentIdleBehavior.NOOP) return false;
        try {
            const hasWork = await this.agentRepository.hasOpenAssignedTasks(agent.id);
            return !hasWork;
        } catch (err) {
            this.logger.warn(
                `Open Tasks of Agent ${agent.id} could not be read, running its heartbeat: ${err}`,
            );
            return false;
        }
    }

    /**
     * Skip an idle `noop` tick the way the dispatch gate skips a deferred
     * one (nothing claimed, nothing created), except that the schedule moves
     * to the next slot: an idle Agent would otherwise be re-offered on every
     * sweep and its next heartbeat would read as overdue.
     *
     * Answers null when the tick is not skipped and dispatches as usual.
     * A cadence with no next time is one of them: moving the schedule to
     * nothing would leave the Agent active with no heartbeat, so its tick
     * runs and the heartbeat worker pauses it with the schedule as reason.
     */
    private async skipIdleNoopTick(agent: Agent): Promise<AgentDispatchEntry | null> {
        if (!(await this.isIdleNoopTick(agent))) return null;
        const nextSlot = computeNextHeartbeat(agent.heartbeatCadence);
        if (nextSlot === null) return null;
        const dueAt = agent.nextHeartbeatAt ?? null;
        let moved = false;
        if (dueAt) {
            moved = await this.agentRepository.skipDueHeartbeat(agent.id, dueAt, nextSlot);
        }
        if (!moved) {
            return this.entry(agent, { outcome: 'skipped', message: 'already claimed' });
        }
        this.logger.log(
            `Agent ${agent.id} has nothing assigned and idles with noop: tick skipped.`,
        );
        return this.entry(agent, { outcome: 'skipped', message: 'idle-noop' });
    }

    /**
     * Caller is the Trigger.dev cron wrapper, which knows how to enqueue
     * downstream `agent-heartbeat` runs. Passing the trigger in keeps
     * this package free of a `@trigger.dev/sdk` runtime dependency.
     */
    async dispatchDue(
        trigger: AgentHeartbeatTrigger,
        limit = config.agents.getMaxBatch(),
    ): Promise<AgentDispatchSummary> {
        if (!config.agents.dispatcherEnabled()) {
            this.logger.warn(
                'Agent dispatcher disabled (AGENTS_DISPATCHER_ENABLED=false), skipping',
            );
            return {
                limit,
                dueCount: 0,
                dispatched: 0,
                skipped: 0,
                failed: 0,
                recoveredStuck: 0,
                entries: [],
            };
        }

        const recoveredStuck = await this.recoverStuckRunning();

        const due = await this.agentRepository.findDueForHeartbeat(limit);
        const summary: AgentDispatchSummary = {
            limit,
            dueCount: due.length,
            dispatched: 0,
            skipped: 0,
            failed: 0,
            recoveredStuck,
            entries: [],
        };

        for (const agent of due) {
            // Review-fix C11: track whether the CAS-claim succeeded so a
            // failure between claim and enqueue can release the Agent
            // back to ACTIVE instead of leaving it stuck in RUNNING
            // for ~30 min until the stuck-recovery sweeper picks it up.
            let originalNext: Date | null = null;
            let enqueueSucceeded = false;
            // Hoisted so the catch can reconcile a row that was created before
            // the enqueue threw — `dispatchOne` already does this; this path
            // did not, leaving the run orphaned in `queued`.
            let createdRun: { id: string } | null = null;
            try {
                // A `noop` Agent with nothing assigned skips its tick before
                // anything is claimed or created: no run, no AI call.
                const idleSkip = await this.skipIdleNoopTick(agent);
                if (idleSkip) {
                    summary.entries.push(idleSkip);
                    summary.skipped += 1;
                    continue;
                }

                // Run orchestration — the concurrency valve applies to the
                // heartbeat cron too. Checked BEFORE the CAS claim so a
                // refusal costs nothing to undo: the Agent keeps its
                // `nextHeartbeatAt` and is simply re-offered next tick.
                if (!(await this.admitHeartbeat(agent))) {
                    this.logger.log(
                        `Agent ${agent.id} deferred by the dispatch gate — retrying next tick.`,
                    );
                    summary.skipped += 1;
                    summary.entries.push(
                        this.entry(agent, {
                            outcome: 'skipped',
                            message: 'concurrency-limit',
                        }),
                    );
                    continue;
                }

                originalNext = await this.agentRepository.tryClaimForRun(agent.id);
                if (!originalNext) {
                    this.logger.warn(
                        `Agent ${agent.id} was already claimed by another dispatcher worker — skipping`,
                    );
                    summary.skipped += 1;
                    summary.entries.push(
                        this.entry(agent, { outcome: 'skipped', message: 'already claimed' }),
                    );
                    continue;
                }

                // Persist a queued run row up-front so the heartbeat worker
                // can find it via `findInFlightForTaskAgent` (chat-dedup) and
                // so the Activity tab shows the run before the worker boots.
                const run = await this.agentRunRepository.createQueued({
                    agentId: agent.id,
                    userId: agent.userId,
                    triggerKind: 'heartbeat',
                    tenantId: agent.tenantId ?? null,
                    organizationId: agent.organizationId ?? null,
                });
                createdRun = run ?? null;

                const handle = await trigger.enqueue({
                    agentId: agent.id,
                    userId: agent.userId,
                    scheduledFor: originalNext,
                    runId: run.id,
                });
                enqueueSucceeded = true;
                await this.stampTriggerRunId(run.id, handle.runId);

                summary.dispatched += 1;
                summary.entries.push(
                    this.entry(agent, {
                        outcome: 'dispatched',
                        runId: run?.id ?? handle.runId,
                    }),
                );
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.logger.error(
                    `Failed to dispatch Agent ${agent.id}: ${message}`,
                    error as Error,
                );
                summary.failed += 1;
                summary.entries.push(this.entry(agent, { outcome: 'failed', message }));
                // Reconcile the pre-created run, mirroring `dispatchOne`.
                // Without this the row stays `queued` forever: there is no
                // agent_runs sweeper, and the next heartbeat ADOPTS the orphan
                // via findInFlightForAgent (which matches "regardless of
                // trigger kind") rather than creating a fresh row — so the
                // failed dispatch is never recorded as failed and never shows
                // up in the Activity tab, which is the whole reason the row is
                // pre-created.
                if (createdRun && !enqueueSucceeded) {
                    try {
                        await this.agentRunRepository.markDispatchFailed(
                            createdRun.id,
                            `dispatch-failed: ${message}`,
                        );
                    } catch (failErr) {
                        this.logger.warn(
                            `Failed to mark orphan AgentRun ${createdRun.id} failed: ${failErr}`,
                        );
                    }
                }
                // Review-fix C11: release the CAS claim so the Agent
                // returns to ACTIVE immediately. Without this the row
                // stays in RUNNING with no worker until the next
                // stuck-recovery sweep.
                if (originalNext && !enqueueSucceeded) {
                    try {
                        await this.agentRepository.releaseAfterRun(
                            agent.id,
                            originalNext,
                            'dispatch-failed',
                        );
                    } catch (releaseErr) {
                        this.logger.warn(
                            `Failed to release CAS claim for ${agent.id} after dispatch failure: ${releaseErr}`,
                        );
                    }
                }
            }
        }

        return summary;
    }

    /**
     * FU-2 — one-shot heartbeat dispatch for a single Agent. Bypasses
     * the `nextHeartbeatAt` schedule entirely (the controller's
     * "Run now" affordance). Still CAS-claims the Agent so two
     * concurrent run-now calls can't double-fire.
     *
     * Returns either the queued AgentRun id (success) or a structured
     * `{ skipped: true, reason }` so the controller can surface the
     * outcome to the user instead of swallowing a 500.
     */
    async dispatchOne(
        trigger: AgentHeartbeatTrigger,
        agentId: string,
    ): Promise<
        | { outcome: 'dispatched'; runId: string }
        | {
              outcome: 'skipped';
              reason: 'already-claimed' | 'agent-missing' | 'inactive' | 'concurrency-limit';
          }
        | { outcome: 'failed'; message: string }
    > {
        const agent = await this.agentRepository.findById(agentId);
        if (!agent) {
            return { outcome: 'skipped', reason: 'agent-missing' };
        }
        if (agent.status !== AgentStatus.ACTIVE && agent.status !== AgentStatus.ERROR) {
            return { outcome: 'skipped', reason: 'inactive' };
        }
        // Run orchestration — run-now is a dispatch like any other. Checked
        // before the CAS claim so a refusal leaves no state to unwind, and
        // reported as a `skipped` reason the caller can retry on (a
        // heartbeat run cannot be parked — nothing could ever drain it).
        if (!(await this.admitHeartbeat(agent))) {
            return { outcome: 'skipped', reason: 'concurrency-limit' };
        }

        // FU-2 review fix (codex P1): manual run-now must work for
        // agents with no scheduled heartbeat (default manual-cadence)
        // and for ERROR-status agents (operator retry path). Use the
        // manual-variant claim that doesn't require `nextHeartbeatAt`
        // and that preserves prior status for the release-on-failure
        // path. Otherwise default agents would silently 200 with
        // `outcome: skipped, reason: already-claimed` while no run
        // was actually in flight.
        let priorClaim: Awaited<ReturnType<typeof this.agentRepository.tryClaimForManualRun>> =
            null;
        let createdRun: { id: string } | null = null;
        let enqueueSucceeded = false;
        try {
            priorClaim = await this.agentRepository.tryClaimForManualRun(agent.id);
            if (!priorClaim) {
                return { outcome: 'skipped', reason: 'already-claimed' };
            }

            const run = await this.agentRunRepository.createQueued({
                agentId: agent.id,
                userId: agent.userId,
                triggerKind: 'manual',
                tenantId: agent.tenantId ?? null,
                organizationId: agent.organizationId ?? null,
            });
            createdRun = run ?? null;
            const handle = await trigger.enqueue({
                agentId: agent.id,
                userId: agent.userId,
                scheduledFor: priorClaim.priorNextHeartbeatAt ?? new Date(),
                runId: run.id,
            });
            enqueueSucceeded = true;
            await this.stampTriggerRunId(run.id, handle.runId);
            return { outcome: 'dispatched', runId: run?.id ?? handle.runId };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.error(`run-now dispatch failed for ${agent.id}: ${message}`);
            // FU-2 review fix (greptile P1): if the AgentRun row was
            // created but the trigger enqueue failed, the row would be
            // stuck in `queued` forever (stuck-run sweeper only resets
            // RUNNING). Mark it failed so re-runs aren't blocked.
            // FU-3: via markDispatchFailed, which is `queued`-only — an
            // enqueue that threw on timeout may still have been accepted,
            // and the worker owns the row once it reaches `running`.
            if (createdRun && !enqueueSucceeded) {
                try {
                    await this.agentRunRepository.markDispatchFailed(
                        createdRun.id,
                        `dispatch-failed: ${message}`,
                    );
                } catch (failErr) {
                    this.logger.warn(
                        `Failed to mark orphan AgentRun ${createdRun.id} failed: ${failErr}`,
                    );
                }
            }
            if (priorClaim && !enqueueSucceeded) {
                try {
                    await this.agentRepository.releaseAfterManualRunFailure(
                        agent.id,
                        priorClaim,
                        'dispatch-failed',
                    );
                } catch (releaseErr) {
                    this.logger.warn(
                        `Failed to release CAS claim for ${agent.id} after run-now failure: ${releaseErr}`,
                    );
                }
            }
            return { outcome: 'failed', message };
        }
    }

    /**
     * Sweep Agents that are stuck in RUNNING past the stuck-timeout
     * window and reset them to ACTIVE with a fresh nextHeartbeatAt
     * computed from their cadence. The worker may have died mid-run;
     * leaving the row in RUNNING forever would make it invisible to
     * the dispatcher.
     */
    /**
     * Record the Trigger.dev handle id on the AgentRun so a cancel arriving
     * before the worker starts can still reach the remote run.
     *
     * Deliberately swallows: this runs AFTER `enqueueSucceeded = true`, and a
     * throw escaping here would land in the dispatch catch block and report a
     * successful dispatch as failed — releasing the CAS claim and, before the
     * `enqueueSucceeded` guard, marking the run dispatch-failed while its
     * Trigger.dev run was happily executing. Losing the stamp only costs a
     * remote cancel.
     */
    private async stampTriggerRunId(runId: string, triggerRunId: string): Promise<void> {
        try {
            await this.agentRunRepository.setTriggerRunId(runId, triggerRunId);
        } catch (err) {
            this.logger.warn(`Failed to stamp triggerRunId on AgentRun ${runId}: ${err}`);
        }
    }

    private async recoverStuckRunning(): Promise<number> {
        const stuckTimeoutMinutes = config.agents.getStuckTimeoutMinutes();
        const cutoff = new Date(Date.now() - stuckTimeoutMinutes * 60_000);
        const stuck = await this.agentRepository.findStuckRunning(cutoff);
        let count = 0;
        for (const agent of stuck) {
            const cadence = agent.heartbeatCadence;
            const next = computeNextHeartbeat(cadence);
            await this.agentRepository.updateById(agent.id, {
                status: AgentStatus.ACTIVE,
                nextHeartbeatAt: next,
                lastRunStatus: 'recovered-stuck',
            });
            count += 1;
            const scheduleLost = next === null && isScheduledCadence(cadence);
            if (scheduleLost) {
                await this.pauseForUnschedulableCadence({
                    agentId: agent.id,
                    userId: agent.userId,
                    cadence,
                });
            }
        }
        if (count > 0) {
            this.logger.warn(`Recovered ${count} stuck-running Agent(s)`);
        }
        return count;
    }

    private entry(
        agent: Agent,
        details: Pick<AgentDispatchEntry, 'outcome' | 'message' | 'runId'>,
    ): AgentDispatchEntry {
        return {
            agentId: agent.id,
            scope: agent.scope,
            scheduledFor: agent.nextHeartbeatAt?.toISOString() ?? null,
            outcome: details.outcome,
            message: details.message,
            runId: details.runId,
        };
    }
}
