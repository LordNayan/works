import { DataSource } from 'typeorm';
import { AddWorkWebsiteTemplateAutoRedeploy1798420000000 } from '../1798420000000-AddWorkWebsiteTemplateAutoRedeploy';

describe('AddWorkWebsiteTemplateAutoRedeploy1798420000000', () => {
    let dataSource: DataSource;
    const migration = new AddWorkWebsiteTemplateAutoRedeploy1798420000000();
    const up = () => migration.up(dataSource.createQueryRunner());
    const down = () => migration.down(dataSource.createQueryRunner());
    const works = () => dataSource.query(`SELECT * FROM "works" ORDER BY "id"`);

    beforeEach(async () => {
        dataSource = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [] });
        await dataSource.initialize();
        await dataSource.query(
            `CREATE TABLE "works" ("id" varchar PRIMARY KEY NOT NULL, "websiteTemplateAutoUpdate" boolean NOT NULL DEFAULT (0))`,
        );
        await dataSource.query(
            `INSERT INTO "works" ("id", "websiteTemplateAutoUpdate") VALUES ('w1', 1)`,
        );
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('is off for an existing Work, one with automatic template updates included, and for a new one', async () => {
        await up();
        await dataSource.query(`INSERT INTO "works" ("id") VALUES ('w2')`);

        expect(await works()).toEqual([
            { id: 'w1', websiteTemplateAutoUpdate: 1, websiteTemplateAutoRedeploy: 0 },
            { id: 'w2', websiteTemplateAutoUpdate: 0, websiteTemplateAutoRedeploy: 0 },
        ]);
    });

    it('runs up, down and up again, and twice in a row, keeping the rows', async () => {
        await up();
        await up();
        await down();
        await down();
        expect(await works()).toEqual([{ id: 'w1', websiteTemplateAutoUpdate: 1 }]);
        await up();
        expect(await works()).toEqual([
            { id: 'w1', websiteTemplateAutoUpdate: 1, websiteTemplateAutoRedeploy: 0 },
        ]);
    });
});
