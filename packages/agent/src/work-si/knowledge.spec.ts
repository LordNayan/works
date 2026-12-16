import 'reflect-metadata';
import { DataSource, EntitySchema } from 'typeorm';
import { DomainEvent } from '../entities/domain-event.entity';
import { DomainEventKnowledgeFloor } from '../entities/domain-event-knowledge-floor.entity';
import { DomainEventRelayState } from '../entities/domain-event-relay-state.entity';
import { DomainEventRetentionService } from '../domain-events/domain-event-retention.service';
import { knowledgeKey } from '../domain-events/knowledge-retention';
import { WorkSiRelease } from '../entities/work-si-release.entity';
import { digest, type Binding } from './bindings';
import { ReleaseStore } from './store';
import { publicSummaries, validKnowledge, withSummaries, type KnowledgeRow } from './knowledge';

const grant = {
    documentId: 'c125d079-80d4-400a-a99d-9b99d41c2b72',
    itemSlug: 'clock',
    revision: 2,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    audience: 'public' as const,
};
const binding: Binding = {
    workId: 'demo',
    tenantId: 'tenant',
    scope: 'release',
    ownerId: 'owner',
    origin: 'https://demo.example.com',
    endpoint: '/api/work-si/ask',
    limit: 5,
    profiles: [],
    knowledge: [grant],
};
const row: KnowledgeRow = {
    id: grant.documentId,
    workId: 'demo',
    tenantId: 'tenant',
    organizationId: null,
    kbDocumentClass: 'glossary' as KnowledgeRow['kbDocumentClass'],
    version: 1,
    locked: false,
    language: 'en',
    revision: 2,
    status: 'active' as KnowledgeRow['status'],
    description: 'Exports CSV reports.',
    archivedAt: null,
};
const parent = new EntitySchema({
    name: 'Work',
    columns: {
        id: { type: String, primary: true },
        userId: { type: String },
        tenantId: { type: String, nullable: true },
        organizationId: { type: String, nullable: true },
    },
});
const model = {
    name: 'WorkKnowledgeDocument',
    columns: {
        id: { type: String, primary: true },
        workId: { type: String },
        tenantId: { type: String, nullable: true },
        organizationId: { type: String, nullable: true },
        revision: { type: Number },
        version: { type: Number, default: 1 },
        kbDocumentClass: { type: String },
        reviewState: { type: String, nullable: true },
        language: { type: String },
        locked: { type: Boolean },
        lockMode: { type: String, nullable: true },
        decision: { type: 'simple-json' as const, nullable: true },
        consolidation: { type: 'simple-json' as const, nullable: true },
        status: { type: String },
        description: { type: String },
        archivedAt: { type: Date, nullable: true },
    },
};

it('only admits explicitly reviewed, current summaries from this Work', () => {
    expect(validKnowledge([grant])).toBe(true);
    expect(validKnowledge([grant, grant])).toBe(false);
    expect(
        validKnowledge([
            grant,
            { ...grant, itemSlug: 'alias', documentId: grant.documentId.toUpperCase() },
        ]),
    ).toBe(false);
    expect(validKnowledge([{ ...grant, audience: 'company' }])).toBe(false);
    for (const delta of [
        { workId: 'sibling' },
        { tenantId: 'other' },
        { organizationId: 'org' },
        { archivedAt: new Date() },
        { revision: 3 },
        { description: 'internal@example.com' },
    ]) {
        expect(publicSummaries(binding, [{ ...row, ...delta }])).toEqual([]);
    }
    expect(publicSummaries(binding, [row], grant.expiresAt * 1000)).toEqual([]);
});

it('rejects proposed, superseded and malformed review states', () => {
    const accepted = { status: 'accepted' };
    const promoted = { state: 'promoted', reason: 'Reviewed', runAt: new Date().toISOString() };
    for (const delta of [
        { version: 0 },
        { version: 1.5 },
        { version: undefined },
        { reviewState: 'proposed' },
        { kbDocumentClass: 'decision' },
        { decision: { status: 'proposed' } },
        { decision: { status: 'archived' } },
        { decision: { status: 'superseded' } },
        { decision: { ...accepted, supersededByDocId: 'other' } },
        { consolidation: { ...promoted, state: 'superseded' } },
        { consolidation: { ...promoted, supersededById: 'other' } },
    ]) {
        expect(publicSummaries(binding, [{ ...row, ...delta } as KnowledgeRow])).toEqual([]);
    }
    const reviewed = {
        ...row,
        reviewState: 'accepted',
        kbDocumentClass: 'decision',
        decision: accepted,
        consolidation: promoted,
    } as KnowledgeRow;
    expect(publicSummaries(binding, [reviewed])).toHaveLength(1);
});

it.each([
    { revision: 3 },
    { version: 2 },
    { locked: true },
    { reviewState: 'proposed' as KnowledgeRow['reviewState'] },
])(
    'withdraws the signed projection on a KB change %j without exporting document metadata',
    async (change) => {
        const db = await new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            synchronize: true,
            entities: [WorkSiRelease, parent, new EntitySchema<KnowledgeRow>(model)],
        }).initialize();
        try {
            const docs = db.getRepository<KnowledgeRow>('WorkKnowledgeDocument');
            await db
                .getRepository('Work')
                .insert({ id: 'demo', userId: 'owner', tenantId: 'tenant' });
            await docs.insert(row);
            const store = new ReleaseStore(db);
            const summaries = await store.knowledge(binding);
            expect(summaries).toMatchObject([
                { slug: 'clock', text: row.description, version: 1, receipt: { revision: 2 } },
            ]);
            const sources = withSummaries(
                [{ slug: 'clock', title: 'Clock', description: 'Time tracker' }],
                summaries,
            );
            expect(sources[0].description).toBe('Time tracker · Exports CSV reports.');
            expect(sources[0]).not.toHaveProperty('version');
            expect(sources[0]).not.toHaveProperty('receipt');
            expect(JSON.stringify(sources)).not.toContain(grant.documentId);
            const key = 's'.repeat(40);
            await store.publish(binding, key, 0, {
                id: 'proof',
                scope: binding.scope,
                operation: 'op',
                approvedBy: 'owner',
                profile: 'q',
                deployment: 'd',
                activatedAt: new Date().toISOString(),
                sources,
                knowledgeDigest: digest(summaries),
            });
            expect((await store.read(binding, key)).release?.id).toBe('proof');
            await docs.update({ id: grant.documentId }, change);
            expect((await store.read(binding, key)).release).toBeUndefined();
        } finally {
            await db.destroy();
        }
    },
);

it('uses only an active approved correction and never revives the superseded text', () => {
    const corrected = { ...grant, correctedAt: 200, expiresAt: 400 };
    const mode = { ...binding, knowledge: [corrected] };
    const sources = [{ slug: 'clock', title: 'Clock', description: 'No exports.' }];
    const project = (time: number, rows = [row]) =>
        withSummaries(sources, publicSummaries(mode, rows, time * 1000), mode.knowledge);
    expect(validKnowledge([corrected])).toBe(true);
    for (const correctedAt of [-1, 0, 1.5, 400, 900]) {
        expect(validKnowledge([{ ...corrected, correctedAt }])).toBe(false);
    }
    expect(project(199)).toEqual([]);
    expect(project(200)).toEqual([{ ...sources[0], description: row.description }]);
    expect(project(400)).toEqual([]);
    expect(project(300, [])).toEqual([]);
    expect(project(300, [{ ...row, revision: 3 }])).toEqual([]);
    for (const description of ['https://private.example', 'ABC\u0000DEF', 'x'.repeat(601)]) {
        expect(project(300, [{ ...row, description }])).toEqual([]);
    }
});

it.each(
    [
        { type: 'kb.document.deleted', aggregateVersion: 4 },
        { type: 'kb.document.archived', aggregateVersion: 4 },
        { type: 'kb.document.updated', aggregateVersion: 4, visibility: 'private' },
        { type: 'kb.document.review_changed', aggregateVersion: 5 },
    ].flatMap((withdrawal) => [false, true].map((retained) => ({ withdrawal, retained }))),
)(
    'replays scoped outbox metadata and permanently withdraws on %j',
    async ({ withdrawal, retained }) => {
        const db = await new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            synchronize: true,
            entities: [
                WorkSiRelease,
                DomainEvent,
                DomainEventKnowledgeFloor,
                DomainEventRelayState,
                parent,
                new EntitySchema<KnowledgeRow>(model),
            ],
        }).initialize();
        try {
            const scope = { ...binding, organizationId: 'company' };
            const docs = db.getRepository<KnowledgeRow>('WorkKnowledgeDocument');
            const events = db.getRepository(DomainEvent);
            const retention = new DomainEventRetentionService(db);
            const purge = () => retention.purge(new Date('2026-10-01T12:00:00Z'), 30);
            await db.getRepository(DomainEventRelayState).insert({ id: 'relay' });
            const store = new ReleaseStore(db);
            const key = 'k'.repeat(40);
            let seq = 0;
            const emit = (change: Partial<DomainEvent>) =>
                events.insert({
                    id: 'evt_' + ++seq,
                    seq: retained ? seq : null,
                    dispatchedAt: retained ? new Date('2026-01-01T12:00:00Z') : null,
                    tenantId: binding.tenantId,
                    organizationId: scope.organizationId,
                    aggregateType: 'kb_document',
                    aggregateId: grant.documentId,
                    aggregateVersion: 4,
                    type: 'kb.document.updated',
                    version: 1,
                    actorType: 'system',
                    actorId: 'system',
                    changedFields: [],
                    data: { body: 'Private event snapshot' },
                    previous: {},
                    occurredAt: new Date(),
                    ...change,
                });
            await db.getRepository('Work').insert({
                id: 'demo',
                userId: 'owner',
                tenantId: 'tenant',
                organizationId: 'company',
            });
            await docs.insert({ ...row, version: 4, tenantId: null });
            for (const delta of [
                { ownerId: 'other' },
                { organizationId: null },
                { tenantId: null },
                { tenantId: 'other' },
            ]) {
                expect(await store.knowledge({ ...scope, ...delta })).toEqual([]);
            }
            await emit({});
            const accepted = await store.knowledge(scope);
            expect(accepted).toHaveLength(1);
            expect(JSON.stringify(accepted)).not.toContain('Private event snapshot');
            // Same-version replay and events from other scopes or older generations
            // cannot replace the authoritative row or contribute a second source.
            await emit({});
            await emit({ type: 'kb.document.archived', aggregateVersion: 3 });
            await emit({ ...withdrawal, organizationId: 'other' });
            await emit({ ...withdrawal, tenantId: 'other' });
            await emit({ ...withdrawal, aggregateType: 'kb_folder' });
            await emit({ ...withdrawal, aggregateId: 'sibling' });
            expect(await store.knowledge(scope)).toEqual(accepted);
            const sources = withSummaries(
                [{ slug: 'clock', title: 'Clock', description: 'Tracker' }],
                accepted,
            );
            await store.publish(scope, key, 0, {
                id: 'release',
                scope: scope.scope,
                operation: 'op',
                approvedBy: 'owner',
                profile: 'q',
                deployment: 'd',
                activatedAt: new Date().toISOString(),
                sources,
                knowledgeDigest: digest(accepted),
            });
            if (retained) {
                // Other organizations, tenants, aggregate kinds and older revisions
                // must have no effect when the entire visible feed is pruned.
                await purge();
                expect(await events.count()).toBe(0);
                expect(await new ReleaseStore(db).knowledge(scope)).toEqual(accepted);
                expect((await store.read(scope, key)).release?.id).toBe('release');
            }
            await emit(withdrawal);
            await emit({ aggregateVersion: 3 });
            if (retained) {
                // No reader sees this denial until after the payload is gone.
                await purge();
                await emit({ aggregateVersion: 2 });
                await purge();
                expect(await events.count()).toBe(0);
                const floors = await db.getRepository(DomainEventKnowledgeFloor).find();
                const wanted = knowledgeKey(
                    binding.tenantId,
                    scope.organizationId,
                    grant.documentId,
                );
                expect(Number(floors.find((f) => f.scopeHash === wanted)?.minimumVersion)).toBe(5);
                expect(JSON.stringify(floors)).not.toContain('Private event snapshot');
                expect(JSON.stringify(floors)).not.toContain(grant.documentId);
            }
            const restarted = new ReleaseStore(db);
            expect(await restarted.knowledge(scope)).toEqual([]);
            expect(await restarted.read(scope, key)).toMatchObject({ revision: 2 });
            // Simulate a subsequent accepted revision by moving the
            // live version forward. Even healthy fresh evidence needs reapproval.
            await docs.update({ id: grant.documentId }, { version: 6 });
            expect(await restarted.knowledge(scope)).toHaveLength(1);
            expect((await restarted.read(scope, key)).release).toBeUndefined();
            const head = await db
                .getRepository(WorkSiRelease)
                .findOneByOrFail({ workId: binding.workId });
            expect(JSON.parse(head.manifest).release).toBeNull();
            expect(head.manifest).not.toContain('Tracker');
            await expect(restarted.publish(scope, key, 1)).rejects.toMatchObject({ status: 409 });
        } finally {
            await db.destroy();
        }
    },
);
