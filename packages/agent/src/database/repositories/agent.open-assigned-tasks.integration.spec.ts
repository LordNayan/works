import { DataSource, SelectQueryBuilder, type Repository } from 'typeorm';
import { ENTITIES } from '../_entities-inventory';
import { Agent } from '../../entities/agent.entity';
import { Task, TaskPriority, TaskStatus } from '../../entities/task.entity';
import { TaskAssignee } from '../../entities/task-assignee.entity';
import { AgentRepository } from './agent.repository';

/**
 * An idle heartbeat is one where nothing is waiting for the Agent. The
 * dispatcher and the run read it here, so a `noop` Agent skips the tick and
 * an `observe` Agent only reads, while an Agent with an open Task keeps
 * running its heartbeat as before.
 */
describe('AgentRepository.hasOpenAssignedTasks', () => {
    let dataSource: DataSource;
    let tasks: Repository<Task>;
    let assignees: Repository<TaskAssignee>;
    let repository: AgentRepository;
    let slugSeq = 0;

    const OWNER = '11111111-1111-4111-8111-111111111111';
    const WRITER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const EDITOR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    beforeAll(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: ENTITIES,
            synchronize: true,
        });
        await dataSource.initialize();
        await dataSource.query('PRAGMA foreign_keys = OFF');
        tasks = dataSource.getRepository(Task);
        assignees = dataSource.getRepository(TaskAssignee);
        repository = new AgentRepository(dataSource.getRepository(Agent));
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) await dataSource.destroy();
    });

    beforeEach(async () => {
        await assignees.clear();
        await tasks.clear();
    });

    async function task(over: Partial<Task> = {}): Promise<Task> {
        slugSeq += 1;
        return tasks.save(
            tasks.create({
                userId: OWNER,
                slug: `T-${slugSeq}`,
                title: `Write the launch post ${slugSeq}`,
                status: TaskStatus.TODO,
                priority: TaskPriority.P3,
                createdByType: 'user',
                createdById: OWNER,
                ...over,
            } as Partial<Task>),
        );
    }

    async function assign(taskId: string, agentId: string): Promise<void> {
        await assignees.save(
            assignees.create({ taskId, assigneeType: 'agent', assigneeId: agentId }),
        );
    }

    it('is false when nothing is assigned to the Agent', async () => {
        await task();

        await expect(repository.hasOpenAssignedTasks(WRITER)).resolves.toBe(false);
    });

    it.each([
        TaskStatus.BACKLOG,
        TaskStatus.TODO,
        TaskStatus.IN_PROGRESS,
        TaskStatus.IN_REVIEW,
        TaskStatus.BLOCKED,
    ])('counts an open Task in %s the Agent is an assignee of', async (status) => {
        const open = await task({ status });
        await assign(open.id, WRITER);

        await expect(repository.hasOpenAssignedTasks(WRITER)).resolves.toBe(true);
    });

    it.each([TaskStatus.DONE, TaskStatus.CANCELLED])('does not count a %s Task', async (status) => {
        const closed = await task({ status });
        await assign(closed.id, WRITER);
        await task({ status, agentId: WRITER });

        await expect(repository.hasOpenAssignedTasks(WRITER)).resolves.toBe(false);
    });

    it("counts an open Task whose own agentId is the Agent's when it has no agent assignee", async () => {
        await task({ agentId: WRITER });

        await expect(repository.hasOpenAssignedTasks(WRITER)).resolves.toBe(true);
    });

    it("leaves the Task's own agentId out once another Agent is its assignee", async () => {
        const handedOver = await task({ agentId: WRITER });
        await assign(handedOver.id, EDITOR);

        await expect(repository.hasOpenAssignedTasks(WRITER)).resolves.toBe(false);
        await expect(repository.hasOpenAssignedTasks(EDITOR)).resolves.toBe(true);
    });

    it("does not count another Agent's Task", async () => {
        const other = await task();
        await assign(other.id, EDITOR);

        await expect(repository.hasOpenAssignedTasks(WRITER)).resolves.toBe(false);
    });
});

describe('AgentRepository.hasOpenAssignedTasks PostgreSQL', () => {
    afterEach(() => jest.restoreAllMocks());

    it('emits quoted identifiers and binds the Agent and the closed statuses', async () => {
        const dataSource = new DataSource({
            type: 'postgres',
            host: '127.0.0.1',
            username: 'unused',
            password: 'unused',
            database: 'unused',
            entities: ENTITIES,
        });
        await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
        let emitted: [string, unknown[]] | undefined;
        jest.spyOn(SelectQueryBuilder.prototype, 'getRawOne').mockImplementation(async function (
            this: SelectQueryBuilder<Task>,
        ) {
            emitted = this.getQueryAndParameters();
            return undefined;
        });
        const agentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

        await expect(
            new AgentRepository(dataSource.getRepository(Agent)).hasOpenAssignedTasks(agentId),
        ).resolves.toBe(false);

        expect(emitted).toBeDefined();
        const [sql, parameters] = emitted!;
        expect(sql).toContain('"task"."status" NOT IN');
        expect(sql).toContain('"task"."agentId" =');
        expect(sql).toContain('"assignee"."assigneeId" =');
        expect(sql).toContain('NOT EXISTS');
        expect(parameters).toEqual(
            expect.arrayContaining([agentId, 'agent', TaskStatus.DONE, TaskStatus.CANCELLED]),
        );
    });
});
