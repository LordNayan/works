import { MigrationInterface, QueryRunner, Table } from 'typeorm';

/** Short-lived recheck coordinates. Never store text, a token, a destination or a replayable proof. */
export class CreateCompanySiWatches1798360006000 implements MigrationInterface {
    name = 'CreateCompanySiWatches1798360006000';

    async up(runner: QueryRunner) {
        const field = (name: string, length = '64') => ({ name, type: 'varchar', length });
        await runner.createTable(
            new Table({
                name: 'company_si_catalog_watches',
                columns: [
                    { ...field('id'), isPrimary: true },
                    field('actor', '128'),
                    field('subject', '1024'),
                    field('fingerprint'),
                    field('revision', '16'),
                    field('expires', '16'),
                    field('due', '16'),
                    field('claim'),
                    field('status', '12'),
                ],
                indices: [
                    { name: 'company_si_watches_due', columnNames: ['due', 'id'] },
                    { name: 'company_si_watches_expire', columnNames: ['expires'] },
                ],
            }),
            true,
        );
    }

    async down(runner: QueryRunner) {
        await runner.dropTable('company_si_catalog_watches', true);
    }
}
