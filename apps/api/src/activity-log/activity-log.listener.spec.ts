jest.mock('@ever-works/agent/activity-log', () => ({}));
jest.mock('@ever-works/agent/database', () => ({}));
jest.mock('@ever-works/agent/events', () => {
    class WorkCreatedEvent {
        static EVENT_NAME = 'work.created';
    }
    class WorkGenerationCompletedEvent {
        static EVENT_NAME = 'work.generation_completed';
    }
    class WorksConfigSyncFailedEvent {
        static EVENT_NAME = 'works_config.sync_failed';
    }
    class DeploymentDispatchedEvent {
        static EVENT_NAME = 'deployment.dispatched';
    }
    class DeploymentCompletedEvent {
        static EVENT_NAME = 'deployment.completed';
    }
    class DeploymentFailedEvent {
        static EVENT_NAME = 'deployment.failed';
    }
    return {
        WorkCreatedEvent,
        WorkGenerationCompletedEvent,
        WorksConfigSyncFailedEvent,
        DeploymentDispatchedEvent,
        DeploymentCompletedEvent,
        DeploymentFailedEvent,
    };
});

jest.mock('../events', () => {
    class UserCreatedEvent {
        static EVENT_NAME = 'user.created';
    }
    class UserConfirmedEvent {
        static EVENT_NAME = 'user.confirmed';
    }
    class UserPasswordChangedEvent {
        static EVENT_NAME = 'user.password_changed';
    }
    class MemberInvitedEvent {
        static EVENT_NAME = 'work.member_invited';
    }
    return {
        UserCreatedEvent,
        UserConfirmedEvent,
        UserPasswordChangedEvent,
        MemberInvitedEvent,
    };
});
jest.mock('@ever-works/agent/entities', () => ({
    ActivityActionType: {
        WORK_CREATED: 'WORK_CREATED',
        GENERATION: 'GENERATION',
        WORKS_CONFIG_SYNC: 'WORKS_CONFIG_SYNC',
        USER_SIGNUP: 'USER_SIGNUP',
        USER_LOGIN: 'USER_LOGIN',
        PASSWORD_CHANGED: 'PASSWORD_CHANGED',
        MEMBER_INVITED: 'MEMBER_INVITED',
        DEPLOYMENT: 'DEPLOYMENT',
    },
    ActivityStatus: {
        COMPLETED: 'completed',
        FAILED: 'failed',
        IN_PROGRESS: 'in_progress',
        CANCELLED: 'cancelled',
    },
}));

import { ActivityLogListener } from './activity-log.listener';
import { ActivityActionType, ActivityStatus } from '@ever-works/agent/entities';

// The event-class types are only used as TypeScript shapes here; the runtime
// objects we hand to the listener satisfy the same field surface but carry no
// real prototype, so we cast through `any`. Keeping the imports as type-only
// avoids dragging in the agent/events runtime tree (entity modules, etc.).
import type {
    UserCreatedEvent,
    UserConfirmedEvent,
    UserPasswordChangedEvent,
    MemberInvitedEvent,
} from '../events';
import type {
    WorkCreatedEvent,
    WorkGenerationCompletedEvent,
    WorksConfigSyncFailedEvent,
    DeploymentDispatchedEvent,
    DeploymentCompletedEvent,
    DeploymentFailedEvent,
} from '@ever-works/agent/events';

describe('ActivityLogListener', () => {
    let activityLogService: any;
    let generationHistoryRepository: any;
    let listener: ActivityLogListener;
    let loggerErrorSpy: jest.SpyInstance;

    beforeEach(() => {
        activityLogService = {
            log: jest.fn().mockResolvedValue(undefined),
            updateStatus: jest.fn().mockResolvedValue(undefined),
            findLatestByUserWorkActionStatus: jest.fn().mockResolvedValue(null),
            findByWorkDeployment: jest.fn().mockResolvedValue([]),
            resolveGenerationActivityStatus: jest.fn().mockReturnValue(ActivityStatus.COMPLETED),
            formatGenerationCompletionSummary: jest.fn().mockReturnValue('Generated 12 items'),
        };
        generationHistoryRepository = {
            findLatestCompletedByWork: jest.fn().mockResolvedValue(null),
        };
        listener = new ActivityLogListener(activityLogService, generationHistoryRepository);

        loggerErrorSpy = jest
            .spyOn((listener as any).logger, 'error')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('onWorkCreated', () => {
        it('logs a WORK_CREATED activity with the correct fields (no platform actor → no metadata)', async () => {
            const work: any = { id: 'w1', userId: 'u1', name: 'My Work' };
            await listener.onWorkCreated({ work } as WorkCreatedEvent);

            expect(activityLogService.log).toHaveBeenCalledWith({
                userId: 'u1',
                workId: 'w1',
                actionType: ActivityActionType.WORK_CREATED,
                action: 'work.created',
                status: ActivityStatus.COMPLETED,
                summary: 'Created work: My Work',
                metadata: undefined,
            });
        });

        it("EW-614: includes actor+repository metadata when the platform created the repo on the user's behalf", async () => {
            const work: any = { id: 'w1', userId: 'u1', name: 'My Work' };
            const platformActor = {
                actorKind: 'platform' as const,
                actor: 'ever-works-cloud',
                repoFullName: 'ever-works-cloud/evereq-my-work',
                htmlUrl: 'https://github.com/ever-works-cloud/evereq-my-work',
            };
            await listener.onWorkCreated({ work, platformActor } as WorkCreatedEvent);

            expect(activityLogService.log).toHaveBeenCalledWith({
                userId: 'u1',
                workId: 'w1',
                actionType: ActivityActionType.WORK_CREATED,
                action: 'work.created',
                status: ActivityStatus.COMPLETED,
                summary: 'Created work: My Work',
                metadata: {
                    actor: { kind: 'platform', id: 'ever-works-cloud' },
                    repository: {
                        fullName: 'ever-works-cloud/evereq-my-work',
                        htmlUrl: 'https://github.com/ever-works-cloud/evereq-my-work',
                    },
                },
            });
        });

        it('swallows and logs errors from the service', async () => {
            activityLogService.log.mockRejectedValue(new Error('db error'));
            await expect(
                listener.onWorkCreated({ work: { id: 'w', userId: 'u', name: 'n' } } as any),
            ).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onGenerationCompleted', () => {
        const work: any = {
            id: 'w1',
            userId: 'u1',
            itemsCount: 12,
            generateStatus: { code: 'GENERATED' },
        };

        it('updates an existing in-progress entry when one exists', async () => {
            activityLogService.findLatestByUserWorkActionStatus.mockResolvedValue({ id: 'a-old' });
            generationHistoryRepository.findLatestCompletedByWork.mockResolvedValue({
                totalItemsCount: 15,
                newItemsCount: 3,
                updatedItemsCount: 5,
            });
            activityLogService.resolveGenerationActivityStatus.mockReturnValue(
                ActivityStatus.COMPLETED,
            );

            await listener.onGenerationCompleted({ work } as WorkGenerationCompletedEvent);

            expect(activityLogService.updateStatus).toHaveBeenCalledWith(
                'a-old',
                ActivityStatus.COMPLETED,
                expect.objectContaining({
                    itemsCount: 15,
                    newItemsCount: 3,
                    updatedItemsCount: 5,
                    generateStatus: work.generateStatus,
                }),
                expect.objectContaining({
                    action: 'generation.completed',
                    summary: 'Generated 12 items',
                }),
            );
            expect(activityLogService.log).not.toHaveBeenCalled();
        });

        it('creates a new entry when no in-progress entry exists', async () => {
            activityLogService.findLatestByUserWorkActionStatus.mockResolvedValue(null);
            generationHistoryRepository.findLatestCompletedByWork.mockResolvedValue(null);

            await listener.onGenerationCompleted({ work } as WorkGenerationCompletedEvent);

            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'u1',
                    workId: 'w1',
                    actionType: ActivityActionType.GENERATION,
                    action: 'generation.completed',
                    status: ActivityStatus.COMPLETED,
                }),
            );
            expect(activityLogService.updateStatus).not.toHaveBeenCalled();
        });

        it('falls back to work.itemsCount when there is no completed history row', async () => {
            generationHistoryRepository.findLatestCompletedByWork.mockResolvedValue(null);
            await listener.onGenerationCompleted({ work } as WorkGenerationCompletedEvent);

            const details = activityLogService.log.mock.calls[0][0].details;
            expect(details.itemsCount).toBe(12);
            expect(details.newItemsCount).toBe(0);
            expect(details.updatedItemsCount).toBe(0);
        });

        it('swallows errors thrown anywhere in the handler', async () => {
            generationHistoryRepository.findLatestCompletedByWork.mockRejectedValue(
                new Error('repo down'),
            );
            await expect(
                listener.onGenerationCompleted({ work } as WorkGenerationCompletedEvent),
            ).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onWorksConfigSyncFailed', () => {
        const event: any = {
            userId: 'u1',
            workId: 'w1',
            repository: 'org/repo',
            reason: 'permission_denied',
            errorMessage: 'No access token',
        };

        it('logs a WORKS_CONFIG_SYNC failure activity', async () => {
            await listener.onWorksConfigSyncFailed(event as WorksConfigSyncFailedEvent);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    actionType: ActivityActionType.WORKS_CONFIG_SYNC,
                    action: 'works_config.sync_failed',
                    status: ActivityStatus.FAILED,
                    summary: 'Failed to sync .works/works.yml to org/repo',
                    details: {
                        reason: 'permission_denied',
                        repository: 'org/repo',
                        error: 'No access token',
                    },
                }),
            );
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('boom'));
            await expect(
                listener.onWorksConfigSyncFailed(event as WorksConfigSyncFailedEvent),
            ).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onUserCreated', () => {
        it('logs a USER_SIGNUP activity', async () => {
            await listener.onUserCreated({
                user: { id: 'u1' },
            } as UserCreatedEvent);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'u1',
                    actionType: ActivityActionType.USER_SIGNUP,
                    action: 'user.signup',
                    status: ActivityStatus.COMPLETED,
                    summary: 'Account created',
                }),
            );
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(
                listener.onUserCreated({ user: { id: 'u1' } } as any),
            ).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onUserConfirmed', () => {
        it('uses the registration provider when present', async () => {
            await listener.onUserConfirmed({
                user: { id: 'u1', registrationProvider: 'github' },
            } as UserConfirmedEvent);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    summary: 'Signed in via github',
                    actionType: ActivityActionType.USER_LOGIN,
                    action: 'user.confirmed',
                }),
            );
        });

        it('falls back to "email" when registration provider is missing', async () => {
            await listener.onUserConfirmed({
                user: { id: 'u1', registrationProvider: null },
            } as any);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({ summary: 'Signed in via email' }),
            );
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(
                listener.onUserConfirmed({ user: { id: 'u1' } } as any),
            ).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onPasswordChanged', () => {
        it('logs a PASSWORD_CHANGED activity with the IP address', async () => {
            await listener.onPasswordChanged({
                user: { id: 'u1' },
                ipAddress: '127.0.0.1',
            } as UserPasswordChangedEvent);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'u1',
                    actionType: ActivityActionType.PASSWORD_CHANGED,
                    action: 'user.password_changed',
                    status: ActivityStatus.COMPLETED,
                    summary: 'Password changed',
                    ipAddress: '127.0.0.1',
                }),
            );
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(
                listener.onPasswordChanged({ user: { id: 'u1' } } as any),
            ).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onMemberInvited', () => {
        const event = {
            inviter: { id: 'inviter' },
            invitee: { email: 'new@example.com' },
            work: { id: 'w1', name: 'My Work' },
            role: 'editor',
        } as any as MemberInvitedEvent;

        it('logs a MEMBER_INVITED activity', async () => {
            await listener.onMemberInvited(event);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'inviter',
                    workId: 'w1',
                    actionType: ActivityActionType.MEMBER_INVITED,
                    action: 'member.invited',
                    status: ActivityStatus.COMPLETED,
                    summary: 'Invited new@example.com as editor to My Work',
                    details: { inviteeEmail: 'new@example.com', role: 'editor' },
                }),
            );
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(listener.onMemberInvited(event)).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onDeploymentDispatched', () => {
        const event = {
            payload: {
                work: { id: 'w1', name: 'My Work' },
                userId: 'u1',
                providerId: 'vercel',
                providerName: 'Vercel',
            },
        } as DeploymentDispatchedEvent;

        it('logs an IN_PROGRESS deployment activity', async () => {
            await listener.onDeploymentDispatched(event);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'u1',
                    workId: 'w1',
                    actionType: ActivityActionType.DEPLOYMENT,
                    action: 'deployment.dispatched',
                    status: ActivityStatus.IN_PROGRESS,
                    summary: 'Dispatched deployment workflow for My Work via Vercel',
                    details: { providerId: 'vercel', providerName: 'Vercel' },
                }),
            );
        });

        it('records the deployment the event names on the row', async () => {
            await listener.onDeploymentDispatched({
                payload: { ...event.payload, deploymentId: 'd-1' },
            } as DeploymentDispatchedEvent);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    details: { providerId: 'vercel', providerName: 'Vercel', deploymentId: 'd-1' },
                }),
            );
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(listener.onDeploymentDispatched(event)).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onDeploymentCompleted', () => {
        const baseEvent = {
            payload: {
                work: { id: 'w1', name: 'My Work' },
                userId: 'u1',
                providerId: 'vercel',
                providerName: 'Vercel',
                url: 'https://my-work.vercel.app',
            },
        } as DeploymentCompletedEvent;

        it('uses the URL in the summary when available', async () => {
            await listener.onDeploymentCompleted(baseEvent);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'deployment.succeeded',
                    status: ActivityStatus.COMPLETED,
                    summary: 'Deployed My Work to https://my-work.vercel.app',
                }),
            );
        });

        it('falls back to provider name when URL is missing', async () => {
            const eventNoUrl = {
                payload: { ...baseEvent.payload, url: undefined },
            } as DeploymentCompletedEvent;
            await listener.onDeploymentCompleted(eventNoUrl);
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({ summary: 'Deployed My Work via Vercel' }),
            );
        });

        it('closes the in-progress row of the dispatch instead of adding a row', async () => {
            activityLogService.findLatestByUserWorkActionStatus.mockResolvedValue({
                id: 'a-dispatch',
                details: { providerId: 'vercel', providerName: 'Vercel' },
            });

            await listener.onDeploymentCompleted(baseEvent);

            expect(activityLogService.findLatestByUserWorkActionStatus).toHaveBeenCalledWith({
                userId: 'u1',
                workId: 'w1',
                actionType: ActivityActionType.DEPLOYMENT,
                status: ActivityStatus.IN_PROGRESS,
            });
            expect(activityLogService.updateStatus).toHaveBeenCalledWith(
                'a-dispatch',
                ActivityStatus.COMPLETED,
                { providerId: 'vercel', providerName: 'Vercel', url: 'https://my-work.vercel.app' },
                {
                    action: 'deployment.succeeded',
                    summary: 'Deployed My Work to https://my-work.vercel.app',
                },
            );
            expect(activityLogService.log).not.toHaveBeenCalled();
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(listener.onDeploymentCompleted(baseEvent)).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    describe('onDeploymentFailed', () => {
        const buildEvent = (terminalState: 'FAILED' | 'CANCELED' = 'FAILED') =>
            ({
                payload: {
                    work: { id: 'w1', name: 'My Work' },
                    userId: 'u1',
                    providerId: 'vercel',
                    providerName: 'Vercel',
                    terminalState,
                    error: 'Build failed',
                },
            }) as DeploymentFailedEvent;

        it('uses cancelled action+status when terminalState is CANCELED', async () => {
            await listener.onDeploymentFailed(buildEvent('CANCELED'));
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'deployment.cancelled',
                    status: ActivityStatus.CANCELLED,
                    summary: 'Deployment canceled for My Work via Vercel',
                }),
            );
        });

        it('uses failed action+status when terminalState is FAILED', async () => {
            await listener.onDeploymentFailed(buildEvent('FAILED'));
            expect(activityLogService.log).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'deployment.failed',
                    status: ActivityStatus.FAILED,
                    summary: 'Deployment failed for My Work via Vercel',
                }),
            );
        });

        it('closes the open row and keeps what it recorded, such as the deployment a rollback returned to', async () => {
            activityLogService.findLatestByUserWorkActionStatus.mockResolvedValue({
                id: 'a-rollback',
                details: { rolledBackFromDeploymentId: 'd-7' },
            });

            await listener.onDeploymentFailed(buildEvent('FAILED'));

            expect(activityLogService.updateStatus).toHaveBeenCalledWith(
                'a-rollback',
                ActivityStatus.FAILED,
                {
                    rolledBackFromDeploymentId: 'd-7',
                    providerId: 'vercel',
                    providerName: 'Vercel',
                    terminalState: 'FAILED',
                    error: 'Build failed',
                },
                {
                    action: 'deployment.failed',
                    summary: 'Deployment failed for My Work via Vercel',
                },
            );
            expect(activityLogService.log).not.toHaveBeenCalled();
        });

        it('swallows service errors', async () => {
            activityLogService.log.mockRejectedValue(new Error('x'));
            await expect(listener.onDeploymentFailed(buildEvent())).resolves.toBeUndefined();
            expect(loggerErrorSpy).toHaveBeenCalled();
        });
    });

    /**
     * Dispatch, rollback and outcome played against an in-memory activity log,
     * so each case reads as the rows a person would see afterwards.
     */
    describe('deployment outcome against the rows of its deployment', () => {
        const OWNER = 'owner-1';
        const MEMBER = 'member-1';
        const work = { id: 'w1', name: 'My Work' };
        const provider = { providerId: 'vercel', providerName: 'Vercel' };

        interface Row {
            id: string;
            userId: string;
            workId: string;
            actionType: string;
            action: string;
            status: string;
            summary: string;
            details?: Record<string, unknown>;
        }
        let rows: Row[];

        beforeEach(() => {
            rows = [];
            activityLogService.log.mockImplementation(async (entry: Omit<Row, 'id'>) => {
                rows.push({ id: `row-${rows.length + 1}`, ...entry });
            });
            activityLogService.updateStatus.mockImplementation(
                async (
                    id: string,
                    status: string,
                    details: Record<string, unknown>,
                    updates: Partial<Row>,
                ) => {
                    const row = rows.find((candidate) => candidate.id === id);
                    if (row) {
                        Object.assign(row, { status, details, ...updates });
                    }
                },
            );
            activityLogService.findLatestByUserWorkActionStatus.mockImplementation(
                async (query: Pick<Row, 'userId' | 'workId' | 'actionType' | 'status'>) => {
                    const matching = rows.filter(
                        (row) =>
                            row.userId === query.userId &&
                            row.workId === query.workId &&
                            row.actionType === query.actionType &&
                            row.status === query.status,
                    );
                    return matching[matching.length - 1] ?? null;
                },
            );
            activityLogService.findByWorkDeployment.mockImplementation(
                async (
                    query: Pick<Row, 'workId' | 'actionType' | 'status'> & { deploymentId: string },
                ) =>
                    rows.filter(
                        (row) =>
                            row.workId === query.workId &&
                            row.actionType === query.actionType &&
                            row.status === query.status &&
                            row.details?.deploymentId === query.deploymentId,
                    ),
            );
        });

        const dispatch = (userId: string, deploymentId?: string) =>
            listener.onDeploymentDispatched({
                payload: { work, userId, ...provider, deploymentId },
            } as DeploymentDispatchedEvent);

        // What the rollback route writes beside the dispatch (deploy.controller.ts).
        const logRollback = (userId: string, deploymentId: string) =>
            activityLogService.log({
                userId,
                workId: work.id,
                actionType: ActivityActionType.DEPLOYMENT,
                action: 'deployment.rollback',
                status: ActivityStatus.IN_PROGRESS,
                summary: 'Rolled back My Work to deployment d-old',
                details: { rolledBackFromDeploymentId: 'd-old', deploymentId },
            });

        const succeed = (deploymentId?: string) =>
            listener.onDeploymentCompleted({
                payload: {
                    work,
                    userId: OWNER,
                    ...provider,
                    url: 'https://my-work.app',
                    deploymentId,
                },
            } as DeploymentCompletedEvent);

        const fail = (terminalState: 'ERROR' | 'CANCELED', deploymentId?: string) =>
            listener.onDeploymentFailed({
                payload: { work, userId: OWNER, ...provider, terminalState, deploymentId },
            } as DeploymentFailedEvent);

        const statuses = () => rows.map((row) => [row.id, row.userId, row.status]);

        it("an owner's rollback: the outcome closes the dispatch row and the rollback row", async () => {
            await dispatch(OWNER, 'd-new');
            await logRollback(OWNER, 'd-new');

            await succeed('d-new');

            expect(statuses()).toEqual([
                ['row-1', OWNER, ActivityStatus.COMPLETED],
                ['row-2', OWNER, ActivityStatus.COMPLETED],
            ]);
        });

        it("a member's rollback on a shared Work: the outcome named for the owner closes the member's row too", async () => {
            await dispatch(OWNER, 'd-new');
            await logRollback(MEMBER, 'd-new');

            await fail('ERROR', 'd-new');

            expect(statuses()).toEqual([
                ['row-1', OWNER, ActivityStatus.FAILED],
                ['row-2', MEMBER, ActivityStatus.FAILED],
            ]);
            expect(rows[1].details).toMatchObject({
                rolledBackFromDeploymentId: 'd-old',
                deploymentId: 'd-new',
                terminalState: 'ERROR',
            });
        });

        it('a normal deploy: its outcome closes its dispatch row as before', async () => {
            await dispatch(OWNER, 'd-1');

            await succeed('d-1');

            expect(rows).toEqual([
                {
                    id: 'row-1',
                    userId: OWNER,
                    workId: work.id,
                    actionType: ActivityActionType.DEPLOYMENT,
                    action: 'deployment.succeeded',
                    status: ActivityStatus.COMPLETED,
                    summary: 'Deployed My Work to https://my-work.app',
                    details: { ...provider, url: 'https://my-work.app', deploymentId: 'd-1' },
                },
            ]);
        });

        it("deployment A's outcome never closes deployment B's row on the same Work", async () => {
            await dispatch(OWNER, 'd-A');
            await dispatch(OWNER, 'd-B');

            // Starting B's verification cancels A's, which reports A as canceled.
            await fail('CANCELED', 'd-A');

            expect(statuses()).toEqual([
                ['row-1', OWNER, ActivityStatus.CANCELLED],
                ['row-2', OWNER, ActivityStatus.IN_PROGRESS],
            ]);

            await succeed('d-B');

            expect(statuses()).toEqual([
                ['row-1', OWNER, ActivityStatus.CANCELLED],
                ['row-2', OWNER, ActivityStatus.COMPLETED],
            ]);
        });

        it("an outcome whose deployment has no row leaves another deployment's row open", async () => {
            await dispatch(OWNER, 'd-B');

            await succeed('d-A');

            expect(statuses()).toEqual([
                ['row-1', OWNER, ActivityStatus.IN_PROGRESS],
                ['row-2', OWNER, ActivityStatus.COMPLETED],
            ]);
        });

        it('a row with no deployment id still closes the old way', async () => {
            await dispatch(OWNER);
            await dispatch(OWNER);

            await succeed('d-new');
            await succeed();

            expect(statuses()).toEqual([
                ['row-1', OWNER, ActivityStatus.COMPLETED],
                ['row-2', OWNER, ActivityStatus.COMPLETED],
            ]);
        });

        it('an outcome that names no deployment closes the latest open row as before', async () => {
            await dispatch(OWNER, 'd-1');

            await succeed();

            expect(statuses()).toEqual([['row-1', OWNER, ActivityStatus.COMPLETED]]);
        });
    });
});
