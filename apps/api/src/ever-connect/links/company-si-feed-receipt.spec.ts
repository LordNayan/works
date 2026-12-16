import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { CompanySiClient } from './company-si.client';
import { catalogVerifier, type CatalogDelivery } from './company-si-feed-receipt';

const keys = generateKeyPairSync('ed25519');
const pin = keys.publicKey.export({ format: 'jwk' }).x!;
const entry = { release: 'one', text: 'Título ★' };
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
    roles: ['editor', 'owner'],
    tokenEnv: 'EVER_COMPANY_SI_FEED_A',
};

function catalog(post: jest.Mock, receiptKey: unknown, enabled = 'true') {
    const route = {
        ...identity,
        instanceTokenEnv: 'EVER_COMPANY_SI_INSTANCE_A',
        platform: 'https://platform.example.test',
        service: 'https://si.example.test',
        feed: { ...grant, receiptKey },
    };
    const env = {
        EVER_COMPANY_SI_ENABLED: 'true',
        EVER_COMPANY_SI_FEED_RECEIPTS_ENABLED: enabled,
        EVER_COMPANY_SI_FEED_A: 'f'.repeat(48),
        EVER_COMPANY_SI_BINDINGS: JSON.stringify([route]),
    };
    return new CompanySiClient(identity, env, post).catalog(async () => entry);
}

function issue(d: CatalogDelivery, organization = 'a') {
    const id = randomUUID();
    const data = JSON.stringify([
        'ever-si/feed-receipt/v1',
        organization,
        id,
        d.source,
        d.record_id,
        d.kind,
        d.revision,
        d.observed_at,
        d.expires_at,
        d.roles,
        d.text,
    ]);
    return {
        accepted: true,
        disclosure_id: id,
        signature: sign(null, Buffer.from(data), keys.privateKey).toString('base64url'),
    };
}

it('requires a pair of explicit settings before sending any data to the signed endpoint', () => {
    const post = jest.fn();
    for (const value of [undefined, null, '', true, pin + '=', pin.slice(1)]) {
        expect(() => catalog(post, value)).toThrow();
    }
    expect(() => catalog(post, pin, 'false')).toThrow();
    expect(post).not.toHaveBeenCalled();
});

it('binds every ordered field of the delivery, the company, the ID and the verifier', () => {
    const delivery = {
        source: 'works',
        kind: 'catalog',
        record_id: 'demo',
        revision: 42,
        observed_at: 10,
        expires_at: 500,
        roles: grant.roles,
        text: entry.text,
    };
    const check = catalogVerifier('true', pin, 'a')!;
    const reply = issue(delivery);
    expect(check(delivery, reply)).toEqual({
        disclosureId: reply.disclosure_id,
        signature: reply.signature,
    });
    for (const edit of [
        { source: 'other' },
        { kind: 'other' },
        { record_id: 'other' },
        { revision: 43 },
        { observed_at: 11 },
        { expires_at: 501 },
        { roles: ['owner', 'editor'] },
        { text: 'other' },
        { text: null },
    ]) {
        expect(() => check({ ...delivery, ...edit }, reply)).toThrow();
    }
    for (const answer of [
        null,
        { accepted: true },
        { ...reply, accepted: false },
        { ...reply, debug: 'unexpected' },
        { ...reply, disclosure_id: randomUUID() },
        { ...reply, signature: reply.signature + '=' },
        { ...reply, signature: Buffer.alloc(64).toString('base64url') },
        issue(delivery, 'b'),
    ]) {
        expect(() => check(delivery, answer)).toThrow();
    }
    const another = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!;
    expect(() => catalogVerifier('true', another, 'a')!(delivery, reply)).toThrow();
});

it('checks signed replies after clock correction and refuses unsigned success without fallback', async () => {
    const post = jest
        .fn()
        .mockResolvedValueOnce(
            Response.json(
                { code: 'future_observation' },
                { status: 422, headers: { 'retry-after': '1' } },
            ),
        )
        .mockImplementationOnce(async (_: string, options: RequestInit) => {
            const { delivery, organization_id } = JSON.parse(String(options.body));
            expect(organization_id).toBe('a');
            return Response.json(issue(delivery, organization_id));
        })
        .mockImplementation(async () => Response.json({ accepted: true }));
    const feed = catalog(post, pin);
    const { action, revision, proof } = await feed.preview(false);
    const check = jest.fn(async () => {});
    const result = await feed.apply({ action, revision, proof }, check);
    expect(result.receipt?.disclosureId).toBeDefined();
    expect(check).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);
    await expect(feed.apply({ action, revision, proof }, check)).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(3);
    for (const [url] of post.mock.calls)
        expect(url).toBe('https://si.example.test/v1/ingest/confirmations');
});

it('requires a new preview when the pin changes or verification is disabled', async () => {
    const post = jest.fn();
    const { action, revision, proof } = await catalog(post, pin).preview(true);
    const another = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!;
    for (const feed of [catalog(post, another), catalog(post, undefined, 'false')]) {
        await expect(feed.apply({ action, revision, proof }, async () => {})).rejects.toThrow();
    }
    expect(post).not.toHaveBeenCalled();
});
