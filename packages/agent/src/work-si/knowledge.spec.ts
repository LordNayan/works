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

it('withdraws the signed projection on a KB revision without exporting document metadata', async () => {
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
        expect(summaries).toEqual([{ slug: 'clock', text: row.description }]);
        const sources = withSummaries(
            [{ slug: 'clock', title: 'Clock', description: 'Time tracker' }],
            summaries,
        );
        expect(sources[0].description).toBe('Time tracker · Exports CSV reports.');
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
        await docs.update({ id: grant.documentId }, { revision: 3 });
        expect((await store.read(binding, key)).release).toBeUndefined();
    } finally {
        await db.destroy();
    }
});
