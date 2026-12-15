import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { CompanyIdentity } from './company-si.client';

export type CompanyFeed = {
    workId: string;
    itemSlug: string;
    tokenEnv: string;
    roles: string[];
};
export type CatalogRecord = { release: string; text: string };
export type ReadCatalog = (workId: string, slug: string) => Promise<CatalogRecord>;
interface Confirmation {
    action: 'share' | 'withdraw';
    revision: number;
    proof: string;
}
const unavailable = () => new NotFoundException('No reviewed Company SI feed for this link.');
const stale = () => new ConflictException('Review the current source and audience before sending.');

function confirmation(input: unknown): Confirmation {
    if (!input || typeof input !== 'object' || Object.keys(input).length !== 3) throw stale();
    const row = input as Confirmation;
    if (
        !['share', 'withdraw'].includes(row.action) ||
        !Number.isSafeInteger(row.revision) ||
        typeof row.proof !== 'string' ||
        row.proof.length !== 64
    )
        throw stale();
    if (row.revision > Date.now() || Date.now() - row.revision > 300000) throw stale();
    return row;
}

function checkRoles(roles: string[]) {
    if (
        !Array.isArray(roles) ||
        !roles.length ||
        roles.length > 16 ||
        !roles.every((role) => typeof role === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(role))
    )
        throw unavailable();
}

function checkProof(record: CatalogRecord | null, proof: string, expected: string) {
    if (
        !/^[a-f0-9]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(expected))
    )
        throw stale();
    if (record && (!record.text.trim() || record.text.length > 2000))
        throw new BadRequestException('Invalid catalog summary.');
}

/** One operator-approved item, its current public projection, and a separate source-only credential. */
export class CompanyCatalog {
    private readonly key: string;
    private readonly recordId: string;
    constructor(
        private readonly identity: CompanyIdentity,
        private readonly grant: CompanyFeed,
        env: NodeJS.ProcessEnv,
        private readonly load: ReadCatalog,
        private readonly send: (token: string, body: object) => Promise<void>,
    ) {
        if (
            !grant ||
            !/^[a-zA-Z0-9_-]{1,128}$/.test(grant.workId) ||
            !/^[a-zA-Z0-9_-]{1,120}$/.test(grant.itemSlug) ||
            !/^EVER_COMPANY_SI_FEED_[A-Z0-9_]+$/.test(grant.tokenEnv)
        )
            throw unavailable();
        checkRoles(grant.roles);
        this.key = env[grant.tokenEnv] ?? '';
        if (this.key.length < 32) throw unavailable();
        this.recordId = createHash('sha256')
            .update(JSON.stringify([identity.link, grant.workId, grant.itemSlug]))
            .digest('hex');
    }

    private tag(action: string, revision: number, record: CatalogRecord | null) {
        return createHmac('sha256', this.key)
            .update(
                JSON.stringify([
                    'works:catalog:v1',
                    this.identity,
                    this.recordId,
                    action,
                    revision,
                    this.grant.roles,
                    record,
                ]),
            )
            .digest('hex');
    }

    async preview(withdraw: boolean) {
        const { workId, itemSlug, roles } = this.grant;
        const record = withdraw ? null : await this.load(workId, itemSlug);
        const revision = Date.now();
        const action = withdraw ? ('withdraw' as const) : ('share' as const);
        return {
            action,
            revision,
            workId,
            itemSlug,
            roles,
            text: record?.text ?? null,
            proof: this.tag(action, revision, record),
        };
    }

    private async deliver(revision: number, text: string | null) {
        const observed = Math.floor(revision / 1000);
        await this.send(this.key, {
            source: 'works',
            kind: 'catalog',
            record_id: this.recordId,
            revision,
            observed_at: observed,
            expires_at: observed + 3600,
            roles: this.grant.roles,
            text,
        });
    }

    async apply(input: unknown, recheck: () => Promise<void>) {
        const { action, revision, proof } = confirmation(input);
        const { workId, itemSlug } = this.grant;
        const record = action === 'share' ? await this.load(workId, itemSlug) : null;
        const expected = this.tag(action, revision, record);
        checkProof(record, proof, expected);
        await recheck();
        await this.deliver(revision, record?.text ?? null);
        try {
            await recheck();
            if (
                record &&
                this.tag(action, revision, await this.load(workId, itemSlug)) !== expected
            )
                throw stale();
        } catch (error) {
            if (record) await this.deliver(Math.max(revision + 1, Date.now()), null);
            throw error;
        }
        return { action, revision };
    }
}
