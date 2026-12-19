import { CompanyCatalog } from './company-si-feed';

const identity = {
    organizationId: 'local-a',
    everOrgId: 'a',
    link: 'tie',
    tenantId: 'tenant',
    memberId: 'member',
};
const grant = {
    workId: 'demo',
    itemSlug: 'clock',
    roles: ['editor'],
    tokenEnv: 'EVER_COMPANY_SI_FEED_A',
};
const env = { EVER_COMPANY_SI_FEED_A: 's'.repeat(48) };
const entry = { release: 'reviewed', text: 'Clock tracks working hours.' };
const check = async () => {};
const approval = ({
    action,
    proof,
    revision,
}: {
    action: string;
    proof: string;
    revision: number;
}) => ({ action, proof, revision });

it('binds the company, actor, item, source revision and audience before sending the public projection', async () => {
    const send = jest.fn();
    const load = jest.fn().mockResolvedValue(entry);
    const feed = new CompanyCatalog(identity, grant, env, load, send);
    const input = approval(await feed.preview(false));
    expect(send).not.toHaveBeenCalled();
    await expect(feed.apply({ ...input, action: 'withdraw' }, check)).rejects.toThrow();
    await expect(feed.apply({ ...input, text: 'injected' }, check)).rejects.toThrow();
    await expect(
        new CompanyCatalog({ ...identity, memberId: 'other' }, grant, env, load, send).apply(
            input,
            check,
        ),
    ).rejects.toThrow();
    await expect(
        new CompanyCatalog(identity, { ...grant, roles: ['other'] }, env, load, send).apply(
            input,
            check,
        ),
    ).rejects.toThrow();
    load.mockResolvedValueOnce({ ...entry, release: 'new' });
    await expect(feed.apply(input, check)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    await feed.apply(input, check);
    expect(send).toHaveBeenCalledWith(
        env.EVER_COMPANY_SI_FEED_A,
        expect.objectContaining({
            source: 'works',
            kind: 'catalog',
            roles: ['editor'],
            text: entry.text,
        }),
    );
    expect(send.mock.calls[0][1].expires_at - send.mock.calls[0][1].observed_at).toBe(3600);
});

it('withdraws after a late revoke and can issue a tombstone without rereading a deleted item', async () => {
    const send = jest.fn();
    const load = jest.fn().mockResolvedValue(entry);
    const feed = new CompanyCatalog(identity, grant, env, load, send);
    const input = approval(await feed.preview(false));
    const recheck = jest
        .fn(check)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('revoked'));
    await expect(feed.apply(input, recheck)).rejects.toThrow('revoked');
    const first = send.mock.calls[0][1];
    const second = send.mock.calls[1][1];
    expect(second.record_id).toBe(first.record_id);
    expect(second.text).toBeNull();
    expect(second.revision).toBeGreaterThan(first.revision);
    load.mockRejectedValue(new Error('removed'));
    await feed.apply(approval(await feed.preview(true)), check);
    expect(send.mock.calls[2][1].text).toBeNull();
});

it('checks the exact publication again after the membership lookup before any delivery', async () => {
    const send = jest.fn();
    let release = entry.release;
    const load = async () => ({ ...entry, release });
    const feed = new CompanyCatalog(identity, grant, env, load, send);
    const input = approval(await feed.preview(false));
    await expect(
        feed.apply(input, async () => {
            release = 'changed';
        }),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
});

it('refuses a preview that expires during the final authorization check', async () => {
    const send = jest.fn();
    const feed = new CompanyCatalog(identity, grant, env, async () => entry, send);
    const input = approval(await feed.preview(false));
    const clock = jest.spyOn(Date, 'now').mockReturnValue(input.revision);
    try {
        await expect(
            feed.apply(input, async () => {
                clock.mockReturnValue(input.revision + 300001);
            }),
        ).rejects.toThrow();
        expect(send).not.toHaveBeenCalled();
    } finally {
        clock.mockRestore();
    }
});

it('retracts a possibly committed share on a lost response and late revocation without eclipsing newer approvals', async () => {
    const send = jest
        .fn()
        .mockRejectedValueOnce(new Error('response lost'))
        .mockResolvedValueOnce(undefined);
    const feed = new CompanyCatalog(identity, grant, env, async () => entry, send);
    const input = approval(await feed.preview(false));
    const clock = jest.spyOn(Date, 'now').mockReturnValue(input.revision + 100);
    try {
        const recheck = jest
            .fn(check)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('revoked'));
        await expect(feed.apply(input, recheck)).rejects.toThrow('revoked');
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[0][1].text).toBe(entry.text);
        expect(send.mock.calls[1][1]).toMatchObject({
            text: null,
            record_id: send.mock.calls[0][1].record_id,
            revision: input.revision + 1,
        });
    } finally {
        clock.mockRestore();
    }
});
