import { open } from 'node:fs/promises';
import { IntegrationIdempotencyKey } from '@ever-works/agent/entities';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { DataSource, EntitySchema, type EntityManager } from 'typeorm';
import { ApiKey, EverConnectLink, OrganizationMember } from '@ever-works/agent/entities';
import {
    WorkProposal,
    WorkProposalRepository,
    WorkProposalService,
} from '@ever-works/agent/user-research';
import { LimitEverSiIdeas1798360005000 } from '../../src/migrations/1798360005000-LimitEverSiIdeas';
import { CreateEverSiFeed1798360004000 } from '../../src/migrations/1798360004000-CreateEverSiFeed';
import { SI_FEED_SCOPES } from '../../src/auth/integration/si-feed-policy';
import type { AuthenticatedUser, IntegrationPrincipal } from '../../src/auth/types/auth.types';
import { FeedAccess, digest, type FeedGrant } from '../../src/ever-connect/si-feed/access';
import { FeedKeys } from '../../src/ever-connect/si-feed/keys';
import { SiFeedController } from '../../src/ever-connect/si-feed/feed.controller';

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

export {
    receiver,
    org,
    tenant,
    link,
    member,
    owner,
    current,
    request,
    requestDigest,
    grant,
    principal,
    user,
    setup,
};

export function signedPermissionFixture() {
    const signer = generateKeyPairSync('ed25519');
    const key = signer.publicKey.export({ format: 'jwk' }).x!;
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
    return { key, supply };
}
