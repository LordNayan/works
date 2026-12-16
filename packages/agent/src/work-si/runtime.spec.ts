import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { WORK_SI_MODEL } from '@ever-works/contracts';
import { WorkSiRelease } from '../entities/work-si-release.entity';
import { SiteRegistry } from './bindings';
import { candidate, groundedAnswer } from './evidence';
import { HostedModelGateway } from './gateway';
import { WorkSiRuntime } from './runtime';
import { ReleaseStore } from './store';
import { compareSources } from './comparison';

const origin = 'https://directory.example.com';
const endpoint = 'https://api.example.com/api/work-si/ask';
const profile = {
    id: 'pilot',
    label: 'Self-hosted',
    gateway: 'http://127.0.0.1:7311',
    tokenEnv: 'WORK_SI_TOKEN_PILOT',
    workPolicy: {
        payer: 'workspace',
        schemas: ['directory-answer-v1', 'directory-draft-v1', 'public-evidence-v1'],
    },
};
const assignment = {
    payer: 'workspace',
    workId: 'w1',
    userId: 'u1',
    tenantId: 't1',
    organizationId: 'org1',
    origin,
    endpoint,
    profiles: [profile],
    limit: 2,
    epoch: 1,
    evidenceTokenEnv: 'WORK_SI_EVIDENCE_PILOT',
    globalTokenEnv: 'WORK_SI_GLOBAL_PILOT',
};
const env = {
    WORK_SI_ENABLED: 'true',
    WORK_SI_EVIDENCE_PILOT: 'e'.repeat(40),
    WORK_SI_GLOBAL_PILOT: 'g'.repeat(40),
    WORK_SI_SIGNING_KEY: 's'.repeat(40),
    WORK_SI_PUBLIC_BINDINGS: JSON.stringify([assignment]),
    WORK_SI_TOKEN_PILOT: 't'.repeat(40),
};
const seed = [
    {
        slug: 'clock',
        name: 'Clock',
        description: 'Tracks time',
        notes: 'private',
        markdown: 'internal',
    },
    { slug: 'second', name: 'Second', description: 'Another application' },
    { slug: 'draft', name: 'Draft', description: 'hidden', draft: true },
];
const query = { question: 'How does Clock work?', locale: 'en' };
const model = { id: 'm1', status: 'ready', model: WORK_SI_MODEL };
const ai = () => ({
    model: WORK_SI_MODEL,
    choices: [
        { message: { content: JSON.stringify({ answer: 'It tracks time.', sources: ['clock'] }) } },
    ],
});

describe('Hosted Work SI', () => {
    let db: DataSource;
    let registry: SiteRegistry;
    let store: ReleaseStore;
    let runtime: WorkSiRuntime;
    let work: {
        id: string;
        userId: string;
        tenantId: string;
        organizationId: string;
        configCache: { aiChat: { enabled: boolean; connection: string; endpoint: string } };
    };
    let post: jest.Mock;
    let grant: { slugs: string[]; profile: string; revision: number; digest: string };
    const activate = () => runtime.activate(work, 'manager', grant, async () => seed);

    beforeEach(async () => {
        db = await new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [WorkSiRelease],
            synchronize: true,
        }).initialize();
        work = {
            id: 'w1',
            userId: 'u1',
            tenantId: 't1',
            organizationId: 'org1',
            configCache: { aiChat: { enabled: true, connection: 'work-si', endpoint } },
        };
        registry = new SiteRegistry(env);
        store = new ReleaseStore(db);
        post = jest.fn(async (path: string) =>
            Response.json(path.endsWith('/completions') ? ai() : model),
        );
        runtime = new WorkSiRuntime(
            registry,
            store,
            new HostedModelGateway(registry, post),
            async () => work,
        );
        const preview = candidate(runtime.binding(work).scope, seed);
        expect(preview.sources.map((s) => s.slug)).toEqual(['clock', 'second']);
        grant = { slugs: ['clock'], profile: 'pilot', revision: 0, digest: preview.digest };
    });
    afterEach(async () => {
        await db.destroy();
    });

    it('requires a new approval after a metadata-only KB change', async () => {
        const binding = runtime.binding(work);
        const listed = {
            slug: 'clock',
            text: 'Approved entry.',
            version: 1,
            receipt: { source: 'source', revision: 2, access: 'approved', content: 'summary' },
        };
        const kb = jest.spyOn(store, 'knowledge').mockResolvedValue([listed]);
        const original = await runtime.preview(binding, seed);
        kb.mockResolvedValue([{ ...listed, version: 2 }]);
        const fresh = await runtime.preview(binding, seed);
        expect(fresh.sources).toEqual(original.sources);
        expect(fresh.digest).not.toBe(original.digest);
        await expect(
            runtime.activate(
                work,
                'manager',
                { ...grant, digest: original.digest },
                async () => seed,
            ),
        ).rejects.toMatchObject({ status: 409 });
        expect(post).not.toHaveBeenCalled();
    });

    it('binds retrieval to the approved release and excludes visitor-supplied modes', async () => {
        await activate();
        const resolve = (retrieval: unknown) =>
            new SiteRegistry({
                ...env,
                WORK_SI_PUBLIC_BINDINGS: JSON.stringify([{ ...assignment, retrieval }]),
            });
        expect(resolve('lexical').resolve(work)?.scope).toEqual(registry.resolve(work)?.scope);
        expect(resolve('external').resolve(work)).toBeUndefined();
        const hybrid = resolve('hybrid');
        const client = new WorkSiRuntime(
            hybrid,
            store,
            new HostedModelGateway(hybrid, post),
            async () => work,
        );
        expect((await client.status(work)).release).toBeUndefined();
        await expect(runtime.visitor(origin, { ...query, retrieval: 'hybrid' })).rejects.toThrow();
        const items = [
            ...Array.from({ length: 7 }, (_, i) => ({
                slug: 'a' + i,
                name: 'Desk ' + i,
                description: 'Calendar',
            })),
            { slug: 'clock', name: 'Clock', description: 'Stopwatch for freelancers.' },
        ];
        const preview = await client.preview(client.binding(work), items);
        const activated = await client.activate(
            work,
            'manager',
            {
                profile: 'pilot',
                revision: 1,
                slugs: items.map((item) => item.slug),
                digest: preview.digest,
            },
            async () => items,
        );
        if (!('id' in activated)) throw new Error('Missing deployment');
        const question = 'stopwacth';
        const proof = await client.publicEvidence('Bearer ' + env.WORK_SI_EVIDENCE_PILOT, {
            release: activated.id,
            question,
        });
        expect(proof.evidence[0].id).toBe('clock');
        expect((await client.visitor(origin, { question })).claims[0].source).toBe('clock');
        expect((await runtime.status(work)).release).toBeUndefined();
    });

    it('keeps discovery opt-in and invalidates earlier consent when enabled', async () => {
        await activate();
        await expect(runtime.manifest(origin)).rejects.toThrow();
        const discoverable = new SiteRegistry({
            ...env,
            WORK_SI_PUBLIC_BINDINGS: JSON.stringify([{ ...assignment, discoverable: true }]),
        });
        const client = new WorkSiRuntime(
            discoverable,
            store,
            new HostedModelGateway(discoverable, post),
            async () => work,
        );
        await expect(client.manifest(origin)).rejects.toThrow();
    });

    it('checks the public fields and approval again after provider readiness', async () => {
        const load = jest
            .fn()
            .mockResolvedValueOnce(seed)
            .mockResolvedValueOnce([{ ...seed[0], private: true }]);
        await expect(runtime.activate(work, 'manager', grant, load)).rejects.toThrow();
        expect((await runtime.status(work)).release).toBeUndefined();
        const revoked = jest
            .fn()
            .mockResolvedValueOnce(seed)
            .mockRejectedValueOnce(new Error('no access'));
        await expect(runtime.activate(work, 'manager', grant, revoked)).rejects.toThrow(
            'no access',
        );
        expect((await runtime.status(work)).release).toBeUndefined();
    });

    it('rejects unknown schemas and unconfirmed or mismatched payers before provisioning', () => {
        for (const delta of [
            { payer: 'platform' },
            { payer: 'unconfirmed' },
            { payer: undefined },
            ...[
                undefined,
                { payer: 'workspace', schemas: [] },
                { payer: 'workspace', schemas: ['unreviewed'] },
                { payer: 'workspace', schemas: ['directory-answer-v1', 'directory-answer-v1'] },
            ].map((workPolicy) => ({ profiles: [{ ...profile, workPolicy }] })),
        ]) {
            const registry = new SiteRegistry({
                ...env,
                WORK_SI_PUBLIC_BINDINGS: JSON.stringify([{ ...assignment, ...delta }]),
            });
            expect(registry.resolve(work)).toBeUndefined();
        }
        expect(post).not.toHaveBeenCalled();
    });

    it('blocks drafting and delegation before reserving a call on an answer-only deployment', async () => {
        const limited = new SiteRegistry({
            ...env,
            WORK_SI_PUBLIC_BINDINGS: JSON.stringify([
                {
                    ...assignment,
                    profiles: [
                        {
                            ...profile,
                            workPolicy: { payer: 'workspace', schemas: ['directory-answer-v1'] },
                        },
                    ],
                },
            ]),
        });
        const client = new WorkSiRuntime(
            limited,
            store,
            new HostedModelGateway(limited, post),
            async () => work,
        );
        const binding = client.binding(work);
        const preview = await client.preview(binding, seed);
        await client.activate(
            work,
            'manager',
            { ...grant, digest: preview.digest },
            async () => seed,
        );
        await expect(
            client.draft(
                binding,
                {
                    url: 'https://demo.example.com',
                    excerpt: 'Timer helps people record working hours.',
                },
                seed,
            ),
        ).rejects.toMatchObject({ status: 503 });
        await expect(client.consult(binding, { question: 'What is Clock?' })).rejects.toMatchObject(
            { status: 503 },
        );
        expect(post).toHaveBeenCalledTimes(2);
        expect((await store.read(binding, env.WORK_SI_SIGNING_KEY)).calls).toBe(0);
        await expect(client.visitor(origin, query)).resolves.toMatchObject({
            answer: 'It tracks time.',
        });
    });

    it('serves only approved public fields, stays idempotent and consumes a signed follow-up', async () => {
        const active = await activate();
        expect(await activate()).toEqual(active);
        expect(post).toHaveBeenCalledTimes(2);
        expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
            scope: 'work:w1',
            model: WORK_SI_MODEL,
            profile: 'pilot',
            work_policy: profile.workPolicy,
        });
        const result = await runtime.visitor(origin, query);
        expect(result.canvas).toEqual({ type: 'page', path: '/item/clock' });
        expect(result.work_si_release).toEqual(active.id);
        const init = post.mock.calls[2][1];
        expect(init.redirect).toBe('error');
        const call = JSON.parse(init.body).work_call;
        expect(call).toEqual({
            payer: 'workspace',
            schema: 'directory-answer-v1',
            operation: init.headers['Idempotency-Key'],
        });
        expect(call.operation).toMatch(/^[a-f0-9]{32}$/);
        expect(init.headers['X-Ever-Deployment']).toBe('m1');
        expect(init.body).not.toMatch(/internal|private|Another application|org1|draft/);
        expect(JSON.stringify(await runtime.status(work))).not.toContain('WORK_SI_TOKEN');
        await runtime.visitor(origin, { ...query, cursor: result.cursor });
        await expect(runtime.visitor(origin, query)).rejects.toMatchObject({ status: 429 });
        expect(post).toHaveBeenCalledTimes(4);
    });

    it('compares the current projection without returning retired text or identifiers', async () => {
        const active = await activate();
        const head = await store.read(runtime.binding(work), env.WORK_SI_SIGNING_KEY);
        const projection = head.release!.sources;
        expect(compareSources(head, projection)).toEqual({
            revision: 1,
            releaseId: active.id,
            retained: ['clock'],
            changed: [],
        });
        expect(
            compareSources(head, [{ ...projection[0], description: 'Updated.' }]).changed,
        ).toEqual(['clock']);
        expect(JSON.stringify(compareSources(head, []))).not.toMatch(/clock|Tracks time/);
    });

    it('delegates public questions using separate grants and rechecks every exact quote', async () => {
        const release = await activate();
        const auth = 'Bearer ' + env.WORK_SI_EVIDENCE_PILOT;
        const request = { release: release.id, question: 'Clock' };
        await expect(
            runtime.publicEvidence('Bearer ' + env.WORK_SI_TOKEN_PILOT, request),
        ).rejects.toThrow();
        await expect(
            runtime.publicEvidence(auth, { ...request, release: 'stale' }),
        ).rejects.toThrow();
        const proof = await runtime.publicEvidence(auth, request);
        expect(proof.evidence).toEqual([
            { id: 'clock', text: 'Clock — Tracks time', url: '/item/clock' },
        ]);
        const evidence = proof.evidence.map((row) => ({ ...row, url: origin + row.url }));
        post.mockResolvedValueOnce(
            Response.json({ ...proof, evidence, answer: 'untrusted extra' }),
        );
        const answer = await runtime.consult(runtime.binding(work), { question: 'Clock' });
        expect(answer.answer).toBe('Clock — Tracks time');
        expect(post.mock.calls[2][1].headers.Authorization).toBe(
            'Bearer ' + env.WORK_SI_GLOBAL_PILOT,
        );
        post.mockResolvedValueOnce(
            Response.json({ ...proof, evidence: [{ ...evidence[0], text: 'invented' }] }),
        );
        await expect(
            runtime.consult(runtime.binding(work), { question: 'Clock' }),
        ).rejects.toThrow();
        await runtime.revoke(work, { revision: 1 });
        await expect(runtime.publicEvidence(auth, request)).rejects.toThrow();
    });

    it('generates only a reviewable draft on the scoped deployment', async () => {
        const release = await activate();
        const excerpt = 'Timer helps people record working hours. It works offline.';
        post.mockResolvedValueOnce(
            Response.json({
                choices: [
                    {
                        message: {
                            content: JSON.stringify({
                                name: 'Timer',
                                description: 'Timer helps people record working hours.',
                            }),
                        },
                    },
                ],
            }),
        );
        const input = { excerpt, url: 'https://timer.example.com' };
        const draft = await runtime.draft(runtime.binding(work), input, seed);
        expect(draft.release).toBe(release.id);
        expect(draft.item.name).toBe('Timer');
        const payload = JSON.parse(post.mock.calls[2][1].body);
        expect(payload.work_call).toEqual({
            payer: 'workspace',
            schema: 'directory-draft-v1',
            operation: post.mock.calls[2][1].headers['Idempotency-Key'],
        });
        expect(JSON.stringify(payload.messages)).not.toMatch(
            /internal|private|Another application|org1|draft/,
        );
        expect((await runtime.status(work)).release.sourceCount).toBe(1);
        await expect(runtime.draft(runtime.binding(work), input, [draft.item])).rejects.toThrow(
            'already',
        );
        expect(post).toHaveBeenCalledTimes(3);
    });

    it('denies unknown, duplicated, disabled, transferred or paused scopes', async () => {
        expect(new SiteRegistry({ ...env, WORK_SI_ENABLED: 'TRUE' }).resolve(work)).toBeUndefined();
        expect(
            new SiteRegistry({
                ...env,
                WORK_SI_PUBLIC_BINDINGS: JSON.stringify([assignment, assignment]),
            }).resolve(work),
        ).toBeUndefined();
        await activate();
        await expect(runtime.visitor('https://other.example.com', query)).rejects.toThrow();
        work.configCache.aiChat.enabled = false;
        await expect(runtime.visitor(origin, query)).rejects.toThrow();
        work.configCache.aiChat.enabled = true;
        work.organizationId = 'other';
        await expect(runtime.visitor(origin, query)).rejects.toThrow();
        work.organizationId = 'org1';
        Object.assign(work, { pausedAt: new Date() });
        await expect(runtime.visitor(origin, query)).rejects.toThrow();
        expect(post).toHaveBeenCalledTimes(2);
    });

    it('rejects forged fields, stale approvals and tampered cursors before inference', async () => {
        await expect(
            runtime.activate(work, 'manager', { ...grant, endpoint }, async () => seed),
        ).rejects.toThrow();
        await expect(runtime.activate(work, 'manager', grant, async () => [])).rejects.toThrow();
        await expect(
            runtime.activate(work, 'manager', { ...grant, slugs: ['draft'] }, async () => seed),
        ).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
        await activate();
        for (const extra of [
            { workId: 'w2' },
            { model: 'other' },
            { cursor: 'fake.mac' },
            { tools: ['write'] },
            { question: ' '.repeat(4000) },
        ]) {
            await expect(runtime.visitor(origin, { ...query, ...extra })).rejects.toThrow();
        }
        expect(post).toHaveBeenCalledTimes(2);
    });

    it('will not accept a wrong model or publish before readiness', async () => {
        post.mockResolvedValueOnce(Response.json({ ...model, model: 'other' }));
        await expect(activate()).rejects.toThrow();
        post.mockResolvedValueOnce(Response.json({ ...model, status: 'pending' }));
        expect(await activate()).toEqual({ status: 'pending' });
        expect(await runtime.availableEndpoint(work)).toBeUndefined();
        expect((await runtime.status(work)).revision).toBe(0);
    });

    it('enforces compare-and-swap and never serves a modified release', async () => {
        const results = await Promise.allSettled([activate(), activate()]);
        expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
        const repo = db.getRepository(WorkSiRelease);
        const row = await repo.findOneByOrFail({ workId: 'w1' });
        await repo.update(
            { workId: 'w1' },
            { manifest: row.manifest.replace('Tracks time', 'Tampered') },
        );
        await expect(runtime.visitor(origin, query)).rejects.toThrow('integrity');
    });

    it('fails closed on fabricated item references and suppresses late replies after revocation', async () => {
        await activate();
        post.mockResolvedValueOnce(
            Response.json({
                choices: [{ message: { content: '{"answer":"ok","sources":["secret"]}' } }],
            }),
        );
        await expect(runtime.visitor(origin, query)).rejects.toThrow('evidence');
        post.mockImplementationOnce(async () => {
            await runtime.revoke(work, { revision: 1 });
            return Response.json(ai());
        });
        await expect(runtime.visitor(origin, query)).rejects.toThrow('unavailable');
        expect(await runtime.availableEndpoint(work)).toBeUndefined();
    });
});

it('rejects ambiguous visibility flags, private contact details and uncited numeric claims', () => {
    for (const hidden of [
        { private: 'true' },
        { draft: 1 },
        { published: 'false' },
        { hidden: null },
        { name: 'owner@example.com' },
        { description: 'https://example.com/private' },
    ]) {
        expect(candidate('scope', [{ ...seed[0], ...hidden }]).sources).toEqual([]);
    }
    const rows = candidate('scope', [
        { ...seed[0], description: 'Tracks time for 5 users.' },
    ]).sources;
    const answer = (value: string) =>
        groundedAnswer(
            'key',
            'release',
            rows,
            JSON.stringify({ answer: value, sources: ['clock'] }),
        );
    expect(answer('Up to 5 users.').claims).toHaveLength(1);
    expect(() => answer('The cost is $5.')).toThrow();
    expect(() => answer('Offers 12 users.')).toThrow();
    expect(() => answer('See https://example.test.')).toThrow();
});
