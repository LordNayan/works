import { createHash } from 'node:crypto';
import { In, LessThan, type DataSource } from 'typeorm';
import { DomainEventKnowledgeFloor } from '../entities/domain-event-knowledge-floor.entity';
import type { DomainEvent } from '../entities/domain-event.entity';

export const KB_WITHDRAWALS = ['kb.document.deleted', 'kb.document.archived'];

/** Hash the whole scope. Nothing in this table grants access or contains event text. */
export function knowledgeKey(
    tenant: string | null | undefined,
    organization: string,
    document: string,
) {
    return createHash('sha256')
        .update(
            JSON.stringify(['kb_document', tenant ?? null, organization, document.toLowerCase()]),
        )
        .digest('hex');
}

type Metadata = Pick<
    DomainEvent,
    | 'aggregateType'
    | 'aggregateId'
    | 'tenantId'
    | 'organizationId'
    | 'type'
    | 'visibility'
    | 'aggregateVersion'
>;

function retentionFloors(events: Metadata[]) {
    const required = new Map<string, number>();
    for (const event of events) {
        if (event.aggregateType !== 'kb_document' || !event.organizationId) continue;
        const key = knowledgeKey(event.tenantId, event.organizationId, event.aggregateId);
        const denied = event.visibility === 'private' || KB_WITHDRAWALS.includes(event.type);
        const n = event.aggregateVersion;
        const minimum =
            Number.isSafeInteger(n) && n > 0 && n <= 2147483647
                ? n + Number(denied)
                : Number.MAX_SAFE_INTEGER;
        required.set(key, Math.max(required.get(key) ?? 0, minimum));
    }
    return required;
}

function pendingAdvances(batch: [string, number][], previous: Map<string, number>) {
    const advance = new Map<number, string[]>();
    for (const [key, minimum] of batch) {
        const value = previous.get(key);
        if (value === undefined || !Number.isSafeInteger(value) || value < 1)
            throw new Error('Missing knowledge retention floor');
        if (value >= minimum) continue;
        const group = advance.get(minimum) ?? [];
        group.push(key);
        advance.set(minimum, group);
    }
    return advance;
}

/**
 * Compact only events about to leave the feed. A denial at N requires a live
 * version strictly greater than N. An ordinary change at N requires at least N.
 * Commit before removal. A retry or a second relay can only raise a floor.
 */
export async function retainKnowledgeFloors(db: DataSource, events: Metadata[]) {
    const required = retentionFloors(events);
    const items = [...required].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    // Keep parameters bounded on all supported drivers. A partial write is
    // conservative. Failure leaves the original events for the next sweep.
    for (let i = 0; i < items.length; i += 200) {
        const batch = items.slice(i, i + 200);
        const repo = db.getRepository(DomainEventKnowledgeFloor);
        await repo
            .createQueryBuilder()
            .insert()
            .values(
                batch.map(([scopeHash, minimum]) => ({
                    scopeHash,
                    minimumVersion: String(minimum),
                })),
            )
            .orIgnore()
            .execute();
        const keys = batch.map(([key]) => key);
        const existing = await repo.findBy({ scopeHash: In(keys) });
        const previous = new Map(
            existing.map((row) => [row.scopeHash, Number(row.minimumVersion)]),
        );
        const advance = pendingAdvances(batch, previous);
        for (const [minimum, ids] of advance) {
            await repo.update(
                { scopeHash: In(ids), minimumVersion: LessThan(String(minimum)) },
                { minimumVersion: String(minimum) },
            );
        }
        // Even a driver reporting a successful no-op must not let the only
        // surviving withdrawal evidence disappear.
        if (advance.size) {
            const saved = await repo.findBy({ scopeHash: In(keys) });
            const confirmed = new Map(
                saved.map((row) => [row.scopeHash, Number(row.minimumVersion)]),
            );
            if (
                !batch.every(
                    ([key, min]) =>
                        Number.isSafeInteger(confirmed.get(key)) &&
                        (confirmed.get(key) ?? 0) >= min,
                )
            ) {
                throw new Error('Unconfirmed knowledge retention floor');
            }
        }
    }
}
