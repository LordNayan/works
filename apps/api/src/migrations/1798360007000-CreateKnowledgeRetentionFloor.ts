import { MigrationInterface, QueryRunner, Table } from 'typeorm';

export class CreateKnowledgeRetentionFloor1798360007000 implements MigrationInterface {
    name = 'CreateKnowledgeRetentionFloor1798360007000';

    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'domain_event_knowledge_floors',
                columns: [
                    { name: 'scopeHash', type: 'varchar', length: '64', isPrimary: true },
                    { name: 'minimumVersion', type: 'bigint', isNullable: false },
                ],
            }),
            true,
        );
    }

    async down() {
        // Dropping the only surviving withdrawal proof could revive old content.
        throw new Error('Preserve domain_event_knowledge_floors during downgrade');
    }
}
