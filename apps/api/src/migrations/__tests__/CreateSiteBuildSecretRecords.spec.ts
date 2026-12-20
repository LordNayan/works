import { DataSource } from 'typeorm';
import { CreateSiteBuildSecretRecords1798410000000 } from '../1798410000000-CreateSiteBuildSecretRecords';

const TABLE = 'site_build_secret_records';

describe('CreateSiteBuildSecretRecords1798410000000', () => {
    let dataSource: DataSource;
    const migration = new CreateSiteBuildSecretRecords1798410000000();
    const up = () => migration.up(dataSource.createQueryRunner());
    const down = () => migration.down(dataSource.createQueryRunner());
    const exists = () => dataSource.createQueryRunner().hasTable(TABLE);
    const insert = (id: string, repository: string) =>
        dataSource.query(
            `INSERT INTO "${TABLE}" ("id", "repository", "workId") VALUES (?, ?, 'w1')`,
            [id, repository],
        );

    beforeEach(async () => {
        dataSource = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [] });
        await dataSource.initialize();
        await dataSource.query('PRAGMA foreign_keys = ON');
        await dataSource.query(`CREATE TABLE "works" ("id" varchar PRIMARY KEY NOT NULL)`);
        await dataSource.query(`INSERT INTO "works" ("id") VALUES ('w1')`);
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('creates an empty table with one row per repository, deleted with its Work', async () => {
        await up();
        expect(await dataSource.query(`SELECT * FROM "${TABLE}"`)).toEqual([]);

        await insert('r1', 'acme/site');
        await expect(insert('r2', 'acme/site')).rejects.toThrow(/UNIQUE/);
        const [row] = await dataSource.query(`SELECT * FROM "${TABLE}"`);
        expect(row).toMatchObject({ revision: 0, secrets: null, pushes: null, publicKeyId: null });

        await dataSource.query(`DELETE FROM "works" WHERE "id" = 'w1'`);
        expect(await dataSource.query(`SELECT * FROM "${TABLE}"`)).toEqual([]);
    });

    it('runs up, down and up again, and twice in a row', async () => {
        await up();
        await up();
        expect(await exists()).toBe(true);
        await down();
        await down();
        expect(await exists()).toBe(false);
        await up();
        expect(await exists()).toBe(true);
    });
});
