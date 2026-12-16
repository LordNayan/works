import { MigrationInterface, QueryRunner, Table } from 'typeorm';

/** The signed head contains only the approved public projection and opaque deployment references. */
export class CreateWorkSiReleases1798360000000 implements MigrationInterface {
    name = 'CreateWorkSiReleases1798360000000';

    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'work_si_releases',
                columns: [
                    { name: 'workId', type: 'varchar', length: '64', isPrimary: true },
                    { name: 'revision', type: 'int' },
                    { name: 'manifest', type: 'text' },
                    { name: 'calls', type: 'int', default: 0 },
                ],
            }),
            true,
        );
    }

    async down(runner: QueryRunner) {
        await runner.dropTable('work_si_releases', true);
    }
}
