import 'reflect-metadata';
import { DataSource, EntitySchema } from 'typeorm';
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
    revision: 2,
    status: 'active' as KnowledgeRow['status'],
    description: 'Exports CSV reports.',
    archivedAt: null,
};
const model = {
    name: 'WorkKnowledgeDocument',
    columns: {
        id: { type: String, primary: true },
        workId: { type: String },
        tenantId: { type: String },
        organizationId: { type: String, nullable: true },
        revision: { type: Number },
        version: { type: Number, default: 1 },
        kbDocumentClass: { type: String },
        reviewState: { type: String, nullable: true },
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
    { reviewState: 'proposed' as KnowledgeRow['reviewState'] },
])(
    'withdraws the signed projection on a KB change %j without exporting document metadata',
    async (change) => {
        const db = await new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            synchronize: true,
            entities: [WorkSiRelease, new EntitySchema<KnowledgeRow>(model)],
        }).initialize();
        try {
            const docs = db.getRepository<KnowledgeRow>('WorkKnowledgeDocument');
            await docs.insert(row);
            const store = new ReleaseStore(db);
            const summaries = await store.knowledge(binding);
            expect(summaries).toEqual([{ slug: 'clock', text: row.description, version: 1 }]);
            const sources = withSummaries(
                [{ slug: 'clock', title: 'Clock', description: 'Time tracker' }],
                summaries,
            );
            expect(sources[0].description).toBe('Time tracker · Exports CSV reports.');
            expect(sources[0]).not.toHaveProperty('version');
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
