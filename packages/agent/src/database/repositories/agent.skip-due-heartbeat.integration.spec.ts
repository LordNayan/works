import { DataSource, type Repository } from 'typeorm';
import { ENTITIES } from '../_entities-inventory';
import { Agent, AgentIdleBehavior, AgentScope, AgentStatus } from '../../entities/agent.entity';
import { User } from '../../entities/user.entity';
import { AgentRepository } from './agent.repository';

/**
 * The idle tick of a `noop` Agent moves its heartbeat to the next slot and
 * touches nothing that says how the last heartbeat went.
 */
describe('AgentRepository.skipDueHeartbeat', () => {
    let dataSource: DataSource;
    let agents: Repository<Agent>;
    let repository: AgentRepository;
    let userId: string;
    let slugSeq = 0;

    const DUE_AT = new Date('2026-12-21T09:00:00.000Z');
    const NEXT_SLOT = new Date('2026-12-21T09:05:00.000Z');
    const LAST_RUN_AT = new Date('2026-12-20T09:00:00.000Z');

    beforeAll(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: ENTITIES,
            synchronize: true,
        });
        await dataSource.initialize();
        const users = dataSource.getRepository(User);
        const user = await users.save(
            users.create({
                username: 'idle-noop-owner',
                email: 'idle-noop-owner@example.com',
                password: 'x',
            } as Partial<User>),
        );
        userId = user.id;
        agents = dataSource.getRepository(Agent);
        repository = new AgentRepository(agents);
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) await dataSource.destroy();
    });

    async function dueAgent(over: Partial<Agent> = {}): Promise<Agent> {
        slugSeq += 1;
        return agents.save(
            agents.create({
                userId,
                scope: AgentScope.TENANT,
                name: `Night watch ${slugSeq}`,
                slug: `night-watch-${slugSeq}`,
                status: AgentStatus.ACTIVE,
                permissions: {},
                heartbeatCadence: '*/5 * * * *',
                idleBehavior: AgentIdleBehavior.NOOP,
                nextHeartbeatAt: DUE_AT,
                lastRunAt: LAST_RUN_AT,
                lastRunStatus: 'completed',
                errorCount: 2,
                ...over,
            } as Partial<Agent>),
        );
    }

    it('moves the heartbeat to the next slot and keeps the last run as it was', async () => {
        const agent = await dueAgent();

        await expect(repository.skipDueHeartbeat(agent.id, DUE_AT, NEXT_SLOT)).resolves.toBe(true);

        const row = await agents.findOneByOrFail({ id: agent.id });
        expect(row.nextHeartbeatAt).toEqual(NEXT_SLOT);
        expect(row.status).toBe(AgentStatus.ACTIVE);
        expect(row.lastRunAt).toEqual(LAST_RUN_AT);
        expect(row.lastRunStatus).toBe('completed');
        expect(row.errorCount).toBe(2);
    });

    it('loses to a claim that already moved the slot', async () => {
        const agent = await dueAgent({ nextHeartbeatAt: null, status: AgentStatus.RUNNING });

        await expect(repository.skipDueHeartbeat(agent.id, DUE_AT, NEXT_SLOT)).resolves.toBe(false);

        const row = await agents.findOneByOrFail({ id: agent.id });
        expect(row.nextHeartbeatAt).toBeNull();
        expect(row.status).toBe(AgentStatus.RUNNING);
    });

    it('loses to a cadence change that rescheduled the heartbeat', async () => {
        const rescheduled = new Date('2026-12-21T10:00:00.000Z');
        const agent = await dueAgent({ nextHeartbeatAt: rescheduled });

        await expect(repository.skipDueHeartbeat(agent.id, DUE_AT, NEXT_SLOT)).resolves.toBe(false);

        const row = await agents.findOneByOrFail({ id: agent.id });
        expect(row.nextHeartbeatAt).toEqual(rescheduled);
    });

    it('leaves a paused heartbeat alone', async () => {
        const agent = await dueAgent({ heartbeatPausedAt: new Date('2026-12-21T08:00:00.000Z') });

        await expect(repository.skipDueHeartbeat(agent.id, DUE_AT, NEXT_SLOT)).resolves.toBe(false);

        const row = await agents.findOneByOrFail({ id: agent.id });
        expect(row.nextHeartbeatAt).toEqual(DUE_AT);
    });
});
