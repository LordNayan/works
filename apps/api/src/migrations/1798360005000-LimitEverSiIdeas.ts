import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class LimitEverSiIdeas1798360005000 implements MigrationInterface {
    name = 'LimitEverSiIdeas1798360005000';

    async up(runner: QueryRunner) {
        await runner.addColumn(
            'ever_si_handoff_codes',
            new TableColumn({
                name: 'permission',
                type: 'varchar',
                length: '8',
                default: "'read'",
            }),
        );
    }

    async down(runner: QueryRunner) {
        await runner.dropColumn('ever_si_handoff_codes', 'permission');
    }
}
