import { randomBytes, randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ApiKey } from '@ever-works/agent/entities';
import {
    INTEGRATION_API_KEY_KIND,
    INTEGRATION_KEY_PREFIX,
    INTEGRATION_KEYS_MAX_PER_TENANT,
} from '@ever-works/contracts';
import { DataSource, EntityManager, IsNull, MoreThan } from 'typeorm';
import { SI_FEED_SCOPES, SI_READ_SCOPES } from '../../auth/integration/si-feed-policy';
import type { IntegrationPrincipal } from '../../auth/types/auth.types';
import { digest, FeedAccess, identifier, refused, signed } from './access';

const HANDOFF = 'ever_si_handoff_codes';
type Link = {
    id: string;
    org: string;
    tenant: string;
    slot: string | null;
    api_key_id: string | null;
    owner_id: string;
    binding: string;
    permission: 'read' | 'ideas';
    code_hash: string;
    expires: string;
    redeemed: string | null;
};
const revisionOf = (id: string, key: string | null) =>
    digest(JSON.stringify(['ever-works/si-connection/v1', id, key]));
const scopesFor = (row: Link) => {
    if (row.permission === 'read') return SI_READ_SCOPES;
    if (row.permission === 'ideas') return SI_FEED_SCOPES;
    throw refused();
};
const occupied = () =>
    new ConflictException('An active connection or pending exchange already exists.');
const missing = () => new NotFoundException('Connection unavailable.');
const slot = (org: string) => digest('ever-works/si-slot/v1/' + org);

function redemption(input: unknown) {
    if (!input || typeof input !== 'object' || Object.keys(input).length !== 3) throw missing();
    const { organizationId: org, code, signature } = input as Record<string, unknown>;
    if (
        !identifier(org) ||
        typeof code !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(code) ||
        typeof signature !== 'string'
    )
        throw missing();
    return { org, code, signature };
}

function principalOrg(principal: IntegrationPrincipal) {
    const [org] = principal.allowedOrganizationIds;
    if (
        !org ||
        principal.allowedOrganizationIds.length !== 1 ||
        principal.integrationKind !== 'ever-si' ||
        principal.actAsUserId
    )
        throw refused();
    return org;
}

function current(manager: EntityManager, org: string) {
    return manager
        .createQueryBuilder()
        .select('h.*')
        .from(HANDOFF, 'h')
        .where('h.slot = :slot', { slot: slot(org) })
        .getRawOne<Link>();
}

async function release(manager: EntityManager, row: Link) {
    const retired = await manager
        .createQueryBuilder()
        .update(HANDOFF)
        .set({ slot: null })
        .where('id = :id AND slot = :slot', { id: row.id, slot: row.slot })
        .andWhere(row.api_key_id ? 'api_key_id = :keyId' : 'api_key_id IS NULL', {
            keyId: row.api_key_id,
        })
        .execute();
    if (retired.affected !== 1) throw occupied();
}

// TypeORM shares one query runner on SQLite. An overlapping BEGIN can roll back
// the previous caller. Database uniqueness and conditional updates still arbitrate
// all claims, including between instances on a pooled database.
const pending = new WeakMap<DataSource, Promise<void>>();
async function feedWrite<T>(db: DataSource, work: () => Promise<T>): Promise<T> {
    if (db.options.type !== 'better-sqlite3' && db.options.type !== 'sqlite') return work();
    const previous = pending.get(db) ?? Promise.resolve();
    const result = previous.then(work);
    const settled = result.then(
        () => {},
        () => {},
    );
    pending.set(db, settled);
    try {
        return await result;
    } finally {
        if (pending.get(db) === settled) pending.delete(db);
    }
}

@Injectable()
export class FeedKeys {
    constructor(
        private readonly db: DataSource,
        private readonly access: FeedAccess,
    ) {}

    write<T>(work: () => Promise<T>) {
        return feedWrite(this.db, work);
    }

    private transaction(work: (manager: EntityManager) => Promise<void>) {
        return this.write(() => this.db.transaction(work));
    }

    async status(org: string, tenant: string) {
        const row = await current(this.db.manager, org);
        if (!row) return { state: 'none' as const };
        if (row.tenant !== tenant) throw missing();
        if (!row.api_key_id && Number(row.expires) <= Date.now()) return { state: 'none' as const };
        return {
            state: row.api_key_id ? ('connected' as const) : ('pending' as const),
            revision: revisionOf(row.id, row.api_key_id),
            allowIdeas: row.permission === 'ideas',
        };
    }

    async issue(org: string, owner: string, reviewedBinding: string, allowIdeas = false) {
        const { binding, grant, valid } = await this.access.check(org, owner);
        if (
            binding !== reviewedBinding ||
            typeof allowIdeas !== 'boolean' ||
            (allowIdeas && !grant.si_act_works.includes('act.ideas'))
        )
            throw refused();
        const handoffId = randomUUID();
        const code = randomBytes(32).toString('base64url');
        const expiresAt = Date.now() + 900000;
        await this.transaction(async (manager) => {
            const row = await current(manager, org);
            if (row) {
                if (row.api_key_id || Number(row.expires) > Date.now()) throw occupied();
                await release(manager, row);
            }
            if (!valid()) throw refused();
            try {
                await manager
                    .createQueryBuilder()
                    .insert()
                    .into(HANDOFF)
                    .values({
                        id: handoffId,
                        permission: allowIdeas ? 'ideas' : 'read',
                        org,
                        tenant: grant.tenantId,
                        slot: slot(org),
                        owner_id: owner,
                        code_hash: digest(code),
                        expires: String(expiresAt),
                        binding,
                    })
                    .execute();
            } catch (error) {
                if (isUniqueConflict(error)) throw occupied();
                throw error;
            }
        });
        return {
            code,
            expiresAt,
            organizationId: org,
            link: grant.link,
            revision: revisionOf(handoffId, null),
            allowIdeas,
        };
    }

    async redeem(input: unknown) {
        const { org, code, signature } = redemption(input);
        const row = await current(this.db.manager, org);
        if (
            !row ||
            row.code_hash !== digest(code) ||
            row.redeemed ||
            Number(row.expires) <= Date.now()
        )
            throw missing();
        const { binding, grant, valid } = await this.access.check(org, row.owner_id);
        const payload = JSON.stringify(['ever-works/si-redeem/v1', org, grant.link, code]);
        if (
            row.binding !== binding ||
            row.tenant !== grant.tenantId ||
            !signed(grant.receiverKey, payload, signature)
        )
            throw missing();
        const key = INTEGRATION_KEY_PREFIX + randomBytes(32).toString('hex');
        const id = randomUUID();
        await this.transaction(async (manager) => {
            const now = Date.now();
            if (Number(row.expires) <= now || !valid()) throw missing();
            const claim = await manager
                .createQueryBuilder()
                .update(HANDOFF)
                .set({ redeemed: String(now), api_key_id: id })
                .where('id = :id AND slot = :slot AND redeemed IS NULL AND code_hash = :hash', {
                    id: row.id,
                    slot: slot(org),
                    hash: digest(code),
                })
                .execute();
            if (claim.affected !== 1) throw missing();
            const keys = manager.getRepository(ApiKey);
            const filter = {
                tenantId: row.tenant,
                kind: INTEGRATION_API_KEY_KIND,
                isActive: true,
            } as const;
            const active = await keys.count({
                where: [
                    { ...filter, expiresAt: IsNull() },
                    { ...filter, expiresAt: MoreThan(new Date()) },
                ],
            });
            if (active >= INTEGRATION_KEYS_MAX_PER_TENANT) throw occupied();
            await keys.insert({
                id,
                name: 'Ever SI',
                userId: row.owner_id,
                tenantId: row.tenant,
                organizationId: null,
                organizationIds: [org],
                scopes: [...scopesFor(row)],
                kind: INTEGRATION_API_KEY_KIND,
                integrationKind: 'ever-si',
                hashedKey: digest(key),
                prefix: key.substring(0, 12),
                isActive: true,
            });
            if (!valid() || Number(row.expires) <= Date.now()) throw refused();
        });
        return { key, organizationId: org, keyId: id };
    }

    /** Available even when the projection, source or prior link is no longer present. */
    async revoke(org: string, tenant: string, revision?: string) {
        await this.transaction(async (manager) => {
            const row = await current(manager, org);
            if (!row) return;
            if (row.tenant !== tenant) throw missing();
            if (revision !== undefined && revisionOf(row.id, row.api_key_id) !== revision)
                throw new ConflictException('Connection changed. Review it again.');
            await release(manager, row);
            if (row.api_key_id) {
                await manager.getRepository(ApiKey).update(
                    {
                        id: row.api_key_id,
                        tenantId: tenant,
                        kind: INTEGRATION_API_KEY_KIND,
                        integrationKind: 'ever-si',
                    },
                    { isActive: false },
                );
            }
        });
        return { revoked: true };
    }

    private async checkKey(row: Link, org: string, principal: IntegrationPrincipal) {
        const scopes = scopesFor(row);
        const active = await this.db.getRepository(ApiKey).findOneBy({
            id: principal.keyId,
            tenantId: row.tenant,
            userId: row.owner_id,
            kind: INTEGRATION_API_KEY_KIND,
            integrationKind: 'ever-si',
            isActive: true,
        });
        if (
            !active ||
            active.organizationIds?.length !== 1 ||
            active.organizationIds[0] !== org ||
            (active.expiresAt && active.expiresAt.getTime() <= Date.now()) ||
            active.scopes?.length !== scopes.length ||
            principal.scopes.length !== scopes.length ||
            !scopes.every(
                (scope) => active.scopes?.includes(scope) && principal.scopes.includes(scope),
            )
        )
            throw refused();
    }

    async check(principal: IntegrationPrincipal) {
        const org = principalOrg(principal);
        const state = await this.access.check(org, principal.ownerUserId);
        const row = await current(this.db.manager, org);
        if (
            !row ||
            row.tenant !== principal.tenantId ||
            row.owner_id !== principal.ownerUserId ||
            row.api_key_id !== principal.keyId ||
            !row.redeemed ||
            row.binding !== state.binding
        )
            throw refused();
        await this.checkKey(row, org, principal);
        if (!state.valid()) throw refused();
        if (row.permission === 'read') {
            return { ...state, grant: { ...state.grant, si_act_works: [], idea: undefined } };
        }
        return state;
    }
}

export function isUniqueConflict(error: unknown): boolean {
    const code = (error as { driverError?: { code?: unknown } })?.driverError?.code;
    return [
        '23505',
        'ER_DUP_ENTRY',
        'SQLITE_CONSTRAINT_UNIQUE',
        'SQLITE_CONSTRAINT_PRIMARYKEY',
    ].includes(String(code));
}
