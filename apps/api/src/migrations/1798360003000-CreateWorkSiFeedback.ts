import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreateWorkSiFeedback1798360003000 implements MigrationInterface {
    name = 'CreateWorkSiFeedback1798360003000';

    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'work_si_feedback',
                columns: [
                    { name: 'id', type: 'varchar', length: '43', isPrimary: true },
                    { name: 'queue', type: 'varchar', length: '43' },
                    { name: 'state', type: 'varchar', length: '12' },
                    { name: 'report', type: 'text' },
                ],
                indices: [
                    { name: 'work_si_feedback_queue', columnNames: ['queue', 'state', 'id'] },
                ],
            }),
            true,
        );
    }

    async down(runner: QueryRunner) {
        await runner.dropTable('work_si_feedback', true);
    }
}
