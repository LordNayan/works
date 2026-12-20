import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/**
 * The Work type an Idea suggests and the choices its latest build was asked for.
 *
 * Adds to `work_proposals`, all nullable:
 *   - `suggestedKind`  varchar(32): the Work type the AI suggests.
 *   - `buildKind`      varchar(32): the Work type asked for at build time.
 *   - `buildPluginIds` text (JSON array): the plugins to turn on for the Work.
 *
 * Existing Ideas keep NULL in all three, which builds exactly as before. Each
 * column is guarded, so a partially applied run converges.
 */
const TABLE = 'work_proposals';

const COLUMNS: ReadonlyArray<{ name: string; type: string; length?: string }> = [
    { name: 'suggestedKind', type: 'varchar', length: '32' },
    { name: 'buildKind', type: 'varchar', length: '32' },
    { name: 'buildPluginIds', type: 'text' },
];

export class AddWorkProposalBuildChoices1798500000000 implements MigrationInterface {
    name = 'AddWorkProposalBuildChoices1798500000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable(TABLE);
        if (!table) return;

        for (const column of COLUMNS) {
            if (table.findColumnByName(column.name)) continue;
            await queryRunner.addColumn(TABLE, new TableColumn({ ...column, isNullable: true }));
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable(TABLE);
        if (!table) return;

        for (const column of [...COLUMNS].reverse()) {
            if (!table.findColumnByName(column.name)) continue;
            await queryRunner.dropColumn(TABLE, column.name);
        }
    }
}
