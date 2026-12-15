import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreateWorkSiTraining1798360002000 implements MigrationInterface {
    name = 'CreateWorkSiTraining1798360002000';

    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'work_si_training',
                columns: [
                    { name: 'workId', type: 'varchar', length: '64', isPrimary: true },
                    { name: 'revision', type: 'int', isPrimary: true },
                    { name: 'receipt', type: 'text' },
                ],
            }),
            true,
        );
    }

    async down(runner: QueryRunner) {
        await runner.dropTable('work_si_training', true);
    }
}
