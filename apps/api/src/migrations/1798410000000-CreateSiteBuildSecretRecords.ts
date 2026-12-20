import { MigrationInterface, QueryRunner, Table } from 'typeorm';

const TABLE = 'site_build_secret_records';

/**
 * `site_build_secret_records`: what the platform last wrote in each website repository's Actions secrets, as keyed
 * hashes, so a redeploy writes only the ones that changed.
 *
 * Entity: `packages/agent/src/entities/site-build-secret-record.entity.ts`. Additive: a new table and nothing else.
 * It starts empty, which reads as "not known", so the first deploy of every site after this still writes them all.
 *
 * Dropping the table loses nothing that cannot be rebuilt: every site is back to "not known".
 */
export class CreateSiteBuildSecretRecords1798410000000 implements MigrationInterface {
    name = 'CreateSiteBuildSecretRecords1798410000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        if (await queryRunner.hasTable(TABLE)) return;
        const isPostgres = queryRunner.connection.options.type === 'postgres';
        await queryRunner.createTable(
            new Table({
                name: TABLE,
                columns: [
                    {
                        name: 'id',
                        type: 'uuid',
                        isPrimary: true,
                        generationStrategy: 'uuid',
                        default: isPostgres ? 'uuid_generate_v4()' : undefined,
                    },
                    { name: 'repository', type: 'varchar', length: '255' },
                    { name: 'workId', type: 'uuid' },
                    { name: 'publicKeyId', type: 'varchar', length: '64', isNullable: true },
                    { name: 'secrets', type: 'text', isNullable: true },
                    { name: 'pushes', type: 'text', isNullable: true },
                    { name: 'revision', type: 'int', default: 0 },
                    { name: 'createdAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
                    { name: 'updatedAt', type: 'timestamp', default: 'CURRENT_TIMESTAMP' },
                ],
                uniques: [
                    {
                        name: 'uq_site_build_secret_records_repository',
                        columnNames: ['repository'],
                    },
                ],
                indices: [{ name: 'idx_site_build_secret_records_work', columnNames: ['workId'] }],
                foreignKeys: [
                    {
                        name: 'fk_site_build_secret_records_work',
                        columnNames: ['workId'],
                        referencedTableName: 'works',
                        referencedColumnNames: ['id'],
                        onDelete: 'CASCADE',
                    },
                ],
            }),
            true,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropTable(TABLE, true);
    }
}
