import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { CreateCompanySiWatches1798360006000 } from '../../migrations/1798360006000-CreateCompanySiWatches';
import { CompanyCatalog, type CatalogLease } from './company-si-feed';
import type { CatalogDelivery } from './company-si-feed-receipt';
import { CHECK_MS, CompanySiWatch } from './company-si-watch';

const identity = {
    organizationId: 'local',
    tenantId: 'tenant',
    everOrgId: 'a',
    link: 'tie',
    memberId: 'member',
};
const grant = {
    workId: 'demo',
    itemSlug: 'clock',
    roles: ['editor'],
    tokenEnv: 'EVER_COMPANY_SI_FEED_A',
    receiptKey: 'fixture-pin',
};
const entry = { release: 'r1', text: 'Approved listing for a customer' };
const destination = 'https://si.example.test';
const key = 'z'.repeat(48);
const ok = async () => {};
const migration = new CreateCompanySiWatches1798360006000();
let db: DataSource;

beforeEach(async () => {
    db = await new DataSource({ type: 'better-sqlite3', database: ':memory:' }).initialize();
    const runner = db.createQueryRunner();
    await migration.up(runner);
    await migration.up(runner);
    await runner.release();
});
afterEach(async () => {
    await db.destroy();
});
const rows = () => db.query('SELECT * FROM company_si_catalog_watches');

async function setup() {
    const load = jest.fn().mockResolvedValue(entry);
    const send = jest.fn(async (token: string, delivery: CatalogDelivery) => {
        expect(token).toBe(key);
        expect(delivery.source).toBe('works');
        return { signature: 'verified', disclosureId: 'test' };
    });
    const current = (service = destination, token = key, roles = grant.roles) =>
        new CompanyCatalog(
            identity,
            { ...grant, roles },
            { EVER_COMPANY_SI_FEED_A: token },
            load,
            send,
            service,
        );
    const feed = current();
    const { action, revision, proof } = await feed.preview(false);
    const input = { action, revision, proof };
    let now = revision;
    const advance = (n = CHECK_MS + 1) => {
        now += n;
    };
    const worker = (catalog = feed) =>
        new CompanySiWatch(
            db,
            (lease) => catalog.monitored(lease),
            () => now,
        );
    const share = (check = ok) => feed.apply(input, check, worker().tracker('admin'));
    return { load, send, input, current, advance, worker, share, feed };
}

it('records before send, stores no reusable approval, rejects unsigned routes and fails closed on write failure', async () => {
    const { send, input, worker, share, current } = await setup();
    await expect(current('').apply(input, ok, worker().tracker('admin'))).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    send.mockImplementationOnce(async () => {
        const saved = await rows();
        expect(saved).toHaveLength(1);
        for (const value of [entry.text, key, destination, input.proof, grant.receiptKey])
            expect(JSON.stringify(saved)).not.toContain(value);
        throw new Error('lost response');
    });
    await expect(share()).rejects.toThrow('lost response');
    await share();
    expect(await rows()).toHaveLength(1);
    const insert = jest.spyOn(db, 'createQueryBuilder').mockImplementationOnce(() => {
        throw new Error('disk');
    });
    await expect(share()).rejects.toThrow('disk');
    insert.mockRestore();
    expect(send).toHaveBeenCalledTimes(2);
});

it('rechecks the release after restart and one replica withdraws on transfer', async () => {
    const { load, send, advance, worker, share, input } = await setup();
    await share();
    advance();
    await worker().sweep();
    expect(send).toHaveBeenCalledTimes(1);
    load.mockRejectedValue(new Error('Work transferred'));
    advance();
    await Promise.all([worker().sweep(), worker().sweep()]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toEqual(
        expect.objectContaining({
            text: null,
            revision: input.revision + 1,
            record_id: send.mock.calls[0][1].record_id,
        }),
    );
    load.mockResolvedValue(entry);
    await expect(share()).rejects.toThrow();
    advance();
    await worker().sweep();
    expect(send).toHaveBeenCalledTimes(2);
    expect((await rows())[0].status).toBe('withdrawn');
    advance(3600000);
    await worker().sweep();
    expect(await rows()).toHaveLength(0);
});

it('keeps a denial sticky after a failed withdrawal even if the original release reappears', async () => {
    const { send, load, advance, worker, share } = await setup();
    await share();
    load.mockResolvedValueOnce({ ...entry, release: 'r2' });
    send.mockRejectedValueOnce(new Error('timeout'));
    advance();
    expect(await worker().sweep()).toEqual({ pending: 1, withdrawn: 0 });
    expect((await rows())[0].status).toBe('revoking');
    advance();
    expect(await worker().sweep()).toEqual({ pending: 0, withdrawn: 1 });
    expect(send.mock.calls[1]).toEqual(send.mock.calls[2]);
    expect(send.mock.calls[2][1].text).toBeNull();
    expect((await rows())[0].status).toBe('withdrawn');
});

it('does not redirect a withdrawal, trust a modified actor or use another credential', async () => {
    const { send, current, worker, advance, share, feed } = await setup();
    await share();
    const saved: CatalogLease = (await rows())[0];
    for (const change of [
        { actor: 'other' },
        { revision: '42' },
        { subject: '{}' },
        { fingerprint: '0'.repeat(64) },
    ])
        expect(() => feed.monitored({ ...saved, ...change })).toThrow();
    for (const route of [
        current('https://other.example.test'),
        current(destination, 'a'.repeat(48)),
    ]) {
        advance();
        await worker(route).sweep();
        expect(send).toHaveBeenCalledTimes(1);
    }
    advance();
    await worker().sweep();
    expect(send.mock.calls[1][1].text).toBeNull();
});

it('withdraws a changed audience without forwarding any text', async () => {
    const { send, current, advance, worker, share } = await setup();
    await share();
    advance();
    await worker(current(destination, key, ['owner'])).sweep();
    expect(send.mock.calls[1][1].text).toBeNull();
});

it('persists mid-flight loss before emergency withdrawal, even if the first null delivery fails', async () => {
    const { send, worker, share, input } = await setup();
    const check = jest.fn().mockResolvedValue(undefined);
    send.mockImplementationOnce(async () => {
        check.mockRejectedValue(new Error('removed'));
        throw new Error('lost response');
    }).mockRejectedValueOnce(new Error('cannot confirm'));
    await expect(share(check)).rejects.toThrow();
    expect((await rows())[0].status).toBe('revoking');
    await worker().sweep();
    expect(send.mock.calls.map(([, d]) => [d.text, d.revision])).toEqual([
        [entry.text, input.revision],
        [null, input.revision + 1],
        [null, input.revision + 1],
    ]);
});

it('leaves explicit withdrawal and unmonitored publication unchanged', async () => {
    const { feed, worker, input } = await setup();
    await feed.apply(input, ok);
    const { action, revision, proof } = await feed.preview(true);
    await feed.apply({ action, revision, proof }, ok, worker().tracker('admin'));
    expect(await rows()).toHaveLength(0);
});
