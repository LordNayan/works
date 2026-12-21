import { Logger } from '@nestjs/common';
import { DeploymentCompletedEvent, DeploymentFailedEvent } from '@ever-works/agent/events';
import { OnboardingTerminalListener } from './onboarding-terminal.listener';
import { OnboardingTerminalService } from './onboarding-terminal.service';

jest.mock('@ever-works/agent/database', () => ({}));
jest.mock('@ever-works/agent/entities', () => ({
    OnboardingRequest: class OnboardingRequest {},
    WebhookSubscription: class WebhookSubscription {},
}));

type FailedState = 'ERROR' | 'TIMEOUT' | 'CANCELED' | 'UNKNOWN';

const deployment = {
    work: { id: 'w-1' } as any,
    userId: 'user-1',
    providerId: 'vercel',
    providerName: 'Vercel',
};

const completed = (url?: string) => new DeploymentCompletedEvent({ ...deployment, url });

const failed = (terminalState: FailedState) =>
    new DeploymentFailedEvent({ ...deployment, terminalState, error: 'build log line' });

describe('OnboardingTerminalListener', () => {
    let warnSpy: jest.SpyInstance;

    beforeEach(() => {
        warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => {
        warnSpy.mockRestore();
    });

    const queuedRow = { id: 'ob-1', status: 'queued', subdomain: 'my-dir', workId: 'w-1' };

    const create = (row: Record<string, unknown> | null = queuedRow, transitioned = true) => {
        const onboardingRequests = {
            findByWorkId: jest.fn().mockResolvedValue(row),
            tryTransition: jest.fn().mockResolvedValue(transitioned),
        };
        const terminal = { notify: jest.fn().mockResolvedValue({ markerWritten: true }) };
        const listener = new OnboardingTerminalListener(onboardingRequests as any, terminal as any);
        return { listener, onboardingRequests, terminal };
    };

    it('ends a queued onboarding as deployed and notifies it when its Work is deployed', async () => {
        const { listener, onboardingRequests, terminal } = create();

        await listener.onDeploymentCompleted(completed('https://my-dir.ever.works'));

        expect(onboardingRequests.findByWorkId).toHaveBeenCalledWith('w-1');
        expect(onboardingRequests.tryTransition).toHaveBeenCalledWith(
            'ob-1',
            'queued',
            'deployed',
            {},
        );
        expect(terminal.notify).toHaveBeenCalledWith(
            {
                onboardingId: 'ob-1',
                workId: 'w-1',
                subdomain: 'my-dir.ever.works',
                status: 'deployed',
                deploymentUrl: 'https://my-dir.ever.works',
            },
            { includeSubscriptions: false },
        );
    });

    it('ends it as failed when the deployment errors, without the provider error text', async () => {
        const { listener, onboardingRequests, terminal } = create();

        await listener.onDeploymentFailed(failed('ERROR'));

        expect(onboardingRequests.tryTransition).toHaveBeenCalledWith('ob-1', 'queued', 'failed', {
            failureCode: 'deploy_failed',
            failureDetail: {
                code: 'deploy_failed',
                message: 'The deployment ended with ERROR.',
            },
        });
        const [notification] = terminal.notify.mock.calls[0];
        expect(notification).toMatchObject({
            status: 'failed',
            failureCode: 'deploy_failed',
            failureMessage: 'The deployment ended with ERROR.',
        });
        expect(JSON.stringify(notification)).not.toContain('build log line');
    });

    it('ends it as failed when the deployment times out', async () => {
        const { listener, onboardingRequests } = create();

        await listener.onDeploymentFailed(failed('TIMEOUT'));

        expect(onboardingRequests.tryTransition).toHaveBeenCalledWith(
            'ob-1',
            'queued',
            'failed',
            expect.objectContaining({ failureCode: 'deploy_failed' }),
        );
    });

    it.each(['CANCELED', 'UNKNOWN'] as const)(
        'waits for the next deployment when one ends %s',
        async (terminalState) => {
            const { listener, onboardingRequests, terminal } = create();

            await listener.onDeploymentFailed(failed(terminalState));

            expect(onboardingRequests.findByWorkId).not.toHaveBeenCalled();
            expect(terminal.notify).not.toHaveBeenCalled();
        },
    );

    it('leaves a Work no registration created alone', async () => {
        const { listener, onboardingRequests, terminal } = create(null);

        await listener.onDeploymentCompleted(completed());

        expect(onboardingRequests.tryTransition).not.toHaveBeenCalled();
        expect(terminal.notify).not.toHaveBeenCalled();
    });

    it('notifies an onboarding only once: one that already ended is left alone', async () => {
        const { listener, onboardingRequests, terminal } = create({
            ...queuedRow,
            status: 'deployed',
        });

        await listener.onDeploymentCompleted(completed());

        expect(onboardingRequests.tryTransition).not.toHaveBeenCalled();
        expect(terminal.notify).not.toHaveBeenCalled();
    });

    it('does not notify when another process ended the onboarding first', async () => {
        const { listener, terminal } = create(queuedRow, false);

        await listener.onDeploymentCompleted(completed());

        expect(terminal.notify).not.toHaveBeenCalled();
    });

    it('never fails the deployment when the onboarding cannot be ended', async () => {
        const { listener, onboardingRequests } = create();
        onboardingRequests.findByWorkId.mockRejectedValueOnce(new Error('db down'));

        await expect(listener.onDeploymentCompleted(completed())).resolves.toBeUndefined();
    });

    it('never fails the deployment when the fan-out throws', async () => {
        const { listener, terminal } = create();
        terminal.notify.mockRejectedValueOnce(new Error('fan-out failed'));

        await expect(listener.onDeploymentCompleted(completed())).resolves.toBeUndefined();
    });

    it('sends the webhook only to the URL given at registration', async () => {
        const row = {
            ...queuedRow,
            webhookUrl: 'https://agent.example.com/hooks',
            accountId: 'acc-1',
            repoUrlCanonical: 'https://github.com/octocat/awesome-mcp',
        };
        const onboardingRequests = {
            findByWorkId: jest.fn().mockResolvedValue(row),
            findById: jest.fn().mockResolvedValue(row),
            tryTransition: jest.fn().mockResolvedValue(true),
        };
        const webhookSubs = { listActiveForWork: jest.fn().mockResolvedValue([]) };
        const delivery = {
            deliver: jest.fn().mockResolvedValue({ ok: true, status: 200, deliveryId: 'd-1' }),
        };
        const terminal = new OnboardingTerminalService(
            onboardingRequests as any,
            webhookSubs as any,
            delivery as any,
        );
        const listener = new OnboardingTerminalListener(onboardingRequests as any, terminal);

        await listener.onDeploymentCompleted(completed('https://my-dir.ever.works'));

        expect(delivery.deliver).toHaveBeenCalledTimes(1);
        expect(delivery.deliver.mock.calls[0][0]).toMatchObject({
            url: 'https://agent.example.com/hooks',
            event: 'onboarding.terminal',
        });
        expect(webhookSubs.listActiveForWork).not.toHaveBeenCalled();
    });
});
