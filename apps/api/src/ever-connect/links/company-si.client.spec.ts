import { CompanySiClient } from './company-si.client';

const identity = {
    organizationId: 'local-a',
    tenantId: 'tenant',
    everOrgId: 'a',
    link: 'tie-a',
    memberId: 'member-a',
};
const route = {
    ...identity,
    platform: 'https://platform.example.test',
    service: 'https://si.example.test',
    instanceTokenEnv: 'EVER_COMPANY_SI_INSTANCE_A',
    adminTokenEnv: 'EVER_COMPANY_SI_ADMIN_A',
};
const env = {
    EVER_COMPANY_SI_ENABLED: 'true',
    EVER_COMPANY_SI_BINDINGS: JSON.stringify([route]),
    EVER_COMPANY_SI_INSTANCE_A: 'a'.repeat(40),
    EVER_COMPANY_SI_ADMIN_A: 'b'.repeat(40),
};
const policy = {
    revision: 3,
    policy: 'epoch',
    available: {
        links: ['tie-a', 'tie-b'],
        profiles: [
            { scope: 'company:a', profile: 'owned' },
            { scope: 'work:test', profile: 'work-only' },
        ],
    },
    selected: {
        links: ['tie-a', 'tie-b'],
        profiles: [
            { scope: 'company:a', profile: 'owned' },
            { scope: 'work:test', profile: 'work-only' },
        ],
    },
};
const signed = {
    api_url: route.service,
    token: 'sample.' + 's'.repeat(64) + '.test',
    expires_at: Math.floor(Date.now() / 1000) + 240,
};
const result = {
    run: 'run-a',
    status: 'completed',
    answer: 'Company A',
    evidence: [{ source: 'example', record_id: 'doc1', observed_at: 1770000000 }],
};
const query = { question: 'What is our focus?' };

describe('Company SI client', () => {
    let post: jest.Mock;
    let client: CompanySiClient;
    const valid = async () => {};
    beforeEach(() => {
        post = jest.fn();
        client = new CompanySiClient(identity, env, post);
    });
    it('keeps the single-second fallback for older catalog receivers', async () => {
        const feed = {
            workId: 'demo',
            itemSlug: 'clock',
            roles: ['editor'],
            tokenEnv: 'EVER_COMPANY_SI_FEED_A',
        };
        const client = new CompanySiClient(
            identity,
            {
                ...env,
                EVER_COMPANY_SI_FEED_A: 'f'.repeat(48),
                EVER_COMPANY_SI_BINDINGS: JSON.stringify([{ ...route, feed }]),
            },
            post,
        );
        const catalog = client.catalog(async () => ({ release: 'one', text: 'Approved title' }));
        const { action, revision, proof } = await catalog.preview(false);
        const input = { action, revision, proof };
        const refusal = (delta: number) =>
            new Response(null, {
                status: 422,
                headers: { date: new Date(revision - delta).toUTCString() },
            });
        const recheck = jest.fn(valid);
        post.mockResolvedValueOnce(refusal(1000)).mockResolvedValueOnce(
            Response.json({ accepted: true }),
        );
        await expect(catalog.apply(input, recheck)).resolves.toEqual({ action, revision });
        expect(recheck).toHaveBeenCalledTimes(3);
        expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);
        post.mockResolvedValueOnce(refusal(0));
        await expect(catalog.apply(input, recheck)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(3);
        post.mockResolvedValueOnce(refusal(1000));
        const revoked = jest
            .fn(valid)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('Revoked'));
        await expect(catalog.apply(input, revoked)).rejects.toThrow('Revoked');
        expect(post).toHaveBeenCalledTimes(4);
    }, 10000);

    it('honors one bounded clock refusal only and rechecks the exact publication', async () => {
        const feed = {
            workId: 'demo',
            itemSlug: 'clock',
            roles: ['editor'],
            tokenEnv: 'EVER_COMPANY_SI_FEED_A',
        };
        const client = new CompanySiClient(
            identity,
            {
                ...env,
                EVER_COMPANY_SI_FEED_A: 'f'.repeat(48),
                EVER_COMPANY_SI_BINDINGS: JSON.stringify([{ ...route, feed }]),
            },
            post,
        );
        const load = jest.fn().mockResolvedValue({ release: 'one', text: 'Approved title' });
        const catalog = client.catalog(load);
        const { action, revision, proof } = await catalog.preview(false);
        const input = { action, revision, proof };
        const refusal = (seconds: string, code = 'future_observation') =>
            Response.json(
                { code },
                {
                    status: 422,
                    headers: {
                        'retry-after': seconds,
                        date: new Date(revision - 1000).toUTCString(),
                    },
                },
            );
        for (const response of [
            refusal('0'),
            refusal('-1'),
            refusal('4'),
            refusal('2, 1'),
            refusal('2', 'invalid_input'),
            refusal('1', 'x'.repeat(1025)),
        ]) {
            post.mockClear().mockResolvedValueOnce(response);
            await expect(catalog.apply(input, valid)).rejects.toThrow();
            expect(post).toHaveBeenCalledTimes(1);
        }
        const check = jest.fn(valid);
        post.mockClear()
            .mockResolvedValueOnce(refusal('2'))
            .mockResolvedValueOnce(Response.json({ accepted: true }));
        await expect(catalog.apply(input, check)).resolves.toEqual({ action, revision });
        expect(check).toHaveBeenCalledTimes(3);
        expect(post).toHaveBeenCalledTimes(2);
        expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);

        post.mockClear().mockResolvedValueOnce(refusal('1')).mockResolvedValueOnce(refusal('1'));
        await expect(catalog.apply(input, valid)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(2);

        post.mockClear().mockResolvedValueOnce(refusal('1'));
        const changed = jest
            .fn(valid)
            .mockResolvedValueOnce(undefined)
            .mockImplementationOnce(async () => {
                load.mockResolvedValue({ release: 'two', text: 'Changed' });
            });
        await expect(catalog.apply(input, changed)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(1);
    }, 15000);

    it('never sends traffic for a missing switch, conflicting routes or a mismatched tie', () => {
        expect(
            () => new CompanySiClient(identity, { ...env, EVER_COMPANY_SI_ENABLED: 'false' }, post),
        ).toThrow();
        expect(() => new CompanySiClient({ ...identity, link: 'another' }, env, post)).toThrow();
        expect(
            () => new CompanySiClient({ ...identity, tenantId: 'another' }, env, post),
        ).toThrow();
        for (const routes of [
            [route, route],
            [{ ...route, service: 'http://evil.example' }],
            [{ ...route, platform: 'https://approved.example/api' }],
        ]) {
            expect(
                () =>
                    new CompanySiClient(
                        identity,
                        { ...env, EVER_COMPANY_SI_BINDINGS: JSON.stringify(routes) },
                        post,
                    ),
            ).toThrow();
        }
        expect(post).not.toHaveBeenCalled();
    });
    it('consults under the roster identity and never returns either grant', async () => {
        post.mockResolvedValueOnce(Response.json(signed))
            .mockResolvedValueOnce(Response.json({ run: 'run-a' }))
            .mockResolvedValueOnce(Response.json(result));
        const recheck = jest.fn(valid);
        const answer = await client.consult(query, recheck);
        expect(answer).toEqual({
            handling: 'urn:ever:conversation:display-only:v1',
            receipt: expect.objectContaining({
                run: 'run-a',
                proof: expect.stringMatching(/^[a-f0-9]{64}$/),
            }),
            answer: 'Company A',
            evidence: [{ source: 'example', recordId: 'doc1', observedAt: 1770000000 }],
        });
        expect(recheck).toHaveBeenCalledTimes(2);
        expect(post.mock.calls[0][0]).toBe(
            route.platform + '/v1/instances/me/tenant-links/tie-a/si-app-tokens',
        );
        expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
            person: { local: { member_id: 'member-a' } },
            scopes: ['si:ask'],
        });
        expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({ input: query.question });
        expect(post.mock.calls[1][1].headers.Authorization).toBe('Bearer ' + signed.token);
        expect(post.mock.calls.every(([, init]) => init.redirect === 'error')).toBe(true);
    });
    it('checks a reply against fresh permissions and evidence without starting another run', async () => {
        post.mockResolvedValueOnce(Response.json(signed))
            .mockResolvedValueOnce(Response.json({ run: 'run-a' }))
            .mockResolvedValueOnce(Response.json(result));
        const { receipt } = await client.consult(query, valid);
        post.mockClear();
        for (const change of [
            { run: 'another' },
            { expiresAt: 0 },
            { digest: '0'.repeat(64) },
            { actor: 'attacker' },
        ]) {
            await expect(client.validateReply({ ...receipt, ...change }, valid)).rejects.toThrow();
        }
        const sibling = new CompanySiClient({ ...identity, memberId: 'member-b' }, env, post);
        await expect(sibling.validateReply(receipt, valid)).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
        post.mockResolvedValueOnce(Response.json(signed)).mockResolvedValueOnce(
            Response.json(result),
        );
        await expect(client.validateReply(receipt, valid)).resolves.toEqual({ current: true });
        expect(post.mock.calls[1][1].method).toBe('GET');
        expect(post.mock.calls[1][1].body).toBeUndefined();
        post.mockResolvedValueOnce(Response.json(signed)).mockResolvedValueOnce(
            Response.json({ ...result, answer: 'Changed' }),
        );
        await expect(client.validateReply(receipt, valid)).rejects.toThrow();
        post.mockResolvedValueOnce(Response.json(signed)).mockResolvedValueOnce(
            new Response(null, { status: 409 }),
        );
        await expect(client.validateReply(receipt, valid)).rejects.toThrow();
    });
    it('rejects a caller-supplied member, a changed service address and post-dispatch removal', async () => {
        await expect(client.consult({ ...query, member: 'b' }, valid)).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
        post.mockResolvedValueOnce(Response.json({ ...signed, api_url: 'https://other.invalid' }));
        await expect(client.consult(query, valid)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(1);
        post.mockResolvedValueOnce(Response.json(signed))
            .mockResolvedValueOnce(Response.json({ run: 'run-a' }))
            .mockResolvedValueOnce(Response.json(result));
        const changed = jest
            .fn(valid)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('revoked'));
        await expect(client.consult(query, changed)).rejects.toThrow('revoked');
    });
    it('preserves the other app and all Work profiles on disconnect', async () => {
        post.mockResolvedValueOnce(Response.json(policy)).mockResolvedValueOnce(
            Response.json({
                ...policy,
                revision: 4,
                selected: { ...policy.selected, links: ['tie-b'] },
            }),
        );
        const view = await client.configure(valid, { revision: 3, policy: 'epoch', profile: null });
        expect(view).toEqual({ revision: 4, profiles: ['owned'], profile: null, policy: 'epoch' });
        expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({
            policy: 'epoch',
            revision: 3,
            selected: { ...policy.selected, links: ['tie-b'] },
        });
    });
    it('refuses another scope, unreviewed changes and stale revisions before PUT', async () => {
        post.mockImplementation(async () => Response.json(policy));
        for (const change of [
            { profile: 'work-only' },
            { profile: 'x' },
            { profile: null, links: [] },
            { profile: null, revision: 1 },
        ]) {
            await expect(
                client.configure(valid, { revision: 3, policy: 'epoch', ...change }),
            ).rejects.toThrow();
        }
        expect(post.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
    });
});

const loopback = process.env.COMPANY_SI_TEST_INSTANCE ? it : it.skip;
loopback(
    'uses a scoped app token for a local organization consultation',
    async () => {
        const platform = process.env.COMPANY_SI_TEST_PLATFORM;
        const service = process.env.COMPANY_SI_TEST_SERVICE;
        for (const url of [platform, service]) {
            if (!url || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
                throw new Error('Tests require loopback');
        }
        const local = { ...identity, everOrgId: 'org-a', link: 'link-a' };
        const statuses: number[] = [];
        const streaming = process.env.COMPANY_SI_TEST_STREAMS === 'true';
        let observedStream = false;
        const client = new CompanySiClient(
            local,
            {
                ...env,
                EVER_COMPANY_SI_INSTANCE_A: process.env.COMPANY_SI_TEST_INSTANCE,
                EVER_COMPANY_SI_STREAMS_ENABLED: streaming ? 'true' : undefined,
                EVER_COMPANY_SI_SDK_TOKENS_ENABLED: process.env.COMPANY_SI_TEST_SDK,
                EVER_COMPANY_SI_BINDINGS: JSON.stringify([
                    { ...route, ...local, platform, service },
                ]),
            },
            async (url, options) => {
                const response = await fetch(url, options);
                statuses.push(response.status);
                if (String(url).endsWith('/stream')) {
                    observedStream =
                        response.headers.get('x-accel-buffering') === 'no' &&
                        response.headers.get('content-type')?.startsWith('text/event-stream') ===
                            true;
                }
                return response;
            },
        );
        const result = await client
            .consult({ question: 'Which company owns the verified catalogue?' }, async () => {})
            .catch(() => {
                throw new Error(`Consultation failed after HTTP statuses ${statuses.join(', ')}`);
            });
        expect(observedStream).toBe(streaming);
        expect(result.answer).toContain('company A');
        expect(result.answer).not.toContain('company B');
        expect(result.evidence[0].recordId).toBe('item1');
        await expect(client.validateReply(result.receipt, async () => {})).resolves.toEqual({
            current: true,
        });
    },
    45000,
);

const feedLoopback = process.env.COMPANY_SI_TEST_FEED ? it : it.skip;
feedLoopback(
    'delivers and withdraws a reviewed catalog entry through a loopback company feed',
    async () => {
        const platform = process.env.COMPANY_SI_TEST_PLATFORM;
        const service = process.env.COMPANY_SI_TEST_SERVICE;
        for (const url of [platform, service]) {
            if (!url || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
                throw new Error('Tests require loopback');
        }
        const local = { ...identity, everOrgId: 'org-a', link: 'link-a' };
        const attempts: Array<{ status: number; clockLeadMs: number }> = [];
        const receiptKey = process.env.COMPANY_SI_TEST_RECEIPT_KEY;
        const feed = {
            receiptKey,
            workId: 'demo',
            itemSlug: 'clock',
            roles: ['editor'],
            tokenEnv: 'EVER_COMPANY_SI_FEED_A',
        };
        const client = new CompanySiClient(
            local,
            {
                ...env,
                EVER_COMPANY_SI_INSTANCE_A: process.env.COMPANY_SI_TEST_INSTANCE,
                EVER_COMPANY_SI_FEED_A: process.env.COMPANY_SI_TEST_FEED,
                EVER_COMPANY_SI_FEED_RECEIPTS_ENABLED: receiptKey ? 'true' : undefined,
                EVER_COMPANY_SI_BINDINGS: JSON.stringify([
                    { ...route, ...local, platform, service, feed },
                ]),
            },
            async (url, options) => {
                const response = await fetch(url, options);
                const payload = JSON.parse(String(options?.body));
                const observed = (payload.delivery ?? payload).observed_at;
                attempts.push({
                    status: response.status,
                    clockLeadMs: observed * 1000 - Date.parse(response.headers.get('date') ?? ''),
                });
                return response;
            },
        );
        const catalog = client.catalog(async () => ({
            release: 'v1',
            text: 'Clock tracks working hours ✨.',
        }));
        for (const withdraw of [false, true]) {
            const { action, revision, proof } = await catalog.preview(withdraw);
            const reply = await catalog
                .apply({ action, revision, proof }, async () => {})
                .catch(() => ({ action, attempts }));
            if (receiptKey) {
                expect(reply).toEqual({
                    action,
                    revision,
                    receipt: {
                        disclosureId: expect.any(String),
                        signature: expect.any(String),
                    },
                });
                await expect(
                    catalog.apply({ action, revision, proof }, async () => {}),
                ).resolves.toEqual(reply);
            } else {
                expect(reply).toEqual({ action, revision });
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    },
    30000,
);
