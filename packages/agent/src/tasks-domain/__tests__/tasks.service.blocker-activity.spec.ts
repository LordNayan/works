import { NotFoundException } from '@nestjs/common';
import { TasksService } from '../tasks.service';
import { TaskStatus, type Task } from '../../entities/task.entity';
import { ActivityActionType, ActivityStatus } from '../../entities/activity-log.types';

/**
 * Removing a blocker writes TASK_BLOCKER_REMOVED, the row adding one has
 * always had. Before, Marie could see "blocked by T-2" appear on her
 * Activity page and never see it go.
 */
type TasksServiceCtor = new (...args: unknown[]) => TasksService;

const TASK_ID = 'task-1';
const BLOCK_ID = 'block-row';

function makeTask(overrides: Partial<Task> = {}): Task {
    return {
        id: TASK_ID,
        userId: 'user-1',
        slug: 'T-1',
        title: 'Ship the release notes',
        status: TaskStatus.BLOCKED,
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        ...overrides,
    } as Task;
}

function makeService(options: { withDomainEvents?: boolean; logFails?: boolean } = {}) {
    const log = options.logFails
        ? jest.fn().mockRejectedValue(new Error('activity store down'))
        : jest.fn().mockResolvedValue({});
    const tasks = { findByIdAndUser: jest.fn().mockResolvedValue(makeTask()) };
    const blocks = {
        removeForTask: jest.fn().mockResolvedValue(true),
        findByTaskId: jest
            .fn()
            .mockResolvedValue([{ id: BLOCK_ID, taskId: TASK_ID, blockedByTaskId: 'task-2' }]),
    };
    const transitions = { recheckUnblockFor: jest.fn().mockResolvedValue(undefined) };
    const domainEvents = {
        transaction: jest.fn(<R>(fn: (manager: unknown) => Promise<R>) => fn({})),
        child: jest.fn().mockResolvedValue(undefined),
    };
    const args: unknown[] = new Array(28).fill(undefined);
    args[0] = tasks;
    args[4] = blocks;
    args[7] = transitions;
    args[8] = { log };
    if (options.withDomainEvents) {
        args[24] = domainEvents;
    }
    const service = new (TasksService as unknown as TasksServiceCtor)(...args);
    return { service, log, blocks, transitions };
}

describe('TasksService.removeBlocker activity row', () => {
    it('writes TASK_BLOCKER_REMOVED for the caller, in the Task workspace', async () => {
        const { service, log } = makeService();

        await expect(service.removeBlocker('user-1', TASK_ID, BLOCK_ID)).resolves.toEqual({
            deleted: true,
        });

        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith({
            userId: 'user-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            action: ActivityActionType.TASK_BLOCKER_REMOVED,
            actionType: ActivityActionType.TASK_BLOCKER_REMOVED,
            status: ActivityStatus.COMPLETED,
            summary: `Task ${TASK_ID} — ${ActivityActionType.TASK_BLOCKER_REMOVED}`,
            details: { blockId: BLOCK_ID, resourceType: 'task', resourceId: TASK_ID },
        });
    });

    it('names the blocking Task when the removed row was read first', async () => {
        const { service, log } = makeService({ withDomainEvents: true });

        await service.removeBlocker('user-1', TASK_ID, BLOCK_ID);

        expect(log.mock.calls[0][0].details).toEqual({
            blockId: BLOCK_ID,
            blockedByTaskId: 'task-2',
            resourceType: 'task',
            resourceId: TASK_ID,
        });
    });

    it('writes nothing when the blocker is not on this Task', async () => {
        const { service, log, blocks } = makeService();
        blocks.removeForTask.mockResolvedValueOnce(false);

        await expect(service.removeBlocker('user-1', TASK_ID, BLOCK_ID)).rejects.toThrow(
            NotFoundException,
        );

        expect(log).not.toHaveBeenCalled();
    });

    it('a failed activity write never fails the removal', async () => {
        const { service, transitions } = makeService({ logFails: true });

        await expect(service.removeBlocker('user-1', TASK_ID, BLOCK_ID)).resolves.toEqual({
            deleted: true,
        });
        expect(transitions.recheckUnblockFor).toHaveBeenCalledWith(TASK_ID);
    });
});
