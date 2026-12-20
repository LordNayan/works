import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/**
 * `works.websiteTemplateAutoRedeploy`: redeploy this Work's live site after the hourly sync gave it a newer template.
 *
 * `false` for every existing Work, so nothing is redeployed that was not before.
 *
 * Portable `TableColumn` DDL (CI and e2e run better-sqlite3, production Postgres), guarded and re-read so a partially
 * applied database converges. Additive only: no existing column, index or row is touched.
 */
export class AddWorkWebsiteTemplateAutoRedeploy1798420000000 implements MigrationInterface {
    name = 'AddWorkWebsiteTemplateAutoRedeploy1798420000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable('works');
        if (table && !table.findColumnByName('websiteTemplateAutoRedeploy')) {
            await queryRunner.addColumn(
                'works',
                new TableColumn({
                    name: 'websiteTemplateAutoRedeploy',
                    type: 'boolean',
                    isNullable: false,
                    default: false,
                }),
            );
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable('works');
        if (table?.findColumnByName('websiteTemplateAutoRedeploy')) {
            await queryRunner.dropColumn('works', 'websiteTemplateAutoRedeploy');
        }
    }
}
