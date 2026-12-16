import { In, type DataSource } from 'typeorm';
import { knowledgeKey, KB_WITHDRAWALS } from '../domain-events/knowledge-retention';
import { DomainEventKnowledgeFloor } from '../entities/domain-event-knowledge-floor.entity';
import type { DomainEvent } from '../entities/domain-event.entity';
import { digest, type Binding } from './bindings';
import { publicSummaries, type KnowledgeRow } from './knowledge';

interface Watermark {
    document: string;
    latest: number | string;
    denied: number | string;
}

async function mergeRetained(
    db: DataSource,
    binding: Binding,
    rows: KnowledgeRow[],
    result: Map<string, Watermark>,
) {
    // Read retained metadata AFTER the outbox. Purge writes floors before
    // removal, so a concurrent reader sees the event or the retained floor.
    const keys = new Map(
        rows.map((row) => [knowledgeKey(binding.tenantId, binding.organizationId, row.id), row.id]),
    );
    const retained = await db
        .getRepository(DomainEventKnowledgeFloor)
        .findBy({ scopeHash: In([...keys.keys()]) });
    for (const entry of retained) {
        const document = keys.get(entry.scopeHash);
        if (!document) throw new Error('Unexpected knowledge scope');
        const prior = result.get(document);
        const minimum = Number(entry.minimumVersion);
        if (!Number.isSafeInteger(minimum) || minimum < 1)
            throw new Error('Invalid knowledge retention floor');
        result.set(document, {
            document,
            latest: Math.max(Number(prior?.latest ?? 0), minimum),
            denied: prior?.denied ?? 0,
        });
    }
}

/**
 * Read only the metadata of the existing KB outbox. Aggregate versions are
 * monotonic per document, unlike commit order or the delivery cursor. The
 * relay may still be offline. Ignore snapshots, bodies and integration actors.
 */
async function watermarks(db: DataSource, binding: Binding, rows: KnowledgeRow[]) {
    const result = new Map<string, Watermark>();
    // Personal Works have no organization event stream. The live document
    // and its explicit grant remain authoritative in every mode.
    if (!binding.organizationId || !rows.length) return result;
    const query = db
        .getRepository<DomainEvent>('DomainEvent')
        .createQueryBuilder('evt')
        .select('evt.aggregateId', 'document')
        .addSelect('MAX(evt.aggregateVersion)', 'latest')
        .addSelect(
            'MAX(CASE WHEN evt.type IN (:...withdrawals) OR evt.visibility = :privateVisibility THEN evt.aggregateVersion ELSE 0 END)',
            'denied',
        )
        .where('evt.aggregateType = :kind', { kind: 'kb_document' })
        .andWhere('evt.organizationId = :org', { org: binding.organizationId })
        .andWhere('evt.aggregateId IN (:...ids)', { ids: rows.map((row) => row.id) })
        .setParameters({
            withdrawals: KB_WITHDRAWALS,
            privateVisibility: 'private',
        })
        .groupBy('evt.aggregateId');
    if (binding.tenantId == null) query.andWhere('evt.tenantId IS NULL');
    else query.andWhere('evt.tenantId = :tenant', { tenant: binding.tenantId });
    for (const mark of await query.getRawMany<Watermark>()) result.set(mark.document, mark);
    await mergeRetained(db, binding, rows, result);
    return result;
}

export async function replayKnowledge(db: DataSource, binding: Binding, rows: KnowledgeRow[]) {
    const latest = await watermarks(db, binding, rows);
    const grants = new Map(binding.knowledge?.map((row) => [row.itemSlug, row]));
    const documents = new Map(rows.map((row) => [row.id.toLowerCase(), row]));
    return publicSummaries(binding, rows).flatMap((summary) => {
        const grant = grants.get(summary.slug)!;
        const row = documents.get(grant.documentId.toLowerCase())!;
        const event = latest.get(row.id);
        // Current live state is mandatory. A newer event or a same-version
        // tombstone is a veto, never an alternate source of publishable text.
        if (event && !(Number(event.latest) <= row.version && Number(event.denied) < row.version))
            return [];
        const source = digest(['kb.document', binding.workId, row.id]);
        const access = digest([
            // Pre-migration organization releases need a fresh review.
            binding.organizationId ? 'work-si-public-v2' : 'work-si-public-v1',
            binding.scope,
            source,
            row.version,
            row.status,
            row.reviewState ?? null,
            row.decision?.status ?? null,
            row.consolidation?.state ?? null,
            row.locked,
            row.lockMode ?? null,
            row.kbDocumentClass,
            row.language,
            grant.audience,
            grant.expiresAt,
        ]);
        // Kept inside the signed approval and release digest. Never spread a
        // receipt into the projected source, model context or public response.
        return [
            {
                ...summary,
                receipt: {
                    source,
                    revision: row.revision,
                    access,
                    content: digest(summary.text),
                },
            },
        ];
    });
}
