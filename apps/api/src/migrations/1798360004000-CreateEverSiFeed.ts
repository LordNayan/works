import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreateEverSiFeed1798360004000 implements MigrationInterface {
    name = 'CreateEverSiFeed1798360004000';

    async up(runner: QueryRunner) {
        const field = (name: string, length = '64') => ({ name, type: 'varchar', length });
        await runner.createTable(
            new Table({
                name: 'ever_si_handoff_codes',
                columns: [
                    { ...field('id'), isPrimary: true },
                    field('org'),
                    field('tenant'),
                    field('owner_id'),
                    { ...field('slot'), isNullable: true, isUnique: true },
                    { ...field('code_hash'), isUnique: true },
                    field('binding'),
                    field('expires', '16'),
                    { ...field('redeemed', '16'), isNullable: true },
                    { ...field('api_key_id'), isNullable: true, isUnique: true },
                ],
                indices: [{ name: 'ever_si_handoff_org', columnNames: ['org', 'expires'] }],
            }),
            true,
        );
        await runner.createTable(
            new Table({
                name: 'ever_si_idea_requests',
                columns: [
                    { ...field('id'), isPrimary: true },
                    field('org'),
                    field('api_key_id'),
                    field('member_id'),
                    field('idea_id'),
                    field('request_id'),
                    field('request_hash'),
                    field('binding'),
                ],
            }),
            true,
        );
    }
    async down(runner: QueryRunner) {
        await runner.dropTable('ever_si_idea_requests', true);
        await runner.dropTable('ever_si_handoff_codes', true);
    }
}
