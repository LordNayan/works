import { TaskRecurrenceDispatcherService } from '../task-recurrence-dispatcher.service';
import { TaskPriority, TaskStatus, type Task } from '../../entities/task.entity';
import { ActivityActionType, ActivityStatus } from '../../entities/activity-log.types';

/**
 * A scheduled fire of a recurring Task writes TASK_RECURRENCE_FIRED on the template. The
 * instance is spawned through the repository, so it writes no TASK_CREATED either: before
 * this row, Marie's daily "Quality loop" created T-42 at 09:00 and her Activity page showed
 * nothing about it.
 */
const NOW = new Date('2026-12-02T09:00:30Z');
const SLOT = new Date('2026-12-02T09:00:00Z');
const NEXT_SLOT = '2026-12-03T09:00:00.000Z';

function template(overrides: Partial<Task> = {}): Task {
    return {
        id: 'tmpl-1',
        userId: 'u1',
        slug: 'T-1',
        title: 'Quality loop',
        status: TaskStatus.BACKLOG,
        priority: TaskPriority.P3,
        isRecurring: true,
        recurrenceRule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
        recurrenceTimezone: 'UTC',
        nextOccurrenceAt: SLOT,
        recurrenceOccurredCount: 3,
        recurrenceMaxOpenInstances: null,
        recurrenceSkippedAt: null,
        parentRecurringTaskId: null,
        tenantId: '11111111-1111-4111-8111-111111111111',
        organizationId: '22222222-2222-4222-8222-222222222222',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        ...overrides,
    } as Task;
}

function harness(options: { claimed?: boolean; logFails?: boolean; withLog?: boolean } = {}) {
    const tasks = {
        findDueRecurringTemplates: jest.fn(async () => [template()]),
        casClaimRecurrence: jest.fn(async () => options.claimed ?? true),
        create: jest.fn(async (data: Partial<Task>) => ({ ...data, id: 'inst-1' }) as Task),
    };
    const log = options.logFails
        ? jest.fn().mockRejectedValue(new Error('activity store down'))
        : jest.fn().mockResolvedValue({});
    const withLog = options.withLog ?? true;
    const activityLog = withLog ? { log } : undefined;
    const service = new TaskRecurrenceDispatcherService(
        tasks as never,
        { nextSlug: jest.fn().mockResolvedValue(42) } as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        activityLog as never,
    );
    return { service, tasks, log };
}

describe('TaskRecurrenceDispatcherService fire activity row', () => {
    it('writes TASK_RECURRENCE_FIRED on the template for its owner, in its workspace', async () => {
        const h = harness();

        const summary = await h.service.dispatchDue(50, NOW);

        expect(summary.spawned).toBe(1);
        expect(h.log).toHaveBeenCalledTimes(1);
        const entry = h.log.mock.calls[0][0];
        expect(entry).toMatchObject({
            userId: 'u1',
            tenantId: '11111111-1111-4111-8111-111111111111',
            organizationId: '22222222-2222-4222-8222-222222222222',
            actionType: ActivityActionType.TASK_RECURRENCE_FIRED,
            action: ActivityActionType.TASK_RECURRENCE_FIRED,
            status: ActivityStatus.COMPLETED,
            summary: 'Created T-42 from the recurring task T-1',
        });
        expect(entry.details).toEqual({
            source: 'schedule',
            scheduleId: 'recurring_task:tmpl-1',
            scheduledFor: SLOT.toISOString(),
            nextOccurrenceAt: NEXT_SLOT,
            instanceId: 'inst-1',
            instanceSlug: 'T-42',
            resourceType: 'task',
            resourceId: 'tmpl-1',
        });
    });

    it('writes nothing when another dispatcher claimed the slot first', async () => {
        const h = harness({ claimed: false });

        const summary = await h.service.dispatchDue(50, NOW);

        expect(summary.spawned).toBe(0);
        expect(h.tasks.create).not.toHaveBeenCalled();
        expect(h.log).not.toHaveBeenCalled();
    });

    it('a failed activity write never fails the fire', async () => {
        const h = harness({ logFails: true });

        const summary = await h.service.dispatchDue(50, NOW);

        expect(summary).toMatchObject({ spawned: 1, failed: 0 });
        expect(h.log).toHaveBeenCalledTimes(1);
    });

    it('still fires without an activity log wired', async () => {
        const h = harness({ withLog: false });

        const summary = await h.service.dispatchDue(50, NOW);

        expect(summary).toMatchObject({ spawned: 1, failed: 0 });
        expect(h.tasks.create).toHaveBeenCalledTimes(1);
    });
});
