import type { WorkKnowledgeDocument } from '../entities/work-knowledge-document.entity';
import type { Binding } from './bindings';
import type { WorkSiSource } from '@ever-works/contracts';

export interface KnowledgeGrant {
    documentId: string;
    itemSlug: string;
    revision: number;
    expiresAt: number;
    audience: 'public';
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
                Number.isSafeInteger(row.revision) &&
                row.revision > 0 &&
                Number.isSafeInteger(row.expiresAt) &&
                row.expiresAt > 0,
        ) &&
        new Set(value.map((row) => row.itemSlug)).size === value.length &&
        new Set(value.map((row) => row.documentId)).size === value.length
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
>;

function belongsToWork(row: KnowledgeRow, binding: Binding) {
    return (
        row.workId === binding.workId &&
        (row.tenantId ?? null) === binding.tenantId &&
        row.organizationId == null
    );
}

/** Export only explicitly released summaries. Never inherit sibling or organization documents. */
export function publicSummaries(binding: Binding, rows: KnowledgeRow[], now = Date.now()) {
    return (binding.knowledge ?? []).flatMap((grant) => {
        const row = rows.find((item) => item.id === grant.documentId);
        if (
            !row ||
            !belongsToWork(row, binding) ||
            row.status !== 'active' ||
            row.archivedAt ||
            row.revision !== grant.revision ||
            grant.expiresAt * 1000 <= now ||
            !row.description?.trim()
        )
            return [];
        const text = row.description.trim().slice(0, 600);
        if (/[\r\n<>]|[\w.+-]+@[\w.-]+|bearer\s|-----BEGIN /i.test(text)) return [];
        return [{ slug: grant.itemSlug, text }];
    });
}

export function withSummaries(
    sources: WorkSiSource[],
    summaries: ReturnType<typeof publicSummaries>,
) {
    return sources.map((source) => {
        const summary = summaries.find((row) => row.slug === source.slug);
        return summary
            ? { ...source, description: source.description.slice(0, 600) + ' · ' + summary.text }
            : source;
    });
}
