import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/**
 * APW-18 T7 — the App spec version 2 state of an App, on `work_app_spec_states` (plan §3; the plan names this
 * migration `1792180000000`, older than today's newest, so it takes a timestamp after them):
 *
 *  - `specPath` (varchar(200), default `.works/works.yml`) — the file of this App.
 *  - `appSpecVersion` (int, nullable) — the `appSpecVersion` of the head as read.
 *  - `acceptedNewerHash` (varchar(64), nullable) — FR-6: the hash of a newer file a manager accepted (T6).
 *  - `comparison` (text, simple-json, nullable) — the last result per target (T10 to T12).
 *  - `fileState` (varchar(16), default `present`) — `present` · `missing` · `asked` (FR-42).
 *  - `draft` (text, simple-json, nullable) — the origin per line and what was left out, until the first valid file.
 *
 * Every column is nullable or has a default, so an existing row keeps working as it is: its App keeps reading
 * `.works/works.yml`, and its file is `present` until the next evaluation says otherwise.
 *
 * Portable `TableColumn` DDL (CI and e2e run better-sqlite3, production Postgres), every step guarded and re-read so
 * a partially applied database converges. Additive only: no existing column, index or row is touched.
 */
export class AddAppSpecV2State1798400000000 implements MigrationInterface {
    name = 'AddAppSpecV2State1798400000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        const columns: TableColumn[] = [
            new TableColumn({
                name: 'specPath',
                type: 'varchar',
                length: '200',
                default: "'.works/works.yml'",
            }),
            new TableColumn({ name: 'appSpecVersion', type: 'int', isNullable: true }),
            new TableColumn({
                name: 'acceptedNewerHash',
                type: 'varchar',
                length: '64',
                isNullable: true,
            }),
            new TableColumn({ name: 'comparison', type: 'text', isNullable: true }),
            new TableColumn({
                name: 'fileState',
                type: 'varchar',
                length: '16',
                default: "'present'",
            }),
            new TableColumn({ name: 'draft', type: 'text', isNullable: true }),
        ];
        for (const column of columns) {
            const table = await queryRunner.getTable('work_app_spec_states');
            if (table && !table.findColumnByName(column.name)) {
                await queryRunner.addColumn('work_app_spec_states', column);
            }
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        for (const name of [
            'draft',
            'fileState',
            'comparison',
            'acceptedNewerHash',
            'appSpecVersion',
            'specPath',
        ]) {
            const table = await queryRunner.getTable('work_app_spec_states');
            if (table?.findColumnByName(name)) {
                await queryRunner.dropColumn('work_app_spec_states', name);
            }
        }
    }
}
