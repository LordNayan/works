import { DataSource, Table } from 'typeorm';
import { AddAppSpecV2State1798400000000 } from '../1798400000000-AddAppSpecV2State';

/**
 * Same in-memory better-sqlite3 harness as the sibling migration specs. What matters: the six version 2 columns are
 * added, nullable or with their default; an existing state row keeps working (its App reads `.works/works.yml`, its
 * file is `present`, nothing else is invented); re-running is a no-op; and `down()` removes exactly the six columns.
 */
describe('AddAppSpecV2State1798400000000', () => {
    let dataSource: DataSource;
    const migration = new AddAppSpecV2State1798400000000();
    const V2_COLUMNS = [
        'specPath',
        'appSpecVersion',
        'acceptedNewerHash',
        'comparison',
        'fileState',
        'draft',
    ];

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
                    { name: 'trackedBranch', type: 'varchar', length: '255' },
                    { name: 'effectiveSpec', type: 'text', isNullable: true },
                ],
            }),
        );
        await runner.query(
            `INSERT INTO work_app_spec_states (id, "workId", "trackedBranch", "effectiveSpec") VALUES (?, ?, ?, ?)`,
            ['state-1', 'work-1', 'main', '{"components":[]}'],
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

    it('adds the six columns: four nullable, two with their default', async () => {
        await run('up');
        const states = await table();
        for (const name of ['appSpecVersion', 'acceptedNewerHash', 'comparison', 'draft']) {
            expect([name, states?.findColumnByName(name)?.isNullable]).toEqual([name, true]);
        }
        expect(states?.findColumnByName('specPath')).toMatchObject({
            isNullable: false,
            length: '200',
            default: "'.works/works.yml'",
        });
        expect(states?.findColumnByName('fileState')).toMatchObject({
            isNullable: false,
            length: '16',
            default: "'present'",
        });
        expect(states?.findColumnByName('acceptedNewerHash')?.length).toBe('64');
    });

    it('leaves an existing row working: the usual file, present, and nothing invented', async () => {
        await run('up');
        expect(
            await dataSource.query(
                `SELECT "effectiveSpec", "specPath", "appSpecVersion", "acceptedNewerHash", "comparison", "fileState", "draft" FROM work_app_spec_states WHERE id = ?`,
                ['state-1'],
            ),
        ).toEqual([
            {
                effectiveSpec: '{"components":[]}',
                specPath: '.works/works.yml',
                appSpecVersion: null,
                acceptedNewerHash: null,
                comparison: null,
                fileState: 'present',
                draft: null,
            },
        ]);
    });

    it('is a no-op when run twice', async () => {
        await run('up');
        await expect(run('up')).resolves.toBeUndefined();
        const states = await table();
        expect(states?.columns.filter((column) => V2_COLUMNS.includes(column.name))).toHaveLength(
            6,
        );
    });

    it('down() removes exactly the six columns and keeps the rest', async () => {
        await run('up');
        await run('down');
        const states = await table();
        for (const name of V2_COLUMNS) {
            expect(states?.findColumnByName(name)).toBeUndefined();
        }
        expect(states?.findColumnByName('effectiveSpec')).toBeDefined();
        await expect(run('down')).resolves.toBeUndefined();
    });
});
