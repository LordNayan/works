import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ActivityLogService } from '@ever-works/agent/activity-log';
import { WorkGenerationHistoryRepository } from '@ever-works/agent/database';
import { ActivityActionType, ActivityStatus } from '@ever-works/agent/entities';
import type { ActivityLog } from '@ever-works/agent/entities';
import {
    UserCreatedEvent,
    UserConfirmedEvent,
    UserPasswordChangedEvent,
    MemberInvitedEvent,
} from '../events';
import {
    WorkCreatedEvent,
    WorkGenerationCompletedEvent,
    WorksConfigSyncFailedEvent,
    DeploymentDispatchedEvent,
    DeploymentCompletedEvent,
    DeploymentFailedEvent,
} from '@ever-works/agent/events';

interface DeploymentOutcome {
    action: string;
    status: ActivityStatus;
    summary: string;
    details: Record<string, unknown>;
}

@Injectable()
export class ActivityLogListener {
    private readonly logger = new Logger(ActivityLogListener.name);

    constructor(
        private readonly activityLogService: ActivityLogService,
        private readonly generationHistoryRepository: WorkGenerationHistoryRepository,
    ) {}

    @OnEvent(WorkCreatedEvent.EVENT_NAME)
    async onWorkCreated(event: WorkCreatedEvent) {
        try {
            // When the platform provisions the underlying repo on the user's
            // behalf (EW-614 — "Ever Works Git" storage), the event carries a
            // `platformActor` payload. We record it under `metadata.actor` so
            // the activity-log UI can show "Ever Works (on your behalf)"
            // instead of attributing the action to the user alone.
            const metadata = event.platformActor
                ? {
                      actor: {
                          kind: event.platformActor.actorKind,
                          id: event.platformActor.actor,
                      },
                      repository: {
                          fullName: event.platformActor.repoFullName,
                          htmlUrl: event.platformActor.htmlUrl,
                      },
                  }
                : undefined;

            await this.activityLogService.log({
                userId: event.work.userId,
                workId: event.work.id,
                actionType: ActivityActionType.WORK_CREATED,
                action: 'work.created',
                status: ActivityStatus.COMPLETED,
                summary: `Created work: ${event.work.name}`,
                metadata,
            });
        } catch (error) {
            this.logger.error('Failed to log work created activity:', error);
        }
    }

    @OnEvent(WorkGenerationCompletedEvent.EVENT_NAME)
    async onGenerationCompleted(event: WorkGenerationCompletedEvent) {
        try {
            const work = event.work;
            const latestHistory = await this.generationHistoryRepository.findLatestCompletedByWork(
                work.id,
            );
            const status = this.activityLogService.resolveGenerationActivityStatus(work);
            const summary = this.activityLogService.formatGenerationCompletionSummary(
                work,
                latestHistory,
            );

            const details = {
                itemsCount: latestHistory?.totalItemsCount ?? work.itemsCount ?? 0,
                newItemsCount: latestHistory?.newItemsCount ?? 0,
                updatedItemsCount: latestHistory?.updatedItemsCount ?? 0,
                generateStatus: work.generateStatus,
            };

            const inProgressEntry = await this.activityLogService.findLatestByUserWorkActionStatus({
                userId: work.userId,
                workId: work.id,
                actionType: ActivityActionType.GENERATION,
                status: ActivityStatus.IN_PROGRESS,
            });

            if (inProgressEntry) {
                await this.activityLogService.updateStatus(inProgressEntry.id, status, details, {
                    action: 'generation.completed',
                    summary,
                });
                return;
            }

            await this.activityLogService.log({
                userId: work.userId,
                workId: work.id,
                actionType: ActivityActionType.GENERATION,
                action: 'generation.completed',
                status,
                summary,
                details,
            });
        } catch (error) {
            this.logger.error('Failed to log generation completed activity:', error);
        }
    }

    @OnEvent(WorksConfigSyncFailedEvent.EVENT_NAME)
    async onWorksConfigSyncFailed(event: WorksConfigSyncFailedEvent) {
        try {
            await this.activityLogService.log({
                userId: event.userId,
                workId: event.workId,
                actionType: ActivityActionType.WORKS_CONFIG_SYNC,
                action: 'works_config.sync_failed',
                status: ActivityStatus.FAILED,
                summary: `Failed to sync .works/works.yml to ${event.repository}`,
                details: {
                    reason: event.reason,
                    repository: event.repository,
                    error: event.errorMessage,
                },
            });
        } catch (error) {
            this.logger.error('Failed to log .works/works.yml sync failure activity:', error);
        }
    }

    @OnEvent(UserCreatedEvent.EVENT_NAME)
    async onUserCreated(event: UserCreatedEvent) {
        try {
            await this.activityLogService.log({
                userId: event.user.id,
                actionType: ActivityActionType.USER_SIGNUP,
                action: 'user.signup',
                status: ActivityStatus.COMPLETED,
                summary: 'Account created',
            });
        } catch (error) {
            this.logger.error('Failed to log user signup activity:', error);
        }
    }

    @OnEvent(UserConfirmedEvent.EVENT_NAME)
    async onUserConfirmed(event: UserConfirmedEvent) {
        try {
            await this.activityLogService.log({
                userId: event.user.id,
                actionType: ActivityActionType.USER_LOGIN,
                action: 'user.confirmed',
                status: ActivityStatus.COMPLETED,
                summary: `Signed in via ${event.user.registrationProvider || 'email'}`,
            });
        } catch (error) {
            this.logger.error('Failed to log user confirmed activity:', error);
        }
    }

    @OnEvent(UserPasswordChangedEvent.EVENT_NAME)
    async onPasswordChanged(event: UserPasswordChangedEvent) {
        try {
            await this.activityLogService.log({
                userId: event.user.id,
                actionType: ActivityActionType.PASSWORD_CHANGED,
                action: 'user.password_changed',
                status: ActivityStatus.COMPLETED,
                summary: 'Password changed',
                ipAddress: event.ipAddress,
            });
        } catch (error) {
            this.logger.error('Failed to log password changed activity:', error);
        }
    }

    @OnEvent(MemberInvitedEvent.EVENT_NAME)
    async onMemberInvited(event: MemberInvitedEvent) {
        try {
            await this.activityLogService.log({
                userId: event.inviter.id,
                workId: event.work.id,
                actionType: ActivityActionType.MEMBER_INVITED,
                action: 'member.invited',
                status: ActivityStatus.COMPLETED,
                summary: `Invited ${event.invitee.email} as ${event.role} to ${event.work.name}`,
                details: {
                    inviteeEmail: event.invitee.email,
                    role: event.role,
                },
            });
        } catch (error) {
            this.logger.error('Failed to log member invited activity:', error);
        }
    }

    @OnEvent(DeploymentDispatchedEvent.EVENT_NAME)
    async onDeploymentDispatched(event: DeploymentDispatchedEvent) {
        try {
            const { work, userId, providerId, providerName, deploymentId } = event.payload;
            await this.activityLogService.log({
                userId,
                workId: work.id,
                actionType: ActivityActionType.DEPLOYMENT,
                action: 'deployment.dispatched',
                status: ActivityStatus.IN_PROGRESS,
                summary: `Dispatched deployment workflow for ${work.name} via ${providerName}`,
                details: withDeploymentId({ providerId, providerName }, deploymentId),
            });
        } catch (error) {
            this.logger.error('Failed to log deployment dispatched activity:', error);
        }
    }

    @OnEvent(DeploymentCompletedEvent.EVENT_NAME)
    async onDeploymentCompleted(event: DeploymentCompletedEvent) {
        try {
            const { work, userId, providerId, providerName, url, deploymentId } = event.payload;
            await this.recordDeploymentOutcome(userId, work.id, deploymentId, {
                action: 'deployment.succeeded',
                status: ActivityStatus.COMPLETED,
                summary: url
                    ? `Deployed ${work.name} to ${url}`
                    : `Deployed ${work.name} via ${providerName}`,
                details: withDeploymentId({ providerId, providerName, url }, deploymentId),
            });
        } catch (error) {
            this.logger.error('Failed to log deployment completed activity:', error);
        }
    }

    @OnEvent(DeploymentFailedEvent.EVENT_NAME)
    async onDeploymentFailed(event: DeploymentFailedEvent) {
        try {
            const { work, userId, providerId, providerName, terminalState, error, deploymentId } =
                event.payload;
            const action =
                terminalState === 'CANCELED' ? 'deployment.cancelled' : 'deployment.failed';
            const status =
                terminalState === 'CANCELED' ? ActivityStatus.CANCELLED : ActivityStatus.FAILED;
            await this.recordDeploymentOutcome(userId, work.id, deploymentId, {
                action,
                status,
                summary: `Deployment ${terminalState.toLowerCase()} for ${work.name} via ${providerName}`,
                details: withDeploymentId(
                    { providerId, providerName, terminalState, error },
                    deploymentId,
                ),
            });
        } catch (err) {
            this.logger.error('Failed to log deployment failed activity:', err);
        }
    }

    /**
     * The verifier sends exactly one outcome per deployment. It closes every
     * in-progress row that records the deployment: its dispatch and, for a
     * rollback, the rollback's own row, filed under the member who asked while
     * the dispatch is filed under the owner. Failing that, it closes the latest
     * open row of that user and Work, as before rows recorded their deployment,
     * unless the outcome names a deployment and that row records another one.
     * With no row to close, the outcome gets a row of its own.
     */
    private async recordDeploymentOutcome(
        userId: string,
        workId: string,
        deploymentId: string | undefined,
        outcome: DeploymentOutcome,
    ): Promise<void> {
        const openEntries = await this.findOpenDeploymentEntries(userId, workId, deploymentId);

        for (const openEntry of openEntries) {
            const details = { ...openEntry.details, ...outcome.details };
            await this.activityLogService.updateStatus(openEntry.id, outcome.status, details, {
                action: outcome.action,
                summary: outcome.summary,
            });
        }

        if (openEntries.length > 0) {
            return;
        }

        await this.activityLogService.log({
            userId,
            workId,
            actionType: ActivityActionType.DEPLOYMENT,
            ...outcome,
        });
    }

    private async findOpenDeploymentEntries(
        userId: string,
        workId: string,
        deploymentId: string | undefined,
    ): Promise<ActivityLog[]> {
        const open = {
            workId,
            actionType: ActivityActionType.DEPLOYMENT,
            status: ActivityStatus.IN_PROGRESS,
        };

        if (deploymentId) {
            const deploymentEntries = await this.activityLogService.findByWorkDeployment({
                ...open,
                deploymentId,
            });
            if (deploymentEntries.length > 0) {
                return deploymentEntries;
            }
        }

        const latestEntry = await this.activityLogService.findLatestByUserWorkActionStatus({
            ...open,
            userId,
        });
        if (!latestEntry) {
            return [];
        }
        // The outcome's own rows were all found above, so a deployment id
        // recorded here can only be another deployment's.
        const isAnotherDeploymentsEntry =
            Boolean(deploymentId) && Boolean(latestEntry.details?.deploymentId);
        if (isAnotherDeploymentsEntry) {
            return [];
        }
        return [latestEntry];
    }
}

function withDeploymentId(
    details: Record<string, unknown>,
    deploymentId: string | undefined,
): Record<string, unknown> {
    if (!deploymentId) {
        return details;
    }
    return { ...details, deploymentId };
}
