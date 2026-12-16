import { plainPublicText } from './public-text';
import type { WorkKnowledgeDocument } from '../entities/work-knowledge-document.entity';
import type { Binding } from './bindings';
import type { WorkSiSource } from '@ever-works/contracts';

export interface KnowledgeGrant {
    documentId: string;
    itemSlug: string;
    revision: number;
    expiresAt: number;
    audience: 'public';
    correctedAt?: number;
}

function validGrantTimes(row: KnowledgeGrant) {
    return (
        Number.isSafeInteger(row.revision) &&
        row.revision > 0 &&
        Number.isSafeInteger(row.expiresAt) &&
        row.expiresAt > 0 &&
        (row.correctedAt === undefined ||
            (Number.isSafeInteger(row.correctedAt) &&
                row.correctedAt > 0 &&
                row.correctedAt < row.expiresAt))
    );
}
export function validKnowledge(value: unknown): value is KnowledgeGrant[] {
    return (
        Array.isArray(value) &&
        value.length <= 50 &&
        value.every(
            (row) =>
                row &&
                row.audience === 'public' &&
                typeof row.documentId === 'string' &&
                /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.documentId) &&
                typeof row.itemSlug === 'string' &&
                /^[a-zA-Z0-9_-]{1,120}$/.test(row.itemSlug) &&
                validGrantTimes(row),
        ) &&
        new Set(value.map((row) => row.itemSlug)).size === value.length &&
        new Set(value.map((row) => row.documentId.toLowerCase())).size === value.length
    );
}

export type KnowledgeRow = Pick<
    WorkKnowledgeDocument,
    | 'id'
    | 'workId'
    | 'tenantId'
    | 'organizationId'
    | 'status'
    | 'archivedAt'
    | 'description'
    | 'revision'
    | 'version'
    | 'reviewState'
    | 'locked'
    | 'lockMode'
    | 'language'
    | 'kbDocumentClass'
    | 'decision'
    | 'consolidation'
>;

function belongsToWork(row: KnowledgeRow, binding: Binding) {
    return (
        row.workId === binding.workId &&
        (row.tenantId ?? null) === binding.tenantId &&
        row.organizationId == null
    );
}

function currentDecision(row: KnowledgeRow) {
    if (row.kbDocumentClass === 'decision' || row.decision != null) {
        if (
            row.decision?.status !== 'accepted' ||
            row.decision.supersededByDocId != null ||
            row.decision.supersededBySlug != null
        )
            return false;
    }
    return true;
}

function eligible(row: KnowledgeRow) {
    // Older, human-authored rows predate reviewState. A decision needs an explicit acceptance.
    if (!Number.isSafeInteger(row.version) || row.version < 1) return false;
    if (row.reviewState != null && row.reviewState !== 'accepted') return false;
    if (!currentDecision(row)) return false;
    return (
        row.consolidation == null ||
        (row.consolidation.state === 'promoted' && row.consolidation.supersededById == null)
    );
}

/** Export only explicitly released summaries. Never inherit sibling or organization documents. */
function matchesPublishedRevision(
    row: KnowledgeRow,
    binding: Binding,
    grant: KnowledgeGrant,
    now: number,
) {
    return (
        belongsToWork(row, binding) &&
        eligible(row) &&
        row.status === 'active' &&
        !row.archivedAt &&
        row.revision === grant.revision &&
        grant.expiresAt * 1000 > now &&
        (grant.correctedAt === undefined || grant.correctedAt * 1000 <= now)
    );
}
export function publicSummaries(binding: Binding, rows: KnowledgeRow[], now = Date.now()) {
    return (binding.knowledge ?? []).flatMap((grant) => {
        const row = rows.find((item) => item.id.toLowerCase() === grant.documentId.toLowerCase());
        if (!row || !matchesPublishedRevision(row, binding, grant, now) || !row.description?.trim())
            return [];
        const value = row.description.trim();
        if (!plainPublicText(value) || /[\r\n]/.test(value)) return [];
        const correctedAt = grant.correctedAt;
        if (correctedAt && value.length > 600) return [];
        return [
            {
                slug: grant.itemSlug,
                version: row.version,
                text: value.slice(0, 600),
                ...(correctedAt ? { correctedAt } : {}),
            },
        ];
    });
}

export function withSummaries(
    sources: WorkSiSource[],
    summaries: ReturnType<typeof publicSummaries>,
    grants: KnowledgeGrant[] = [],
) {
    const required = new Set(
        grants.filter((grant) => grant.correctedAt).map((grant) => grant.itemSlug),
    );
    const bySlug = new Map(summaries.map((row) => [row.slug, row]));
    return sources.flatMap((source) => {
        const summary = bySlug.get(source.slug);
        // A missing, future, revoked or expired correction must not resurrect stale facts.
        if (required.has(source.slug) && !summary?.correctedAt) return [];
        if (!summary) return [source];
        return [
            {
                ...source,
                description: summary.correctedAt
                    ? summary.text
                    : source.description.slice(0, 600) + ' · ' + summary.text,
            },
        ];
    });
}
