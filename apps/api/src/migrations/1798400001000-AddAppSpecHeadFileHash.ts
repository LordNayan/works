import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/**
 * APW-18 T6 — the hash of the App spec file an evaluation read, on `work_app_spec_states` (FR-6):
 *
 *  - `headFileHash` (varchar(64), nullable) — the sha256, as 64 lowercase hex digits, of the head's file bytes exactly
 *    as read (no newline or encoding normalisation). `headSpecHash` hashes the parsed spec, which a file newer than
 *    this installation reads does not have, so this is the hash a manager accepts (`acceptedNewerHash`, T7).
 *
 * Nullable, so an existing row keeps working as it is: its next evaluation fills it.
 *
 * Portable `TableColumn` DDL (CI and e2e run better-sqlite3, production Postgres), guarded and re-read so a partially
 * applied database converges. Additive only: no existing column, index or row is touched.
 */
export class AddAppSpecHeadFileHash1798400001000 implements MigrationInterface {
    name = 'AddAppSpecHeadFileHash1798400001000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable('work_app_spec_states');
        if (table && !table.findColumnByName('headFileHash')) {
            await queryRunner.addColumn(
                'work_app_spec_states',
                new TableColumn({
                    name: 'headFileHash',
                    type: 'varchar',
                    length: '64',
                    isNullable: true,
                }),
            );
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const table = await queryRunner.getTable('work_app_spec_states');
        if (table?.findColumnByName('headFileHash')) {
            await queryRunner.dropColumn('work_app_spec_states', 'headFileHash');
        }
    }
}
