import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { OnboardingRequest } from '@ever-works/agent/entities';
import { DeploymentCompletedEvent, DeploymentFailedEvent } from '@ever-works/agent/events';
import { OnboardingRequestRepository } from '@ever-works/agent/onboarding';
import { getErrorMessage } from '@ever-works/agent/utils';
import {
    OnboardingTerminalService,
    type TerminalNotification,
} from './onboarding-terminal.service';
import { onboardingSubdomainHost } from './onboarding.service';

type TerminalOutcome = Pick<
    TerminalNotification,
    'status' | 'deploymentUrl' | 'failureCode' | 'failureMessage'
>;

/** The statuses an onboarding waits in until its Work's first deployment ends. */
const OPEN_STATUSES: ReadonlyArray<OnboardingRequest['status']> = ['queued', 'generating'];

/** A canceled or unknown deployment is not an answer yet: the next deployment gives one. */
const FAILED_DEPLOYMENT_STATES: ReadonlySet<string> = new Set(['ERROR', 'TIMEOUT']);

/**
 * Ends the onboarding a Work was registered by when that Work's first deployment finishes: the
 * status URL then answers `deployed` or `failed`, and the agent gets its webhook and state
 * marker once. A Work no registration created, or whose onboarding already ended, is left
 * alone, and nothing here ever fails the deployment.
 */
@Injectable()
export class OnboardingTerminalListener {
    private readonly logger = new Logger(OnboardingTerminalListener.name);

    constructor(
        private readonly onboardingRequests: OnboardingRequestRepository,
        private readonly terminal: OnboardingTerminalService,
    ) {}

    @OnEvent(DeploymentCompletedEvent.EVENT_NAME, { async: true })
    async onDeploymentCompleted(event: DeploymentCompletedEvent): Promise<void> {
        await this.finish(event.payload.work.id, {
            status: 'deployed',
            deploymentUrl: event.payload.url,
        });
    }

    @OnEvent(DeploymentFailedEvent.EVENT_NAME, { async: true })
    async onDeploymentFailed(event: DeploymentFailedEvent): Promise<void> {
        const { terminalState } = event.payload;
        if (!FAILED_DEPLOYMENT_STATES.has(terminalState)) {
            return;
        }
        await this.finish(event.payload.work.id, {
            status: 'failed',
            failureCode: 'deploy_failed',
            failureMessage: `The deployment ended with ${terminalState}.`,
        });
    }

    private async finish(workId: string, outcome: TerminalOutcome): Promise<void> {
        try {
            const row = await this.onboardingRequests.findByWorkId(workId);
            if (!row) {
                return;
            }
            const closed = await this.close(row, outcome);
            if (!closed) {
                return;
            }
            // The account's Settings webhooks already get this deployment's own events.
            await this.terminal.notify(
                {
                    onboardingId: row.id,
                    workId,
                    subdomain: onboardingSubdomainHost(row),
                    ...outcome,
                },
                { includeSubscriptions: false },
            );
        } catch (err) {
            this.logger.warn(
                `onboarding.terminal.listener_failed work=${workId} reason=${getErrorMessage(err)}`,
            );
        }
    }

    /** Moves the row to its terminal status; false when it already ended. */
    private async close(row: OnboardingRequest, outcome: TerminalOutcome): Promise<boolean> {
        if (!OPEN_STATUSES.includes(row.status)) {
            return false;
        }
        return this.onboardingRequests.tryTransition(
            row.id,
            row.status,
            outcome.status,
            failureColumns(outcome),
        );
    }
}

function failureColumns(outcome: TerminalOutcome): Partial<OnboardingRequest> {
    if (!outcome.failureCode) {
        return {};
    }
    return {
        failureCode: outcome.failureCode,
        failureDetail: { code: outcome.failureCode, message: outcome.failureMessage ?? '' },
    };
}
