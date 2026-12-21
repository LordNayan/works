import type { AgentStatus } from '@/lib/api/agents.shared';

/** Message keys under `dashboard.agentsPage.settings.identity`. */
export type RunNowBlockKey =
    'runReasonPaused' | 'runReasonDraft' | 'runReasonRunning' | 'runReasonArchived';

export type RunNowSkipKey = 'runBusy' | 'runAlreadyStarting';

/**
 * Why `POST /agents/:id/run-now` would refuse this Agent, or `null` when it
 * can run. The API starts a run for an active Agent and retries an errored
 * one; every other status is refused (409).
 */
const BLOCK_REASON: Record<AgentStatus, RunNowBlockKey | null> = {
    active: null,
    error: null,
    paused: 'runReasonPaused',
    draft: 'runReasonDraft',
    running: 'runReasonRunning',
    archived: 'runReasonArchived',
};

/** A run this button just started holds the Agent until it ends, like `running`. */
export function runNowBlockReason(status: AgentStatus, hasStarted: boolean): RunNowBlockKey | null {
    if (hasStarted) {
        return 'runReasonRunning';
    }
    return BLOCK_REASON[status] ?? null;
}

/** A `skipped` answer: too many runs in flight, or another start won the claim. */
export function runNowSkipMessageKey(reason: string | undefined): RunNowSkipKey {
    if (reason === 'concurrency-limit') {
        return 'runBusy';
    }
    return 'runAlreadyStarting';
}
