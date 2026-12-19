import { createHash, createPublicKey, verify } from 'node:crypto';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EverConnectLink, OrganizationMember } from '@ever-works/agent/entities';
import { WorkSiService } from '@ever-works/agent/services';
import { IntegrationHttpException } from '../../auth/integration/integration-http.exception';
import { OrganizationMembershipService } from '../../organizations/organization-membership.service';
import { EverConnectService } from '../ever-connect.service';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const refused = () =>
    new IntegrationHttpException(
        403,
        'consent_missing',
        'Connection or approval is no longer active.',
    );
const unavailable = () =>
    new IntegrationHttpException(
        503,
        'consent_unavailable',
        'Current connection permission is unavailable.',
    );
export const identifier = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

export function signed(key: string, data: string, signature: string): boolean {
    if (
        typeof key !== 'string' ||
        typeof signature !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(key) ||
        !/^[A-Za-z0-9_-]{86}$/.test(signature)
    )
        return false;
    const bytes = Buffer.from(signature, 'base64url');
    if (
        bytes.toString('base64url') !== signature ||
        Buffer.from(key, 'base64url').toString('base64url') !== key
    )
        return false;
    try {
        return verify(
            null,
            Buffer.from(data),
            createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: key } }),
            bytes,
        );
    } catch {
        return false;
    }
}

export type FeedGrant = {
    purpose: 'ever-works/si-feed/v1';
    tenantId: string;
    organizationId: string;
    link: string;
    everOrgId: string;
    memberId: string;
    receiverKey: string;
    approvalId: string;
    source: { workId: string; itemSlug: string; release: string; digest: string };
    issuedAt: number;
    expiresAt: number;
    si_feed_works: string[];
    si_act_works: string[];
    idea?: { requestId: string; memberId: string; digest: string };
};

/** The connector owns the projection. No cached or unsigned fallback, even during rotation. */
function freshGrant(grant: FeedGrant) {
    return !(
        !Number.isSafeInteger(grant.issuedAt) ||
        !Number.isSafeInteger(grant.expiresAt) ||
        grant.expiresAt <= grant.issuedAt ||
        grant.expiresAt - grant.issuedAt > 5000 ||
        grant.issuedAt > Date.now() ||
        grant.expiresAt <= Date.now()
    );
}

function requireSource(grant: FeedGrant) {
    if (
        !grant.si_feed_works.includes('dt.projects') ||
        !identifier(grant.source?.workId) ||
        !identifier(grant.source.itemSlug) ||
        typeof grant.source.release !== 'string' ||
        !grant.source.release ||
        typeof grant.source.digest !== 'string'
    )
        throw refused();
}

export abstract class FeedPermissions {
    abstract current(org: string): Promise<FeedGrant>;
}

@Injectable()
export class SignedFeedPermissions implements FeedPermissions {
    private readonly folder = process.env.EVER_WORKS_SI_FEED_DIRECTORY;
    private readonly authority = process.env.EVER_WORKS_SI_FEED_AUTHORITY;
    private acceptsReceiver(key: unknown) {
        return typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key) && key !== this.authority;
    }

    private async read(org: string): Promise<FeedGrant> {
        if (!this.folder || !isAbsolute(this.folder) || !this.authority) throw unavailable();
        let grant: FeedGrant;
        try {
            const file = await open(join(this.folder, digest(org) + '.json'), 'r');
            try {
                const stat = await file.stat();
                if (!stat.isFile() || stat.size > 16384) throw unavailable();
                const bytes = Buffer.alloc(16385);
                const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
                if (bytesRead !== stat.size) throw unavailable();
                const { payload, signature } = JSON.parse(
                    bytes.subarray(0, bytesRead).toString('utf8'),
                );
                if (typeof payload !== 'string' || !signed(this.authority, payload, signature))
                    throw unavailable();
                grant = JSON.parse(payload);
            } finally {
                await file.close();
            }
            return grant;
        } catch {
            throw unavailable();
        }
    }

    async current(org: string): Promise<FeedGrant> {
        let grant: FeedGrant;
        try {
            grant = await this.read(org);
            if (
                grant.purpose !== 'ever-works/si-feed/v1' ||
                grant.organizationId !== org ||
                ![
                    grant.tenantId,
                    org,
                    grant.memberId,
                    grant.link,
                    grant.everOrgId,
                    grant.approvalId,
                ].every(identifier) ||
                !freshGrant(grant) ||
                !this.acceptsReceiver(grant.receiverKey) ||
                !Array.isArray(grant.si_feed_works) ||
                !Array.isArray(grant.si_act_works)
            )
                throw unavailable();
        } catch {
            throw unavailable();
        }
        requireSource(grant);
        return grant;
    }
}

export interface CheckedFeed {
    grant: FeedGrant;
    valid: () => boolean;
    binding: string;
    text: string;
    owner: string;
}

/** Never accept selection, roles, destinations or member mapping from an integration request. */
@Injectable()
export class FeedAccess {
    constructor(
        private readonly grants: FeedPermissions,
        private readonly db: DataSource,
        private readonly membership: OrganizationMembershipService,
        private readonly connect: EverConnectService,
        private readonly works: WorkSiService,
    ) {}

    private async membershipBinding(org: string, owner: string, g: FeedGrant) {
        const { tenantId } = await this.membership.ensureRoleAdmin(org, owner);
        if (
            !tenantId ||
            tenantId !== g.tenantId ||
            g.organizationId !== org ||
            (await this.connect.status()).status !== 'active'
        )
            throw refused();
        const [links, member] = await Promise.all([
            this.db
                .getRepository(EverConnectLink)
                .find({ where: { tenantId, organizationId: org, status: 'active' }, take: 2 }),
            this.db
                .getRepository(OrganizationMember)
                .findOneBy({ tenantId, organizationId: org, userId: owner }),
        ]);
        if (
            !member ||
            member.id !== g.memberId ||
            links.length !== 1 ||
            links[0].platformLinkId !== g.link ||
            links[0].everOrgId !== g.everOrgId
        )
            throw refused();
        return { tenantId, member, links };
    }

    private async source(
        g: FeedGrant,
        org: string,
        tenantId: string,
        owner: string,
        valid: () => boolean,
    ) {
        const { workId, itemSlug, release } = g.source;
        const record = await this.works.catalogItem(workId, itemSlug, org, tenantId, owner);
        if (
            record.release !== release ||
            digest(record.text) !== g.source.digest ||
            !record.text.trim() ||
            record.text.length > 2000 ||
            !valid()
        )
            throw refused();
        return record;
    }

    async check(org: string, owner: string): Promise<CheckedFeed> {
        const started = performance.now();
        const wall = Date.now();
        const g = await this.grants.current(org);
        const valid = () =>
            g.issuedAt <= Date.now() &&
            Math.max(Date.now(), wall + performance.now() - started) < g.expiresAt;
        if (!g.si_feed_works.includes('dt.projects') || !valid()) throw refused();
        const { tenantId, member, links } = await this.membershipBinding(org, owner, g);
        const record = await this.source(g, org, tenantId, owner, valid);
        const { workId, itemSlug, release } = g.source;
        const binding = digest(
            JSON.stringify([
                tenantId,
                org,
                owner,
                member.id,
                links[0].id,
                g.link,
                g.everOrgId,
                g.approvalId,
                g.receiverKey,
                workId,
                itemSlug,
                release,
                g.source.digest,
            ]),
        );
        // The source read can take longer than a permission update. Fail closed even
        // when the new snapshot differs only by removing its action consent.
        const current = await this.grants.current(org);
        // The validity interval is checked independently. Compare every authority field,
        // including new fields added to the grant in the future.
        const authority = (entry: FeedGrant) =>
            JSON.stringify({ ...entry, issuedAt: 0, expiresAt: 0 });
        if (
            !valid() ||
            current.expiresAt <= Date.now() ||
            current.issuedAt > Date.now() ||
            authority(current) !== authority(g)
        )
            throw refused();
        return { grant: g, binding, text: record.text, owner, valid };
    }
}
