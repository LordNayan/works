import type { ExecutionContext } from '@nestjs/common';
import type { UserRepository } from '@ever-works/agent/database';
import type { User } from '@ever-works/agent/entities';
import { AccountRequiredException, AccountRequiredGuard } from '../account-required.guard';

type Caller = { userId: string; isAnonymous?: boolean };
type Request = { method: string; path: string; body?: unknown; user?: Caller };

const ROWS: Record<string, Partial<User>> = {
    temporary: { isAnonymous: true, registrationProvider: 'anonymous' },
    demo: { isAnonymous: true, registrationProvider: 'demo' },
    saved: { isAnonymous: false, registrationProvider: 'anonymous' },
};

const PUBLISH = { method: 'POST', path: '/api/deploy/works/w-1' };

function setUp() {
    const findById = jest.fn(async (id: string) => (ROWS[id] as User) ?? null);
    const guard = new AccountRequiredGuard({ findById } as unknown as UserRepository);
    const run = (request: Request) =>
        guard.canActivate({
            getType: () => 'http',
            switchToHttp: () => ({ getRequest: () => request }),
        } as unknown as ExecutionContext);
    const actionFor = async (request: Omit<Request, 'user'>): Promise<string | null> => {
        try {
            await run({ ...request, user: { userId: 'temporary', isAnonymous: true } });
            return null;
        } catch (error) {
            if (error instanceof AccountRequiredException) return error.action;
            throw error;
        }
    };
    return { findById, run, actionFor };
}

describe('AccountRequiredGuard', () => {
    it('answers 403 with the code and the action', async () => {
        const { run } = setUp();

        const refusal = await run({
            ...PUBLISH,
            user: { userId: 'temporary', isAnonymous: true },
        }).catch((error: unknown) => error);

        expect(refusal).toBeInstanceOf(AccountRequiredException);
        const { status, response } = refusal as unknown as { status: number; response: object };
        expect(status).toBe(403);
        expect(response).toMatchObject({
            statusCode: 403,
            code: 'ACCOUNT_REQUIRED',
            action: 'publish',
        });
    });

    it('refuses an API key of a temporary account, which does not say it is temporary', async () => {
        const { run } = setUp();

        await expect(run({ ...PUBLISH, user: { userId: 'temporary' } })).rejects.toBeInstanceOf(
            AccountRequiredException,
        );
    });

    it('lets a saved account through without reading its row', async () => {
        const { run, findById } = setUp();

        await expect(
            run({ ...PUBLISH, user: { userId: 'saved', isAnonymous: false } }),
        ).resolves.toBe(true);
        expect(findById).not.toHaveBeenCalled();
    });

    it('lets an account through that was saved after its session began', async () => {
        const { run } = setUp();

        await expect(
            run({ ...PUBLISH, user: { userId: 'saved', isAnonymous: true } }),
        ).resolves.toBe(true);
    });

    it('leaves a demo sandbox to the demo guard: it cannot save its account', async () => {
        const { run } = setUp();

        await expect(
            run({ ...PUBLISH, user: { userId: 'demo', isAnonymous: true } }),
        ).resolves.toBe(true);
    });

    it('reads no row for a route outside the table, or with nobody signed in', async () => {
        const { run, findById } = setUp();

        await expect(
            run({
                method: 'POST',
                path: '/api/works',
                user: { userId: 'temporary', isAnonymous: true },
            }),
        ).resolves.toBe(true);
        await expect(run(PUBLISH)).resolves.toBe(true);
        expect(findById).not.toHaveBeenCalled();
    });

    it.each([
        ['publish', 'POST', '/api/deploy/works/w-1/rollback', undefined],
        ['publish', 'POST', '/api/deploy/batch', undefined],
        ['publish', 'POST', '/API/Works/w-1/deploy/', undefined],
        ['share', 'POST', '/api/works/w-1/invitations', undefined],
        ['share', 'POST', '/api/works/w-1/members', undefined],
        ['share', 'POST', '/api/organizations/o-1/invitations', undefined],
        ['share', 'PATCH', '/api/organizations/o-1/shared-view', { status: 'active' }],
        ['share', 'PATCH', '/api/organizations/o-1/shared-view', { sections: { board: true } }],
        ['payment', 'POST', '/api/credits/checkout', { packId: 'p' }],
        ['payment', 'PUT', '/api/billing/payg', { enabled: true }],
        ['payment', 'PUT', '/api/billing/payg', { monthlyCapCredits: 100 }],
        ['payment', 'POST', '/api/subscriptions/plan', { planCode: 'standard' }],
        ['domain', 'POST', '/api/deploy/works/w-1/domains', { domain: 'shop.example.com' }],
        ['apiKey', 'POST', '/api/auth/api-keys', { name: 'k' }],
        ['apiKey', 'POST', '/api/auth/api-keys/k-1/rotate', undefined],
        ['schedule', 'PUT', '/api/works/w-1/schedule', { enable: true }],
        ['schedule', 'PUT', '/api/works/w-1/schedule', { cadence: 'daily' }],
        ['schedule', 'POST', '/api/tasks', { title: 'T', scheduledAt: '2030-01-01T09:00:00Z' }],
        ['schedule', 'POST', '/api/tasks/t-1/recurring', { recurrenceCron: '0 9 * * *' }],
        ['schedule', 'POST', '/api/me/missions', { type: 'scheduled', schedule: '0 9 * * *' }],
        ['schedule', 'PATCH', '/api/agents/a-1', { heartbeatCadence: '0 * * * *' }],
        ['schedule', 'PUT', '/api/me/work-agent/preferences', { dailySuggestionsEnabled: true }],
    ])('needs an account to %s: %s %s %j', async (action, method, path, body) => {
        const { actionFor } = setUp();

        expect(await actionFor({ method, path, body })).toBe(action);
    });

    it.each([
        // Making things is what a temporary account is for.
        ['POST', '/api/works', { name: 'Tools' }],
        ['POST', '/api/works/quick-create', { prompt: 'AI tools' }],
        ['POST', '/api/works/w-1/generate', undefined],
        ['POST', '/api/tasks', { title: 'T' }],
        ['POST', '/api/me/missions', { type: 'one-shot', schedule: null }],
        ['POST', '/api/agents', { name: 'A', heartbeatCadence: 'manual' }],
        ['PATCH', '/api/agents/a-1', { heartbeatCadence: null }],
        // Saving the account, and turning things off, must never be refused.
        ['POST', '/api/auth/claim', undefined],
        ['DELETE', '/api/works/w-1/schedule', undefined],
        ['PUT', '/api/works/w-1/schedule', { enable: false }],
        ['PATCH', '/api/tasks/t-1', { scheduledAt: null }],
        ['PATCH', '/api/organizations/o-1/shared-view', { status: 'paused' }],
        ['PATCH', '/api/organizations/o-1/shared-view', { sections: { board: false } }],
        ['DELETE', '/api/auth/api-keys/k-1', undefined],
        ['PUT', '/api/billing/auto-recharge', { enabled: false }],
        ['POST', '/api/billing/subscription/cancel', undefined],
        ['POST', '/api/billing/portal', undefined],
        ['POST', '/api/subscriptions/plan', { planCode: 'free' }],
        ['PUT', '/api/me/work-agent/preferences', { dailySuggestionsEnabled: false }],
    ])('stays open: %s %s %j', async (method, path, body) => {
        const { actionFor } = setUp();

        expect(await actionFor({ method, path, body })).toBeNull();
    });
});
