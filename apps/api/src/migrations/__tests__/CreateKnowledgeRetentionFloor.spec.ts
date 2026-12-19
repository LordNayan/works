import { DataSource } from 'typeorm';
import { CreateKnowledgeRetentionFloor1798360007000 } from '../1798360007000-CreateKnowledgeRetentionFloor';

it('installs only a scoped minimum version and preserves it on a second migration', async () => {
    const db = await new DataSource({ type: 'better-sqlite3', database: ':memory:' }).initialize();
    const runner = db.createQueryRunner();
    const migration = new CreateKnowledgeRetentionFloor1798360007000();
    try {
        await migration.up(runner);
        const info = await runner.query('PRAGMA table_info(domain_event_knowledge_floors)');
        expect(info.map(({ name }) => name)).toEqual(['scopeHash', 'minimumVersion']);
        const key = 'a'.repeat(64);
        await runner.query(
            'INSERT INTO domain_event_knowledge_floors (scopeHash,minimumVersion) VALUES (?,?)',
            [key, 2147483648],
        );
        await migration.up(runner);
        await expect(migration.down()).rejects.toThrow('Preserve');
        expect(await runner.query('SELECT * FROM domain_event_knowledge_floors')).toEqual([
            { scopeHash: key, minimumVersion: 2147483648 },
        ]);
    } finally {
        await runner.release();
        await db.destroy();
    }
});
