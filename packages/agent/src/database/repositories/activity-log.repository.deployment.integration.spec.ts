import { DataSource } from 'typeorm';
import { ActivityLog } from '@src/entities/activity-log.entity';
import { ActivityActionType, ActivityStatus } from '@src/entities/activity-log.types';
import { ENTITIES } from '../_entities-inventory';
import { ActivityLogRepository } from './activity-log.repository';

/**
 * The lookups a deployment's outcome closes its activity rows with, run on a
 * real (in-memory) better-sqlite3 database: the match is a LIKE on the
 * serialized `details`, which a mocked query builder cannot check.
 */
describe('ActivityLogRepository deployment rows (integration)', () => {
    let dataSource: DataSource;
    let activityLogs: ActivityLogRepository;

    const OWNER = '11111111-1111-4111-8111-111111111111';
    const MEMBER = '22222222-2222-4222-8222-222222222222';
    const WORK = '33333333-3333-4333-8333-333333333333';
    const OTHER_WORK = '44444444-4444-4444-8444-444444444444';
    const DEPLOYMENT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const DEPLOYMENT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const NOW = new Date('2026-12-21T12:00:00.000Z');

    beforeAll(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: ENTITIES,
            synchronize: true,
            logging: false,
        });
        await dataSource.initialize();
        await dataSource.query('PRAGMA foreign_keys = OFF');
        activityLogs = new ActivityLogRepository(dataSource.getRepository(ActivityLog));
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    beforeEach(async () => {
        await dataSource.getRepository(ActivityLog).clear();
    });

    function seed(overrides: Partial<ActivityLog> & { minutesAgo?: number }): Promise<ActivityLog> {
        const { minutesAgo = 1, ...rest } = overrides;
        const repository = dataSource.getRepository(ActivityLog);
        return repository.save(
            repository.create({
                userId: OWNER,
                workId: WORK,
                actionType: ActivityActionType.DEPLOYMENT,
                action: 'deployment.dispatched',
                status: ActivityStatus.IN_PROGRESS,
                summary: 'Dispatched deployment workflow',
                createdAt: new Date(NOW.getTime() - minutesAgo * 60_000),
                ...rest,
            } as Partial<ActivityLog>),
        );
    }

    const openRowsOf = (deploymentId: string, workId = WORK) =>
        activityLogs.findByWorkDeployment({
            workId,
            deploymentId,
            actionType: ActivityActionType.DEPLOYMENT,
            status: ActivityStatus.IN_PROGRESS,
        });

    describe('findByWorkDeployment', () => {
        it("finds a rollback's dispatch row and its rollback row, filed under two users", async () => {
            const dispatch = await seed({
                details: { providerId: 'vercel', deploymentId: DEPLOYMENT_A },
                minutesAgo: 2,
            });
            const rollback = await seed({
                userId: MEMBER,
                action: 'deployment.rollback',
                details: { rolledBackFromDeploymentId: DEPLOYMENT_B, deploymentId: DEPLOYMENT_A },
            });

            const rows = await openRowsOf(DEPLOYMENT_A);

            expect(rows.map((row) => row.id).sort()).toEqual([dispatch.id, rollback.id].sort());
        });

        it('leaves out the rows of another deployment, including the one a rollback returned to', async () => {
            await seed({ details: { deploymentId: DEPLOYMENT_B } });
            await seed({
                action: 'deployment.rollback',
                details: { rolledBackFromDeploymentId: DEPLOYMENT_B, deploymentId: DEPLOYMENT_A },
            });

            const rows = await openRowsOf(DEPLOYMENT_B);

            expect(rows).toHaveLength(1);
            expect(rows[0].details).toEqual({ deploymentId: DEPLOYMENT_B });
        });

        it('leaves out closed rows, rows of another Work and rows with no deployment id', async () => {
            await seed({
                details: { deploymentId: DEPLOYMENT_A },
                status: ActivityStatus.COMPLETED,
            });
            await seed({ details: { deploymentId: DEPLOYMENT_A }, workId: OTHER_WORK });
            await seed({ details: { providerId: 'vercel' } });
            await seed({ details: null as unknown as Record<string, unknown> });
            await seed({
                action: 'deployment.rollback',
                details: { rolledBackFromDeploymentId: DEPLOYMENT_A },
            });

            await expect(openRowsOf(DEPLOYMENT_A)).resolves.toEqual([]);
        });

        it('reads LIKE wildcards in the id literally', async () => {
            await seed({ details: { deploymentId: DEPLOYMENT_A } });

            await expect(openRowsOf('%')).resolves.toEqual([]);
            await expect(openRowsOf('aaaaaaaa_aaaa%')).resolves.toEqual([]);
        });
    });
});
