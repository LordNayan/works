import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreateWorkSiProposals1798360001000 implements MigrationInterface {
    name = 'CreateWorkSiProposals1798360001000';

    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'work_si_proposals',
                columns: [
                    { name: 'operation', type: 'varchar', length: '64', isPrimary: true },
                    { name: 'owner', type: 'varchar', length: '64' },
                    { name: 'state', type: 'varchar', length: '16' },
                    { name: 'selection', type: 'text' },
                ],
            }),
            true,
        );
    }

    async down(runner: QueryRunner) {
        await runner.dropTable('work_si_proposals', true);
    }
}
