'use client';

import { useEffect } from 'react';
import { getAgentRunDetailAction } from '@/app/actions/agents';
import { useLatestRef } from '@/lib/hooks/use-latest-ref';

const POLL_INTERVAL_MS = 10_000;

/** A queued or running run still holds its Agent: the dispatcher refuses another one. */
function isRunOpen(status: string): boolean {
    return status === 'queued' || status === 'running';
}

/**
 * Every 10s, and only while `runId` is set, reads that run of the Agent and
 * calls `onEnded` once it is no longer queued or running. Nothing is polled
 * while `runId` is `null`. Poll failures are swallowed: the caller keeps its
 * state until the next tick.
 *
 * Same setInterval-in-effect shape as `use-task-run-polling`.
 */
export function useAgentRunEnd(agentId: string, runId: string | null, onEnded: () => void): void {
    const onEndedRef = useLatestRef(onEnded);

    useEffect(() => {
        if (runId === null) {
            return;
        }
        let cancelled = false;
        let inFlight = false;

        const tick = async () => {
            if (inFlight) {
                return;
            }
            inFlight = true;
            try {
                const run = await getAgentRunDetailAction(agentId, runId);
                const hasEnded = !cancelled && !isRunOpen(run.status);
                if (hasEnded) {
                    onEndedRef.current();
                }
            } catch {
                // Best-effort: the hold stays until the next tick.
            } finally {
                inFlight = false;
            }
        };

        const interval = setInterval(() => void tick(), POLL_INTERVAL_MS);
        return () => {
            cancelled = true;
            clearInterval(interval);
        };
    }, [agentId, runId, onEndedRef]);
}
