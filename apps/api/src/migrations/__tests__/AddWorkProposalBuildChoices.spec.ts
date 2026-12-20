import { DataSource, Table } from 'typeorm';
import { AddWorkProposalBuildChoices1798500000000 } from '../1798500000000-AddWorkProposalBuildChoices';

/**
 * In-memory better-sqlite3, like the sibling specs: an Idea that exists before
 * the migration keeps its values and gets NULL in the three new columns, `up`
 * twice is a no-op, and `up` after `down` works.
 */
const COLUMNS = ['suggestedKind', 'buildKind', 'buildPluginIds'];

describe('AddWorkProposalBuildChoices1798500000000', () => {
    let dataSource: DataSource;
    const migration = new AddWorkProposalBuildChoices1798500000000();

    beforeEach(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [],
            synchronize: false,
        });
        await dataSource.initialize();
        const runner = dataSource.createQueryRunner();
        await runner.createTable(
            new Table({
                name: 'work_proposals',
                columns: [
                    { name: 'id', type: 'uuid', isPrimary: true },
                    { name: 'title', type: 'varchar', length: '120' },
                    { name: 'targetWorkId', type: 'uuid', isNullable: true },
                ],
            }),
        );
        await runner.query(
            `INSERT INTO work_proposals (id, title, "targetWorkId") VALUES (?, ?, ?)`,
            ['idea-1', 'Garden tools', 'work-1'],
        );
        await runner.release();
    });

    afterEach(async () => {
        if (dataSource.isInitialized) await dataSource.destroy();
    });

    async function run(direction: 'up' | 'down'): Promise<void> {
        const runner = dataSource.createQueryRunner();
        try {
            await migration[direction](runner);
        } finally {
            await runner.release();
        }
    }

    async function columnNames(): Promise<string[]> {
        const runner = dataSource.createQueryRunner();
        const table = await runner.getTable('work_proposals');
        await runner.release();
        return table?.columns.map((column) => column.name) ?? [];
    }

    it('adds three nullable columns and leaves the existing Idea as it was', async () => {
        await run('up');

        expect(await columnNames()).toEqual(expect.arrayContaining(COLUMNS));
        const [idea] = await dataSource.query(`SELECT * FROM work_proposals WHERE id = 'idea-1'`);
        expect(idea).toEqual({
            id: 'idea-1',
            title: 'Garden tools',
            targetWorkId: 'work-1',
            suggestedKind: null,
            buildKind: null,
            buildPluginIds: null,
        });
    });

    it('runs up twice, then down, then up again', async () => {
        await run('up');
        await run('up');

        await run('down');
        const afterDown = await columnNames();
        for (const column of COLUMNS) expect(afterDown).not.toContain(column);
        expect(afterDown).toContain('targetWorkId');

        await run('up');
        expect(await columnNames()).toEqual(expect.arrayContaining(COLUMNS));
    });

    it('does nothing when the table is missing', async () => {
        await dataSource.query('DROP TABLE work_proposals');
        await expect(run('up')).resolves.toBeUndefined();
        await expect(run('down')).resolves.toBeUndefined();
    });
});
