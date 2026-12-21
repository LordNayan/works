import { Logger } from '@nestjs/common';
import { OnboardingTerminalService } from './onboarding-terminal.service';

jest.mock('@ever-works/agent/database', () => ({}));
jest.mock('@ever-works/agent/entities', () => ({
    OnboardingRequest: class OnboardingRequest {},
    WebhookSubscription: class WebhookSubscription {},
}));

describe('OnboardingTerminalService', () => {
    let warnSpy: jest.SpyInstance;

    beforeEach(() => {
        warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => {
        warnSpy.mockRestore();
    });

    const baseInput = {
        onboardingId: 'ob-1',
        workId: 'w-1',
        status: 'deployed' as const,
        subdomain: 'mydir.ever.works',
        deploymentUrl: 'https://mydir.ever.works',
    };

    const create = (
        overrides: {
            onboardingRow?: Partial<{
                id: string;
                webhookUrl: string | null;
                accountId: string | null;
                repoUrlCanonical: string;
            }>;
            deliveryResult?: { ok: boolean; status?: number };
            subscriptions?: Array<{ id: string; url: string; secretEncrypted: string }>;
            stateMarker?: { write: jest.Mock };
            gitFacade?: { getAccessToken: jest.Mock };
        } = {},
    ) => {
        const onboardingRepo = {
            findById: jest
                .fn()
                .mockResolvedValue(
                    overrides.onboardingRow === undefined
                        ? { id: 'ob-1', webhookUrl: 'https://hooks.example.com/p', accountId: null }
                        : overrides.onboardingRow,
                ),
        };
        const webhookSubs = {
            listActiveForWork: jest.fn().mockResolvedValue(overrides.subscriptions ?? []),
            markSuccess: jest.fn().mockResolvedValue(undefined),
            incrementFailure: jest.fn().mockResolvedValue(1),
            markFailed: jest.fn().mockResolvedValue(undefined),
        };
        const delivery = {
            deliver: jest
                .fn()
                .mockResolvedValue(
                    overrides.deliveryResult ?? { ok: true, status: 202, deliveryId: 'd-1' },
                ),
        };
        const svc = new OnboardingTerminalService(
            onboardingRepo as any,
            webhookSubs as any,
            delivery as any,
            (overrides.stateMarker ?? null) as any,
            (overrides.gitFacade ?? null) as any,
        );
        return { svc, onboardingRepo, webhookSubs, delivery };
    };

    it('returns markerWritten=false and no webhook when no row exists', async () => {
        const { svc, onboardingRepo, delivery } = create({ onboardingRow: null as any });
        const result = await svc.notify(baseInput);
        expect(onboardingRepo.findById).toHaveBeenCalledWith('ob-1');
        expect(delivery.deliver).not.toHaveBeenCalled();
        expect(result.markerWritten).toBe(false);
    });

    it('delivers a webhook for the per-request hook URL', async () => {
        const { svc, delivery } = create();
        const result = await svc.notify(baseInput);
        expect(delivery.deliver).toHaveBeenCalledTimes(1);
        const arg = delivery.deliver.mock.calls[0][0];
        expect(arg.url).toBe('https://hooks.example.com/p');
        expect(arg.event).toBe('onboarding.terminal');
        expect(arg.payload.status).toBe('deployed');
        expect(arg.payload.workId).toBe('w-1');
        expect(result.webhook?.ok).toBe(true);
    });

    it('marks subscriptions success when delivery is 2xx', async () => {
        const { svc, webhookSubs, delivery } = create({
            onboardingRow: {
                id: 'ob-1',
                webhookUrl: null,
                accountId: 'acc-1',
            },
            subscriptions: [
                { id: 'sub-1', url: 'https://hooks.example.com/x', secretEncrypted: 's1' },
                { id: 'sub-2', url: 'https://hooks.example.com/y', secretEncrypted: 's2' },
            ],
            deliveryResult: { ok: true, status: 200 },
        });

        await svc.notify(baseInput, { includeSubscriptions: true });
        expect(delivery.deliver).toHaveBeenCalledTimes(2);
        expect(webhookSubs.markSuccess).toHaveBeenCalledTimes(2);
        expect(webhookSubs.markSuccess.mock.calls.map((c) => c[0])).toEqual(['sub-1', 'sub-2']);
    });

    it('sends nothing to the subscriptions when the option is left out', async () => {
        const { svc, webhookSubs, delivery } = create({
            onboardingRow: {
                id: 'ob-1',
                webhookUrl: 'https://hooks.example.com/p',
                accountId: 'acc-1',
            },
            subscriptions: [
                { id: 'sub-1', url: 'https://hooks.example.com/x', secretEncrypted: 's1' },
            ],
        });

        await svc.notify(baseInput);

        expect(webhookSubs.listActiveForWork).not.toHaveBeenCalled();
        expect(delivery.deliver).toHaveBeenCalledTimes(1);
        expect(delivery.deliver.mock.calls[0][0].url).toBe('https://hooks.example.com/p');
    });

    it('skips the subscriptions when asked to, and still delivers the per-request hook', async () => {
        const { svc, webhookSubs, delivery } = create({
            onboardingRow: {
                id: 'ob-1',
                webhookUrl: 'https://hooks.example.com/p',
                accountId: 'acc-1',
            },
            subscriptions: [
                { id: 'sub-1', url: 'https://hooks.example.com/x', secretEncrypted: 's1' },
            ],
        });

        await svc.notify(baseInput, { includeSubscriptions: false });

        expect(webhookSubs.listActiveForWork).not.toHaveBeenCalled();
        expect(delivery.deliver).toHaveBeenCalledTimes(1);
        expect(delivery.deliver.mock.calls[0][0].url).toBe('https://hooks.example.com/p');
    });

    it('increments failure counter and marks failed at 6 consecutive failures', async () => {
        const { svc, webhookSubs } = create({
            onboardingRow: { id: 'ob-1', webhookUrl: null, accountId: 'acc-1' },
            subscriptions: [{ id: 'sub-1', url: 'https://h.ex/x', secretEncrypted: 's' }],
            deliveryResult: { ok: false, status: 502 },
        });
        webhookSubs.incrementFailure.mockResolvedValueOnce(6);

        await svc.notify(baseInput, { includeSubscriptions: true });
        expect(webhookSubs.incrementFailure).toHaveBeenCalledWith('sub-1');
        expect(webhookSubs.markFailed).toHaveBeenCalledWith('sub-1');
    });

    describe('state marker', () => {
        const registeredRow = {
            id: 'ob-1',
            webhookUrl: null,
            accountId: 'acc-1',
            repoUrlCanonical: 'https://github.com/octocat/awesome-mcp',
        };

        it('writes the marker to the registered repository with the registering account credential', async () => {
            const stateMarker = { write: jest.fn().mockResolvedValue(undefined) };
            const gitFacade = { getAccessToken: jest.fn().mockResolvedValue('gh-token') };
            const { svc } = create({ onboardingRow: registeredRow, stateMarker, gitFacade });

            const result = await svc.notify(baseInput);

            expect(gitFacade.getAccessToken).toHaveBeenCalledWith({
                providerId: 'github',
                userId: 'acc-1',
            });
            expect(stateMarker.write).toHaveBeenCalledWith({
                repoUrl: 'https://github.com/octocat/awesome-mcp',
                token: 'gh-token',
                state: expect.objectContaining({
                    status: 'deployed',
                    workId: 'w-1',
                    subdomain: 'mydir.ever.works',
                    deploymentUrl: 'https://mydir.ever.works',
                }),
            });
            expect(result.markerWritten).toBe(true);
        });

        it('skips the marker when the registering account has no GitHub credential', async () => {
            const stateMarker = { write: jest.fn().mockResolvedValue(undefined) };
            const gitFacade = { getAccessToken: jest.fn().mockResolvedValue(null) };
            const { svc } = create({ onboardingRow: registeredRow, stateMarker, gitFacade });

            const result = await svc.notify(baseInput);

            expect(stateMarker.write).not.toHaveBeenCalled();
            expect(result.markerWritten).toBe(false);
        });

        it('skips the marker when no account registered the Work', async () => {
            const stateMarker = { write: jest.fn().mockResolvedValue(undefined) };
            const gitFacade = { getAccessToken: jest.fn().mockResolvedValue('gh-token') };
            const { svc } = create({
                onboardingRow: { ...registeredRow, accountId: null },
                stateMarker,
                gitFacade,
            });

            const result = await svc.notify(baseInput);

            expect(gitFacade.getAccessToken).not.toHaveBeenCalled();
            expect(stateMarker.write).not.toHaveBeenCalled();
            expect(result.markerWritten).toBe(false);
        });

        it('reports the marker unwritten, without throwing, when the credential lookup fails', async () => {
            const stateMarker = { write: jest.fn().mockResolvedValue(undefined) };
            const gitFacade = {
                getAccessToken: jest.fn().mockRejectedValue(new Error('credential store down')),
            };
            const { svc } = create({ onboardingRow: registeredRow, stateMarker, gitFacade });

            const result = await svc.notify(baseInput);

            expect(stateMarker.write).not.toHaveBeenCalled();
            expect(result.markerWritten).toBe(false);
        });

        it('reports the marker unwritten, without throwing, when the write fails', async () => {
            const stateMarker = { write: jest.fn().mockRejectedValue(new Error('push rejected')) };
            const gitFacade = { getAccessToken: jest.fn().mockResolvedValue('gh-token') };
            const { svc } = create({
                onboardingRow: { ...registeredRow, webhookUrl: 'https://hooks.example.com/p' },
                stateMarker,
                gitFacade,
            });

            const result = await svc.notify(baseInput);

            expect(result.markerWritten).toBe(false);
            expect(result.webhook?.ok).toBe(true);
        });
    });

    it('still writes the marker when the webhook cannot be signed', async () => {
        const savedEnv = process.env.NODE_ENV;
        const savedSecret = process.env.WEBHOOK_FALLBACK_SECRET;
        process.env.NODE_ENV = 'production';
        delete process.env.WEBHOOK_FALLBACK_SECRET;
        try {
            const stateMarker = { write: jest.fn().mockResolvedValue(undefined) };
            const gitFacade = { getAccessToken: jest.fn().mockResolvedValue('gh-token') };
            const { svc, delivery } = create({
                onboardingRow: {
                    id: 'ob-1',
                    webhookUrl: 'https://hooks.example.com/p',
                    accountId: 'acc-1',
                    repoUrlCanonical: 'https://github.com/octocat/awesome-mcp',
                },
                stateMarker,
                gitFacade,
            });

            const result = await svc.notify(baseInput);

            expect(delivery.deliver).not.toHaveBeenCalled();
            expect(result.webhook).toBeUndefined();
            expect(result.markerWritten).toBe(true);
        } finally {
            restoreEnv('NODE_ENV', savedEnv);
            restoreEnv('WEBHOOK_FALLBACK_SECRET', savedSecret);
        }
    });

    it('passes failure metadata into the payload', async () => {
        const { svc, delivery } = create();
        await svc.notify({
            ...baseInput,
            status: 'failed',
            failureCode: 'manifest_invalid',
            failureMessage: 'spec.domain invalid',
        });
        const arg = delivery.deliver.mock.calls[0][0];
        expect(arg.payload.status).toBe('failed');
        expect(arg.payload.failureCode).toBe('manifest_invalid');
        expect(arg.payload.failureMessage).toBe('spec.domain invalid');
    });
});

function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) {
        delete process.env[name];
        return;
    }
    process.env[name] = value;
}
