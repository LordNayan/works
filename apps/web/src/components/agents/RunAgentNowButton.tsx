'use client';

import { useId, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Zap } from 'lucide-react';
import { toast } from 'sonner';
import { runAgentNowAction } from '@/app/actions/agents';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import type { AgentStatus } from '@/lib/api/agents.shared';
import { useAgentRunEnd } from '@/lib/hooks/use-agent-run-end';
import { runNowBlockReason, runNowSkipMessageKey } from './agent-run-now';

interface Props {
    agentId: string;
    status: AgentStatus;
}

/**
 * Starts one run of the Agent now, whatever its heartbeat cadence: a manual
 * Agent has no schedule row to run it from. Disabled, with the reason, for
 * the statuses the API refuses, and while the run it started is open (the
 * API refuses a second one until then).
 */
export function RunAgentNowButton({ agentId, status }: Props) {
    const t = useTranslations('dashboard.agentsPage.settings.identity');
    const [isStarting, startStarting] = useTransition();
    const [startedRunId, setStartedRunId] = useState<string | null>(null);
    const reasonId = useId();
    const hasStarted = startedRunId !== null;
    const blockReason = runNowBlockReason(status, hasStarted);
    useAgentRunEnd(agentId, startedRunId, () => {
        setStartedRunId(null);
    });
    const isBlocked = blockReason !== null;

    const runNow = () => {
        startStarting(async () => {
            try {
                const result = await runAgentNowAction(agentId);
                if (!result.ok) {
                    toast.error(result.message || t('runFailed'));
                    return;
                }
                if (result.outcome === 'dispatched') {
                    setStartedRunId(result.runId ?? null);
                    toast.success(t('runStarted'));
                    return;
                }
                toast.info(t(runNowSkipMessageKey(result.reason)));
            } catch {
                toast.error(t('runFailed'));
            }
        });
    };

    const renderButton = (describedBy?: string) => (
        <Button
            variant="secondary"
            size="sm"
            onClick={runNow}
            loading={isStarting}
            disabled={isBlocked}
            aria-describedby={describedBy}
            className="gap-1.5 px-2.5 py-1 text-xs"
            data-testid="agent-run-now"
        >
            <Zap className="h-3.5 w-3.5" />
            {t('runNow')}
        </Button>
    );

    if (!isBlocked) {
        return renderButton();
    }
    return (
        <Tooltip content={t(blockReason)} position="bottom">
            {renderButton(reasonId)}
            <span id={reasonId} className="sr-only" data-testid="agent-run-now-reason">
                {t(blockReason)}
            </span>
        </Tooltip>
    );
}
