import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { isDirectoryChatEndpoint } from '@ever-works/contracts';
import {
    validWorkPolicy,
    type WorkPolicy,
    type WorkPayer,
} from '../model-routing/model-route-planner.rules';
import type { RetrievalMode } from './hybrid';
import type { Work } from '../entities/work.entity';
import { validKnowledge, type KnowledgeGrant } from './knowledge';

export type WorkScope = Pick<Work, 'id' | 'userId' | 'organizationId' | 'tenantId'>;
export interface Profile {
    id: string;
    label: string;
    gateway: string;
    tokenEnv: string;
    workPolicy: WorkPolicy;
}
export interface Binding {
    discoverable?: boolean;
    retrieval?: RetrievalMode;
    organizationId?: string | null;
    ownerId?: string;
    payer?: WorkPayer;
    tenantId: string | null;
    knowledge?: KnowledgeGrant[];
    workId: string;
    origin: string;
    endpoint: string;
    scope: string;
    profiles: Profile[];
    limit: number;
    evidenceTokenEnv?: string;
    globalTokenEnv?: string;
}
export type Settings = Pick<NodeJS.ProcessEnv, string>;
export const digest = (input: unknown) =>
    createHash('sha256').update(JSON.stringify(input)).digest('hex');

export function siteAssignments(raw?: string): Record<string, unknown>[] {
    try {
        const data: unknown = JSON.parse(raw ?? '[]');
        if (Array.isArray(data)) return data.filter((item) => item && typeof item === 'object');
    } catch {
        // Never log binding data or parse errors containing portions of the input.
    }
    return [];
}

export function matchesOwner(entry: Record<string, unknown>, work: WorkScope) {
    return (
        Boolean(work.id && work.userId) &&
        entry.workId === work.id &&
        entry.userId === work.userId &&
        (entry.organizationId ?? null) === (work.organizationId ?? null) &&
        (entry.tenantId ?? null) === (work.tenantId ?? null)
    );
}

function originOnly(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    try {
        const url = new URL(value);
        return (
            url.origin === value &&
            (url.protocol === 'https:' ||
                ((process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development') &&
                    url.protocol === 'http:' &&
                    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
        );
    } catch {
        return false;
    }
}

function validProfileLabel(label: unknown) {
    return typeof label === 'string' && label.length > 0 && label.length <= 100;
}
function isProfile(value: unknown): value is Profile {
    if (!value || typeof value !== 'object') return false;
    const { id, label, gateway, tokenEnv, workPolicy } = value as Profile;
    return (
        typeof id === 'string' &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(id) &&
        validProfileLabel(label) &&
        validWorkPolicy(workPolicy) &&
        originOnly(gateway) &&
        typeof tokenEnv === 'string' &&
        /^WORK_SI_TOKEN_[A-Z0-9_]+$/.test(tokenEnv)
    );
}

function positive(value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number {
    return (
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= maximum
    );
}
function approvedProfiles(profiles: unknown): profiles is Profile[] {
    return (
        Array.isArray(profiles) &&
        profiles.length > 0 &&
        profiles.every(isProfile) &&
        new Set(profiles.map((profile) => profile.id)).size === profiles.length
    );
}
function grantName(value: unknown, pattern: RegExp) {
    return typeof value === 'string' && pattern.test(value) ? value : undefined;
}

function visitorEndpoint(value: unknown): value is string {
    return isDirectoryChatEndpoint(value) && value.endsWith('/api/work-si/ask');
}

/** Operator approvals bind the verified directory origin to exactly one scope. */
export class SiteRegistry {
    private readonly entries: Record<string, unknown>[];
    readonly signingKey?: string;
    constructor(private readonly env: Settings = process.env) {
        this.entries =
            env.WORK_SI_ENABLED === 'true' ? siteAssignments(env.WORK_SI_PUBLIC_BINDINGS) : [];
        if (env.WORK_SI_ENABLED === 'true' && env.WORK_SI_PUBLIC_BINDINGS && !this.entries.length) {
            Logger.warn(
                'No usable Work SI bindings. Check the deployment configuration.',
                'WorkSi',
            );
        }
        const key = env.WORK_SI_SIGNING_KEY;
        if (key && key.length >= 32) this.signingKey = key;
    }

    workForOrigin(origin: string): string | undefined {
        if (!this.signingKey || !originOnly(origin)) return undefined;
        const matches = this.entries.filter((entry) => entry.origin === origin);
        if (matches.length !== 1 || typeof matches[0].workId !== 'string') return undefined;
        return matches[0].workId;
    }

    private entryFor(
        work: WorkScope,
    ): (Record<string, unknown> & { origin: string; endpoint: string }) | undefined {
        const entries = this.entries.filter((entry) => matchesOwner(entry, work));
        if (entries.length !== 1) return undefined;
        const { origin, endpoint } = entries[0];
        if (
            !originOnly(origin) ||
            this.workForOrigin(origin) !== work.id ||
            !visitorEndpoint(endpoint)
        )
            return undefined;
        return { ...entries[0], origin, endpoint };
    }

    resolve(work: WorkScope): Binding | undefined {
        const entry = this.entryFor(work);
        if (!entry) return undefined;
        const settings = deliverySettings(entry);
        if (!settings) return;
        const { origin, endpoint, evidenceTokenEnv, globalTokenEnv } = entry;
        const { profiles, limit, epoch, knowledge, retrieval, payer } = settings;
        const evidenceKey = grantName(evidenceTokenEnv, /^WORK_SI_EVIDENCE_[A-Z0-9_]+$/);
        const globalKey = grantName(globalTokenEnv, /^WORK_SI_GLOBAL_[A-Z0-9_]+$/);
        const discoverable = entry.discoverable === true;
        const scope = digest([
            work.id,
            work.userId,
            work.tenantId,
            work.organizationId,
            origin,
            endpoint,
            epoch,
            payer,
            profiles,
            limit,
            evidenceKey,
            globalKey,
            knowledge,
            ...(discoverable ? [`manifest-v1`] : []),
            ...(retrieval === 'hybrid' ? ['hybrid-v1'] : []),
        ]);
        return {
            workId: work.id,
            discoverable,
            retrieval,
            tenantId: work.tenantId ?? null,
            organizationId: work.organizationId ?? null,
            ownerId: work.userId,
            payer,
            knowledge,
            origin,
            endpoint,
            scope,
            profiles,
            limit,
            evidenceTokenEnv: evidenceKey,
            globalTokenEnv: globalKey,
        };
    }

    workForEvidence(authorization: string): string | undefined {
        if (
            typeof authorization !== 'string' ||
            authorization.length > 512 ||
            !authorization.startsWith('Bearer ')
        )
            return;
        const matches = this.entries.filter((row) => {
            const key = row.evidenceTokenEnv;
            if (typeof key !== 'string' || !/^WORK_SI_EVIDENCE_[A-Z0-9_]+$/.test(key)) return false;
            const value = this.env[key];
            return value && value.length >= 32 && digest(value) === digest(authorization.slice(7));
        });
        if (matches.length === 1 && typeof matches[0].workId === 'string') return matches[0].workId;
    }

    token(profile: Profile) {
        const value = this.env[profile.tokenEnv];
        return value && value.length >= 32 ? value : undefined;
    }
}

function matchesPayer(profiles: Profile[], payer: unknown): payer is WorkPayer {
    return (
        (payer === 'workspace' || payer === 'platform') &&
        profiles.every((profile) => profile.workPolicy.payer === payer)
    );
}
function deliverySettings(entry: Record<string, unknown>) {
    const { profiles, limit, epoch } = entry;
    if (!approvedProfiles(profiles) || !positive(limit, 1000000) || !positive(epoch))
        return undefined;
    const { knowledge = [], retrieval = 'lexical', payer } = entry;
    if (!matchesPayer(profiles, payer)) return undefined;
    if (retrieval !== 'lexical' && retrieval !== 'hybrid') return undefined;
    if (!validKnowledge(knowledge)) return undefined;

    return { profiles, limit, epoch, knowledge, retrieval, payer } as const;
}
