import { DataSource, Table } from 'typeorm';
import { AddAppSpecHeadFileHash1798400001000 } from '../1798400001000-AddAppSpecHeadFileHash';

/**
 * Same in-memory better-sqlite3 harness as the sibling migration specs. What matters: `headFileHash` is added as a
 * nullable varchar(64); an existing state row keeps working with no hash invented; re-running is a no-op; and
 * `down()` removes exactly that column.
 */
describe('AddAppSpecHeadFileHash1798400001000', () => {
    let dataSource: DataSource;
    const migration = new AddAppSpecHeadFileHash1798400001000();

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
                name: 'work_app_spec_states',
                columns: [
                    { name: 'id', type: 'uuid', isPrimary: true },
                    { name: 'workId', type: 'uuid' },
                    { name: 'headSpecHash', type: 'varchar', length: '64', isNullable: true },
                    { name: 'acceptedNewerHash', type: 'varchar', length: '64', isNullable: true },
                ],
            }),
        );
        await runner.query(
            `INSERT INTO work_app_spec_states (id, "workId", "headSpecHash") VALUES (?, ?, ?)`,
            ['state-1', 'work-1', 'a'.repeat(64)],
        );
        await runner.release();
    });

    afterEach(async () => {
        if (dataSource.isInitialized) await dataSource.destroy();
    });

    async function run(direction: 'up' | 'down'): Promise<void> {
        const runner = dataSource.createQueryRunner();
        await migration[direction](runner);
        await runner.release();
    }

    async function table() {
        const runner = dataSource.createQueryRunner();
        const found = await runner.getTable('work_app_spec_states');
        await runner.release();
        return found;
    }

    it('adds headFileHash as a nullable varchar(64)', async () => {
        await run('up');
        expect((await table())?.findColumnByName('headFileHash')).toMatchObject({
            isNullable: true,
            length: '64',
        });
    });

    it('leaves an existing row working, with no hash invented', async () => {
        await run('up');
        expect(
            await dataSource.query(
                `SELECT "headSpecHash", "acceptedNewerHash", "headFileHash" FROM work_app_spec_states WHERE id = ?`,
                ['state-1'],
            ),
        ).toEqual([{ headSpecHash: 'a'.repeat(64), acceptedNewerHash: null, headFileHash: null }]);
    });

    it('is a no-op when run twice', async () => {
        await run('up');
        await expect(run('up')).resolves.toBeUndefined();
        expect(
            (await table())?.columns.filter((column) => column.name === 'headFileHash'),
        ).toHaveLength(1);
    });

    it('down() removes exactly that column and keeps the rest', async () => {
        await run('up');
        await run('down');
        const states = await table();
        expect(states?.findColumnByName('headFileHash')).toBeUndefined();
        expect(states?.findColumnByName('acceptedNewerHash')).toBeDefined();
        await expect(run('down')).resolves.toBeUndefined();
    });
});
