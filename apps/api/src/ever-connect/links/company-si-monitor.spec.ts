import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { CreateCompanySiWatches1798360006000 } from '../../migrations/1798360006000-CreateCompanySiWatches';
import { CompanySiController } from './company-si.controller';
import { CompanySiMonitor } from './company-si-monitor';

jest.mock('@ever-works/agent/services', () => ({ WorkSiService: class {} }));
jest.mock('../ever-connect.service', () => ({ EverConnectService: class {} }));
jest.mock('../../organizations/organization-membership.service', () => ({
    OrganizationMembershipService: class {},
}));

const actual = process.env.COMPANY_SI_TEST_WATCH === 'true' ? it : it.skip;
const identity = {
    tenantId: 'tenant',
    organizationId: 'local-a',
    everOrgId: 'org-a',
    link: 'link-a',
};
const user = { userId: 'admin' } as never;

async function fixture() {
    const db = await new DataSource({ type: 'better-sqlite3', database: ':memory:' }).initialize();
    const runner = db.createQueryRunner();
    await new CreateCompanySiWatches1798360006000().up(runner);
    await runner.release();
    jest.spyOn(db, 'getRepository').mockReturnValue({
        findOneBy: async () => ({ id: 'member' }),
        find: async () => [{ platformLinkId: identity.link, everOrgId: identity.everOrgId }],
    } as never);
    const membership = {
        ensureRoleAdmin: jest.fn().mockResolvedValue({ tenantId: identity.tenantId }),
    };
    const connect = { status: async () => ({ status: 'active' }) } as never;
    const works = {
        catalogItem: jest.fn().mockResolvedValue({ release: 'one', text: 'Approved listing' }),
    };
    const monitor = () => new CompanySiMonitor(db, membership as never, connect, works as never);
    const controller = (worker?: CompanySiMonitor) =>
        new CompanySiController(
            db,
            membership as never,
            connect,
            works as never,
            { getScope: () => identity } as never,
            worker,
        );
    return { db, membership, works, monitor, controller };
}

const original = process.env;
afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
});
function configure(service: string, receiptKey: string, token: string) {
    const feed = {
        workId: 'demo',
        itemSlug: 'watch',
        roles: ['editor'],
        tokenEnv: 'EVER_COMPANY_SI_FEED_A',
        receiptKey,
    };
    process.env = {
        ...original,
        EVER_COMPANY_SI_ENABLED: 'true',
        EVER_COMPANY_SI_CATALOG_WITHDRAWALS_ENABLED: 'true',
        EVER_COMPANY_SI_FEED_RECEIPTS_ENABLED: 'true',
        EVER_COMPANY_SI_FEED_A: token,
        EVER_COMPANY_SI_BINDINGS: JSON.stringify([
            { ...identity, platform: service, service, feed },
        ]),
    };
}
async function approval(controller: CompanySiController) {
    const { action, revision, proof } = await controller.preview(
        identity.organizationId,
        'share',
        user,
    );
    return { action, revision, proof };
}

it('requires a monitor when enabled and preserves the disabled path without touching its table', async () => {
    configure('https://si.example.test', Buffer.alloc(32, 2).toString('base64url'), 'a'.repeat(48));
    const { db, controller } = await fixture();
    const send = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try {
        const c = controller();
        const body = await approval(c);
        await expect(c.deliver(identity.organizationId, user, body)).rejects.toThrow();
        expect(send).not.toHaveBeenCalled();
        process.env.EVER_COMPANY_SI_CATALOG_WITHDRAWALS_ENABLED = 'false';
        await expect(c.deliver(identity.organizationId, user, body)).rejects.toThrow();
        expect(send).toHaveBeenCalledTimes(1);
        expect(await db.query('SELECT id FROM company_si_catalog_watches')).toHaveLength(0);
    } finally {
        await db.destroy();
    }
});

actual(
    'withdraws a transferred Work through the original signed SI route after a restart',
    async () => {
        const {
            COMPANY_SI_TEST_SERVICE: service,
            COMPANY_SI_TEST_RECEIPT_KEY: pin,
            COMPANY_SI_TEST_FEED: key,
        } = process.env;
        if (!service || !/^http:\/\/127\.0\.0\.1:\d+$/.test(service) || !pin || !key)
            throw new Error('Loopback only');
        configure(service, pin, key);
        const { db, controller, monitor, membership, works } = await fixture();
        const due = () =>
            db.query("UPDATE company_si_catalog_watches SET due = '0000000000000000'");
        const events: Array<{ revision: number; text: string | null }> = [];
        const post = globalThis.fetch;
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
            if (String(url) !== service + '/v1/ingest/confirmations')
                throw new Error('Wrong destination');
            const response = await post(url, opts);
            if (response.ok) events.push(JSON.parse(String(opts?.body)).delivery);
            return response;
        });
        try {
            const c = controller(monitor());
            const body = await approval(c);
            const result = await c.deliver(identity.organizationId, user, body);
            expect(result.receipt?.disclosureId).toBeTruthy();
            await due();
            membership.ensureRoleAdmin.mockClear();
            await monitor().sweep();
            expect(membership.ensureRoleAdmin).toHaveBeenCalledWith(
                identity.organizationId,
                'admin',
            );
            expect(events).toHaveLength(1);
            works.catalogItem.mockRejectedValue(new Error('Work transferred'));
            await due();
            await Promise.all([monitor().sweep(), monitor().sweep()]);
            expect(works.catalogItem).toHaveBeenLastCalledWith(
                'demo',
                'watch',
                'local-a',
                'tenant',
                'admin',
            );
            expect(events.map((e) => [e.revision, e.text])).toEqual([
                [body.revision, 'Approved listing'],
                [body.revision + 1, null],
            ]);
            expect(await db.query('SELECT status FROM company_si_catalog_watches')).toEqual([
                { status: 'withdrawn' },
            ]);
            works.catalogItem.mockResolvedValue({ release: 'one', text: 'Approved listing' });
            await expect(c.deliver(identity.organizationId, user, body)).rejects.toThrow();
            expect(events).toHaveLength(2);
        } finally {
            await db.destroy();
        }
    },
    30000,
);
