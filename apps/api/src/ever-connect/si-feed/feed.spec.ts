import 'reflect-metadata';
jest.mock('node:fs/promises', () => ({
    ...jest.requireActual('node:fs/promises'),
    open: jest.fn(),
}));
// The catalog and connection state are local inputs to this test. Avoid booting the platform auth provider.
jest.mock('@ever-works/agent/services', () => ({ WorkSiService: class {} }));
jest.mock('../ever-connect.service', () => ({ EverConnectService: class {} }));
jest.mock('../../auth', () => ({
    ...jest.requireActual('../../auth/decorators/user.decorator'),
    ...jest.requireActual('../../auth/decorators/public.decorator'),
    AuthService: class AuthService {},
    AuthSessionGuard: class AuthSessionGuard {},
}));
import { AuthSessionGuard } from '../../auth/guards/auth-session.guard';
import { ApiKeyService } from '../../auth/services/api-key.service';
import { WorkSiController } from '../../works/work-si.controller';
import { IntegrationIdeasController } from '../../integrations-api/v1/ideas.controller';
import { IntegrationIdempotencyKey } from '@ever-works/agent/entities';
import { previewProof, requirePreview, PREVIEW_HEADER } from './preview';
import { generateKeyPairSync, randomUUID, sign, randomBytes } from 'node:crypto';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { open } from 'node:fs/promises';
import { IntegrationIdempotencyService } from '@ever-works/agent/integrations-api';
import { SignedFeedPermissions } from './access';
import type { ExecutionContext } from '@nestjs/common';
import { DataSource, EntitySchema, type EntityManager } from 'typeorm';
import { ApiKey, EverConnectLink, OrganizationMember } from '@ever-works/agent/entities';
import {
    WorkProposal,
    WorkProposalRepository,
    WorkProposalService,
} from '@ever-works/agent/user-research';
import { LimitEverSiIdeas1798360005000 } from '../../migrations/1798360005000-LimitEverSiIdeas';
import { CreateEverSiFeed1798360004000 } from '../../migrations/1798360004000-CreateEverSiFeed';
import { IntegrationPrincipalGuard } from '../../auth/integration/integration-principal.guard';
import { SI_FEED_SCOPES } from '../../auth/integration/si-feed-policy';
import type { AuthenticatedUser, IntegrationPrincipal } from '../../auth/types/auth.types';
import { FeedAccess, digest, type FeedGrant } from './access';
import { FeedKeys } from './keys';
import { FeedExchangeController, FeedConnectionController } from './connection.controller';
import { SiFeedController } from './feed.controller';

const receiver = generateKeyPairSync('ed25519');
const org = randomUUID(),
    tenant = randomUUID(),
    link = randomUUID(),
    member = randomUUID(),
    owner = randomUUID();
const current = { release: 'reviewed-release', text: 'Approved public title' };
const request = {
    requestId: randomUUID(),
    title: 'Correct clock entry',
    description: 'Update the time formats.',
};
const requestDigest = digest(
    JSON.stringify([
        'ever-works/si-idea/v1',
        org,
        link,
        'demo',
        'clock',
        current.release,
        member,
        request.requestId,
        request.title,
        request.description,
    ]),
);
function grant(): FeedGrant {
    return {
        purpose: 'ever-works/si-feed/v1',
        organizationId: org,
        tenantId: tenant,
        everOrgId: 'company',
        link,
        memberId: member,
        receiverKey: receiver.publicKey.export({ format: 'jwk' }).x!,
        approvalId: 'approval',
        source: {
            workId: 'demo',
            itemSlug: 'clock',
            release: current.release,
            digest: digest(current.text),
        },
        si_feed_works: ['dt.projects'],
        si_act_works: ['act.ideas'],
        issuedAt: Date.now() - 50,
        expiresAt: Date.now() + 4500,
        idea: { requestId: request.requestId, memberId: member, digest: requestDigest },
    };
}
const principal = (keyId: string): IntegrationPrincipal => ({
    keyId,
    tenantId: tenant,
    integrationKind: 'ever-si',
    keyName: 'Ever SI',
    allowedOrganizationIds: [org],
    scopes: [...SI_FEED_SCOPES],
    ownerUserId: owner,
    actAsUserId: null,
});
const user = (keyId: string) =>
    ({
        integration: principal(keyId),
        authMethod: 'integration',
        userId: owner,
    }) as AuthenticatedUser;
const on = process.env.EVER_WORKS_SI_FEED_ENABLED;
const previousPreviewKey = process.env.EVER_WORKS_SI_PREVIEW_KEY;
beforeEach(() => {
    process.env.EVER_WORKS_SI_PREVIEW_KEY = randomBytes(32).toString('base64url');
});
afterEach(() => {
    if (previousPreviewKey === undefined) delete process.env.EVER_WORKS_SI_PREVIEW_KEY;
    else process.env.EVER_WORKS_SI_PREVIEW_KEY = previousPreviewKey;
    if (on === undefined) delete process.env.EVER_WORKS_SI_FEED_ENABLED;
    else process.env.EVER_WORKS_SI_FEED_ENABLED = on;
});

it('allows just the two annotated operations on one pin, with no alternate user or recursive origin', async () => {
    const check = async (
        handler: object,
        method: string,
        edit: Partial<IntegrationPrincipal> = {},
        headers: Record<string, string> = {},
        enabled = 'true',
    ) => {
        process.env.EVER_WORKS_SI_FEED_ENABLED = enabled;
        const guard = new IntegrationPrincipalGuard(
            new Reflector(),
            { getScope: () => ({ tenantId: tenant, organizationId: org }) } as never,
            {} as never,
            {} as never,
        );
        const actor = user('demo');
        Object.assign(actor.integration!, edit);
        const req = { method, headers, user: actor };
        return guard.canActivate({
            getType: () => 'http',
            getHandler: () => handler,
            getClass: () => SiFeedController,
            switchToHttp: () => ({ getRequest: () => req }),
        } as unknown as ExecutionContext);
    };
    const { catalog, propose } = SiFeedController.prototype;
    await expect(check(catalog, 'GET')).resolves.toBe(true);
    await expect(check(propose, 'POST')).resolves.toBe(true);
    await expect(check(catalog, 'GET', { scopes: ['works:read'] })).resolves.toBe(true);
    await expect(check(propose, 'POST', { scopes: ['works:read'] })).rejects.toThrow();
    for (const handler of [
        WorkSiController.prototype.consult,
        WorkSiController.prototype.draft,
        WorkSiController.prototype.activate,
        WorkSiController.prototype.review,
        WorkSiController.prototype.trainingDecision,
        WorkSiController.prototype.ask,
        IntegrationIdeasController.prototype.create,
        IntegrationIdeasController.prototype.update,
        IntegrationIdeasController.prototype.dismiss,
        IntegrationIdeasController.prototype.restore,
        FeedExchangeController.prototype.redeem,
    ]) {
        await expect(check(handler, 'POST')).rejects.toMatchObject({ code: 'never_for_ever_si' });
    }
    for (const edit of [
        { integrationKind: 'generic' },
        { allowedOrganizationIds: [org, 'second'] },
        { scopes: ['ideas:write', 'works:read', 'works:write'] },
        { actAsUserId: 'someone' },
    ]) {
        await expect(check(propose, 'POST', edit)).rejects.toThrow();
    }
    await expect(check(propose, 'DELETE')).rejects.toThrow();
    await expect(check(propose, 'POST', {}, {}, 'TRUE')).rejects.toThrow();
    await expect(check(propose, 'POST', {}, { 'x-sync-origin': 'other' })).rejects.toThrow();
    await expect(check(propose, 'POST', {}, { 'x-act-as-user': owner })).rejects.toThrow();
    await expect(
        check(catalog, 'GET', { allowedOrganizationIds: [randomUUID()] }),
    ).rejects.toThrow();
});

function schema(target: new () => object, fields: string[], extras: Record<string, object> = {}) {
    return new EntitySchema({
        name: target.name,
        target,
        columns: {
            id: { type: 'uuid', primary: true, generated: 'uuid' },
            ...Object.fromEntries(fields.map((f) => [f, { type: String, nullable: true }])),
            ...extras,
        },
    });
}

async function setup() {
    // Use real service, repository, transaction callback and migration with only the test columns.
    const db = await new DataSource({
        type: 'better-sqlite3',
        database: ':memory:',
        synchronize: true,
        entities: [
            IntegrationIdempotencyKey,
            schema(
                ApiKey,
                ['name', 'userId', 'prefix', 'hashedKey', 'kind', 'integrationKind', 'tenantId'],
                {
                    isActive: { type: Boolean },
                    scopes: { type: 'simple-json' },
                    organizationIds: { type: 'simple-json' },
                    expiresAt: { type: Date, nullable: true },
                },
            ),
            schema(WorkProposal, [
                'userId',
                'tenantId',
                'organizationId',
                'title',
                'description',
                'slugSuggestion',
                'status',
                'source',
                'visibility',
                'createdByType',
                'createdById',
            ]),
            schema(EverConnectLink, [
                'organizationId',
                'tenantId',
                'platformLinkId',
                'status',
                'everOrgId',
            ]),
            schema(OrganizationMember, ['tenantId', 'organizationId', 'userId']),
        ],
        migrations: [CreateEverSiFeed1798360004000, LimitEverSiIdeas1798360005000],
    }).initialize();
    await db.runMigrations();
    await db.getRepository(EverConnectLink).insert({
        tenantId: tenant,
        organizationId: org,
        platformLinkId: link,
        everOrgId: 'company',
        status: 'active',
    });
    await db
        .getRepository(OrganizationMember)
        .insert({ tenantId: tenant, organizationId: org, userId: owner, id: member });
    const permission = grant();
    const source = { ...current };
    const grants = { current: jest.fn(async () => structuredClone(permission)) };
    const access = new FeedAccess(
        grants,
        db,
        { ensureRoleAdmin: async () => ({ tenantId: tenant }) } as never,
        { status: async () => ({ status: 'active' }) } as never,
        { catalogItem: async () => source } as never,
    );
    const keys = new FeedKeys(db, access);
    const { binding } = await access.check(org, owner);
    const issue = async (allowIdeas = true) => {
        const { code } = await keys.issue(org, owner, binding, allowIdeas);
        const signature = sign(
            null,
            Buffer.from(JSON.stringify(['ever-works/si-redeem/v1', org, link, code])),
            receiver.privateKey,
        );
        return { organizationId: org, code, signature: signature.toString('base64url') };
    };
    const repo = Object.assign(Object.create(WorkProposalRepository.prototype), {
        findById: (id: string) => db.getRepository(WorkProposal).findOneBy({ id }),
    });
    const onWrite = jest.fn(async () => {});
    const ideas: WorkProposalService = Object.assign(Object.create(WorkProposalService.prototype), {
        repo,
        domainEvents: {
            transaction: (fn: (manager: EntityManager) => Promise<unknown>) => db.transaction(fn),
            created: onWrite,
        },
        recordVisibility: { recomputeAutomaticIn: async () => {} },
    });
    const idempotency = jest.fn(async (_: unknown, run: () => Promise<unknown>) => run());
    const api = new SiFeedController(keys, ideas, { run: idempotency } as never, db);
    return {
        db,
        keys,
        permission,
        issue,
        api,
        idempotency,
        source,
        onWrite,
        ideas,
        grants,
        binding,
    };
}

it('keeps only a hash, checks the receiving key and refuses replay, transfer and revocation', async () => {
    const { db, keys, issue, api, source } = await setup();
    try {
        const input = await issue();
        await expect(issue()).rejects.toThrow();
        await expect(keys.redeem({ ...input, organizationId: randomUUID() })).rejects.toThrow();
        await expect(keys.redeem({ ...input, signature: 'wrong' })).rejects.toThrow();
        const exchange = new FeedExchangeController(keys);
        expect(() => exchange.redeem({ secure: false } as never, input)).toThrow();
        const { keyId, key } = await exchange.redeem({ secure: true } as never, input);
        const stored = await db.getRepository(ApiKey).findOneByOrFail({ id: keyId });
        expect(stored.hashedKey === digest(key)).toBe(true);
        expect(stored.organizationIds).toEqual([org]);
        expect(
            JSON.stringify(await db.query('SELECT * FROM ever_si_handoff_codes')).includes(
                input.code,
            ),
        ).toBe(false);
        await expect(keys.redeem(input)).rejects.toThrow();
        await expect(api.catalog(user(keyId))).resolves.toEqual({
            ...current,
            workId: 'demo',
            itemSlug: 'clock',
        });
        source.release = 'changed';
        await expect(api.catalog(user(keyId))).rejects.toThrow();
        source.release = current.release;
        await db
            .getRepository(EverConnectLink)
            .update({ organizationId: org }, { platformLinkId: randomUUID() });
        await expect(api.catalog(user(keyId))).rejects.toThrow();
        await keys.revoke(org, tenant);
        expect((await db.getRepository(ApiKey).findOneByOrFail({ id: keyId })).isActive).toBe(
            false,
        );
        await expect(keys.check(principal(keyId))).rejects.toThrow();
    } finally {
        await db.destroy();
    }
});

it('writes exactly one external pending Idea for a reviewed request and rolls back a late denial', async () => {
    const { db, keys, issue, api, idempotency, permission, onWrite } = await setup();
    try {
        const { keyId } = await keys.redeem(await issue());
        let token: string | undefined;
        const run = (
            body: unknown = request,
            query: Record<string, unknown> = {},
            id = request.requestId,
        ) =>
            api.propose(
                user(keyId),
                body,
                query,
                { body, headers: { 'idempotency-key': id, [PREVIEW_HEADER]: token } },
                {
                    status: jest.fn(),
                    setHeader: (name: string, value: string) => {
                        if (name === PREVIEW_HEADER) token = value;
                    },
                },
            );
        const rows = () => db.getRepository(WorkProposal).find();
        await expect(run()).rejects.toMatchObject({ code: 'consent_missing' });
        await expect(run(request, { dryRun: 'true' })).resolves.toMatchObject({
            status: 'pending',
            source: 'external',
        });
        expect(idempotency).not.toHaveBeenCalled();
        for (const edit of [
            { title: 'Other' },
            { description: 'Other' },
            { status: 'accepted' },
            { workId: 'other' },
            { prompt: 'build now' },
            { agent: 'other' },
            { visibility: 'team' },
        ]) {
            await expect(run({ ...request, ...edit })).rejects.toThrow();
        }
        await expect(run(request, {}, randomUUID())).rejects.toThrow();
        expect(await rows()).toEqual([]);
        onWrite.mockImplementationOnce(async () => {
            permission.si_act_works = [];
        });
        await expect(run()).rejects.toThrow();
        expect(onWrite).toHaveBeenCalledTimes(1);
        expect(await rows()).toEqual([]);
        permission.si_act_works = ['act.ideas'];
        const [result, simultaneous] = await Promise.all([run(), run()]);
        expect(simultaneous).toEqual(result);
        await expect(run()).resolves.toEqual(result);
        expect(await rows()).toEqual([
            expect.objectContaining({
                userId: owner,
                organizationId: org,
                title: request.title,
                source: 'external',
                status: 'pending',
                createdById: owner,
                visibility: 'organization',
            }),
        ]);
        expect(await db.query('SELECT request_id,member_id FROM ever_si_idea_requests')).toEqual([
            { request_id: request.requestId, member_id: member },
        ]);
        await keys.revoke(org, tenant);
        await expect(run()).rejects.toThrow();
    } finally {
        await db.destroy();
    }
});

it('verifies a fresh signed permission, including separate feed and action authority', async () => {
    const old = process.env;
    const signer = generateKeyPairSync('ed25519');
    const key = signer.publicKey.export({ format: 'jwk' }).x!;
    process.env = {
        ...old,
        EVER_WORKS_SI_FEED_DIRECTORY: process.cwd(),
        EVER_WORKS_SI_FEED_AUTHORITY: key,
    };
    const reader = new SignedFeedPermissions();
    function supply(g: FeedGrant, signature?: string) {
        const payload = JSON.stringify(g);
        const data = Buffer.from(
            JSON.stringify({
                payload,
                signature:
                    signature ??
                    sign(null, Buffer.from(payload), signer.privateKey).toString('base64url'),
            }),
        );
        (open as unknown as jest.Mock).mockResolvedValueOnce({
            stat: async () => ({ isFile: () => true, size: data.length }),
            read: async (bytes: Buffer) => ({ bytesRead: data.copy(bytes) }),
            close: async () => {},
        });
    }
    try {
        const g = grant();
        supply(g);
        await expect(reader.current(org)).resolves.toEqual(g);
        supply({ ...g, si_act_works: [] });
        await expect(reader.current(org)).resolves.toMatchObject({ si_act_works: [] });
        supply({ ...g, si_feed_works: [] });
        await expect(reader.current(org)).rejects.toMatchObject({ code: 'consent_missing' });
        supply(g, 'broken');
        await expect(reader.current(org)).rejects.toMatchObject({ code: 'consent_unavailable' });
        for (const edit of [
            { organizationId: randomUUID() },
            { receiverKey: key },
            { expiresAt: Date.now() - 1 },
            { issuedAt: Date.now() + 1000 },
            { expiresAt: Date.now() + 60000 },
        ]) {
            supply({ ...g, ...edit });
            await expect(reader.current(org)).rejects.toMatchObject({
                code: 'consent_unavailable',
            });
        }
        await expect(reader.current(org)).rejects.toMatchObject({ code: 'consent_unavailable' });
    } finally {
        process.env = old;
    }
});

it('expires handoffs, refuses duplicate redemption and drops a canceled pending exchange', async () => {
    const { db, keys, issue } = await setup();
    try {
        const expired = await issue();
        await db.query("UPDATE ever_si_handoff_codes SET expires='1'");
        await expect(keys.redeem(expired)).rejects.toThrow();
        const canceled = await issue();
        await keys.revoke(org, tenant);
        await expect(keys.redeem(canceled)).rejects.toThrow();
        const live = await issue();
        const attempts = await Promise.allSettled([keys.redeem(live), keys.redeem(live)]);
        expect(attempts.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
        expect(await db.getRepository(ApiKey).count()).toBe(1);
        expect(
            await db.query('SELECT id FROM ever_si_handoff_codes WHERE redeemed IS NOT NULL'),
        ).toHaveLength(1);
    } finally {
        await db.destroy();
    }
});

it('serves the narrow HTTP routes through the global principal guard, ending access on revocation', async () => {
    process.env.EVER_WORKS_SI_FEED_ENABLED = 'true';
    const { db, keys, issue, ideas, permission } = await setup();
    const module = await Test.createTestingModule({
        controllers: [SiFeedController],
        providers: [
            { provide: FeedKeys, useValue: keys },
            { provide: WorkProposalService, useValue: ideas },
            {
                provide: IntegrationIdempotencyService,
                useValue: new IntegrationIdempotencyService(db),
            },
            { provide: DataSource, useValue: db },
        ],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    try {
        const { key } = await keys.redeem(await issue());
        const auth = new ApiKeyService(
            {
                findByHashedKey: (hashedKey: string) =>
                    db.getRepository(ApiKey).findOneBy({ hashedKey, isActive: true }),
                findByPreviousHashedKey: async () => null,
                updateLastUsed: async () => {},
            } as never,
            { findById: async () => ({ ownerUserId: owner }) } as never,
        );
        const users = {
            findById: async (id: string) =>
                id === owner ? { id, isActive: true, tenantId: tenant } : null,
        };
        const modules = { get: (type: unknown) => (type === ApiKeyService ? auth : users) };
        app.useGlobalGuards(
            new AuthSessionGuard(new Reflector(), modules as never, {} as never),
            new IntegrationPrincipalGuard(
                new Reflector(),
                { getScope: () => ({ tenantId: tenant, organizationId: org }) } as never,
                {} as never,
                {} as never,
            ),
        );
        await app.listen(0, '127.0.0.1');
        const base = (await app.getUrl()) + '/api/integrations/v1/ever-si';
        const read = () => fetch(base + '/catalog', { headers: { 'x-api-key': key } });
        let preview = '';
        const post = (path: string) =>
            fetch(base + path, {
                method: 'POST',
                headers: {
                    'x-api-key': key,
                    'content-type': 'application/json',
                    'idempotency-key': request.requestId,
                    ...(preview ? { [PREVIEW_HEADER]: preview } : {}),
                },
                body: JSON.stringify(request),
            });
        const catalog = await read();
        expect(catalog.status).toBe(200);
        expect(await catalog.json()).toEqual({ ...current, workId: 'demo', itemSlug: 'clock' });
        expect((await post('/ideas')).status).toBe(403);
        const dry = await post('/ideas?dryRun=true');
        expect(dry.status).toBe(200);
        preview = dry.headers.get(PREVIEW_HEADER) ?? '';
        expect(Boolean(preview)).toBe(true);
        expect(await db.getRepository(WorkProposal).count()).toBe(0);
        const accepted = await post('/ideas');
        expect(accepted.status).toBe(201);
        const replay = await post('/ideas');
        expect(replay.status).toBe(201);
        expect(replay.headers.get('idempotent-replayed')).toBe('true');
        expect(await replay.json()).toEqual(await accepted.json());
        const original = preview;
        preview = preview.slice(0, -2) + '!!';
        expect((await post('/ideas')).status).toBe(403);
        preview = original;
        permission.si_act_works = [];
        expect((await post('/ideas')).status).toBe(403);
        expect((await read()).status).toBe(200);
        await keys.revoke(org, tenant);
        expect((await read()).status).toBe(401);
        expect(await db.getRepository(WorkProposal).count()).toBe(1);
    } finally {
        await app.close();
        if (db.isInitialized) await db.destroy();
    }
}, 15000);

it('blocks a catalog read if projects are withdrawn during source lookup or a stored scope is widened', async () => {
    const { db, keys, issue, api, permission, grants } = await setup();
    try {
        const { keyId } = await keys.redeem(await issue());
        grants.current
            .mockResolvedValueOnce(permission)
            .mockResolvedValueOnce({ ...permission, si_feed_works: [] });
        await expect(api.catalog(user(keyId))).rejects.toMatchObject({ code: 'consent_missing' });
        await db
            .getRepository(ApiKey)
            .update({ id: keyId }, { scopes: [...SI_FEED_SCOPES, 'works:write'] });
        await expect(api.catalog(user(keyId))).rejects.toMatchObject({ code: 'consent_missing' });
        permission.si_feed_works = [];
        await expect(api.catalog(user(keyId))).rejects.toMatchObject({ code: 'consent_missing' });
    } finally {
        await db.destroy();
    }
});

it('requires a current server preview for this key, binding and exact request', () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
        const token = previewProof('key', 'scope', requestDigest);
        const check = () => requirePreview(token, 'key', 'scope', requestDigest);
        check();
        expect(() => requirePreview(token, 'other', 'scope', requestDigest)).toThrow();
        expect(() => requirePreview(token, 'key', 'other', requestDigest)).toThrow();
        expect(() => requirePreview(token, 'key', 'scope', digest('other'))).toThrow();
        expect(() => requirePreview([token], 'key', 'scope', requestDigest)).toThrow();
        clock.mockReturnValue(now - 1);
        expect(check).toThrow();
        clock.mockReturnValue(now + 59_999);
        check();
        clock.mockReturnValue(now + 60_000);
        expect(check).toThrow();
        clock.mockReturnValue(now);
        process.env.EVER_WORKS_SI_PREVIEW_KEY = randomBytes(32).toString('base64url');
        expect(check).toThrow();
        delete process.env.EVER_WORKS_SI_PREVIEW_KEY;
        expect(check).toThrow();
        expect(() => previewProof('key', 'scope', requestDigest)).toThrow();
    } finally {
        clock.mockRestore();
    }
});

it('issues a read-only key by default, prevents escalation and refuses stale disconnects', async () => {
    const { db, keys, binding, permission, api, source } = await setup();
    try {
        expect(await keys.status(org, tenant)).toEqual({ state: 'none' });
        const admin = new FeedConnectionController({} as never, keys, {
            ensureRoleAdmin: async () => ({ tenantId: tenant }),
        } as never);
        const actor = { userId: owner } as AuthenticatedUser;
        permission.si_act_works = [];
        await expect(admin.connect(org, actor, { binding, allowIdeas: true })).rejects.toThrow();
        const handoff = await admin.connect(org, actor, { binding });
        const pending = await admin.status(org, actor);
        expect(pending).toEqual({
            state: 'pending',
            revision: handoff.revision,
            allowIdeas: false,
        });
        await expect(keys.status(org, randomUUID())).rejects.toThrow();
        permission.si_act_works = ['act.ideas'];
        const signature = sign(
            null,
            Buffer.from(JSON.stringify(['ever-works/si-redeem/v1', org, link, handoff.code])),
            receiver.privateKey,
        );
        const { keyId } = await keys.redeem({
            organizationId: org,
            code: handoff.code,
            signature: signature.toString('base64url'),
        });
        const scope = await admin.status(org, actor);
        expect(scope.state).toBe('connected');
        expect(scope.revision).not.toBe(handoff.revision);
        await expect(admin.revoke(org, actor, { revision: handoff.revision })).rejects.toThrow();
        expect((await db.getRepository(ApiKey).findOneByOrFail({ id: keyId })).scopes).toEqual([
            'works:read',
        ]);
        await expect(keys.check(principal(keyId))).rejects.toThrow();
        const read = user(keyId);
        read.integration!.scopes = ['works:read'];
        await expect(api.catalog(read)).resolves.toMatchObject({ text: current.text });
        await expect(
            api.propose(
                read,
                request,
                { dryRun: 'true' },
                {},
                { status: jest.fn(), setHeader: jest.fn() },
            ),
        ).rejects.toThrow();
        source.release = 'deleted';
        permission.si_feed_works = [];
        expect(scope.revision).toBeDefined();
        await admin.revoke(org, actor, { revision: scope.revision! });
        expect(await admin.status(org, actor)).toEqual({ state: 'none' });
        expect((await db.getRepository(ApiKey).findOneByOrFail({ id: keyId })).isActive).toBe(
            false,
        );
    } finally {
        await db.destroy();
    }
});

it('cancels a pending handoff even if permission lookup stops working', async () => {
    const { db, keys, issue, grants } = await setup();
    try {
        const handoff = await issue();
        const pending = await keys.status(org, tenant);
        expect(pending.state).toBe('pending');
        grants.current.mockRejectedValue(new Error('Unavailable'));
        await keys.revoke(org, tenant, pending.revision!);
        await expect(keys.redeem(handoff)).rejects.toThrow();
        expect(await keys.status(org, tenant)).toEqual({ state: 'none' });
        expect(await db.getRepository(ApiKey).count()).toBe(0);
    } finally {
        await db.destroy();
    }
});
