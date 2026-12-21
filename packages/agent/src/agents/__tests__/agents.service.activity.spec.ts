import { NotFoundException } from '@nestjs/common';
import { AgentsService } from '../agents.service';
import { Agent, AgentScope, AgentStatus } from '../../entities/agent.entity';
import { ActivityActionType, ActivityStatus } from '../../entities/activity-log.types';
import type { ActivityLogService } from '../../activity-log/activity-log.service';

/**
 * The created / archived / deleted activity rows. The docs list them and the
 * per-Agent feed (`GET /agents/:id/events`) reads AGENT_CREATED and
 * AGENT_ARCHIVED, but nothing wrote them: Marie archived an agent and her
 * Activity page showed nothing.
 */
function makeAgent(overrides: Partial<Agent> = {}): Agent {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        userId: 'u1',
        scope: AgentScope.TENANT,
        name: 'Scout',
        slug: 'scout',
        status: AgentStatus.ACTIVE,
        contentHash: 'hash-1',
        tenantId: 't1',
        organizationId: 'o1',
        ...overrides,
    } as Agent;
}

function makeService(activityLog?: Pick<ActivityLogService, 'log'>) {
    const agents = {
        findByIdAndUser: jest.fn(),
        findByUserIdAndSlug: jest.fn().mockResolvedValue(null),
        create: jest.fn(async (row: Partial<Agent>) =>
            makeAgent({ ...row, status: AgentStatus.DRAFT }),
        ),
        archiveById: jest.fn().mockResolvedValue(undefined),
        deleteById: jest.fn().mockResolvedValue(undefined),
    };
    const memberships = {
        replaceForAgent: jest.fn(),
        deleteByAgentId: jest.fn().mockResolvedValue(undefined),
    };
    const budgets = { deleteByAgentId: jest.fn().mockResolvedValue(undefined) };
    const u = undefined;
    const service = new AgentsService(
        agents as never,
        memberships as never,
        budgets as never,
        u,
        u,
        u,
        u,
        u,
        u,
        u,
        u,
        u,
        activityLog as ActivityLogService | undefined,
    );
    return { service, agents };
}

describe('AgentsService activity rows', () => {
    const scope = { tenantId: 't1', organizationId: 'o1' };

    it('writes AGENT_CREATED for the creator, in the Agent scope', async () => {
        const log = jest.fn().mockResolvedValue({});
        const { service } = makeService({ log });

        const dto = await service.create('u1', { scope: AgentScope.TENANT, name: 'Scout' }, scope);

        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith({
            userId: 'u1',
            tenantId: 't1',
            organizationId: 'o1',
            action: ActivityActionType.AGENT_CREATED,
            actionType: ActivityActionType.AGENT_CREATED,
            status: ActivityStatus.COMPLETED,
            summary: `agent ${dto.id} — ${ActivityActionType.AGENT_CREATED}`,
            actorLabel: 'Scout',
            details: {
                status: AgentStatus.DRAFT,
                scope: AgentScope.TENANT,
                resourceType: 'agent',
                resourceId: dto.id,
            },
        });
    });

    it('writes AGENT_ARCHIVED with the status it left', async () => {
        const log = jest.fn().mockResolvedValue({});
        const { service, agents } = makeService({ log });
        const agent = makeAgent();
        agents.findByIdAndUser.mockResolvedValue(agent);

        await expect(service.archive('u1', agent.id, scope)).resolves.toEqual({ archived: true });

        expect(agents.archiveById).toHaveBeenCalledWith(agent.id);
        expect(log).toHaveBeenCalledTimes(1);
        const entry = log.mock.calls[0][0];
        expect(entry.actionType).toBe(ActivityActionType.AGENT_ARCHIVED);
        expect(entry.userId).toBe('u1');
        expect(entry.details).toEqual({
            status: AgentStatus.ARCHIVED,
            previousStatus: AgentStatus.ACTIVE,
            resourceType: 'agent',
            resourceId: agent.id,
        });
    });

    it('writes no second AGENT_ARCHIVED for an Agent that is already archived', async () => {
        const log = jest.fn().mockResolvedValue({});
        const { service, agents } = makeService({ log });
        agents.findByIdAndUser.mockResolvedValue(makeAgent({ status: AgentStatus.ARCHIVED }));

        await service.archive('u1', makeAgent().id, scope);

        expect(log).not.toHaveBeenCalled();
    });

    it('writes AGENT_DELETED after the delete, keeping the name and last content hash', async () => {
        const log = jest.fn().mockResolvedValue({});
        const { service, agents } = makeService({ log });
        const agent = makeAgent({ status: AgentStatus.ARCHIVED });
        agents.findByIdAndUser.mockResolvedValue(agent);

        await expect(service.deleteHard('u1', agent.id, scope)).resolves.toEqual({
            deleted: true,
        });

        expect(agents.deleteById).toHaveBeenCalledWith(agent.id);
        const deleteOrder = agents.deleteById.mock.invocationCallOrder[0];
        expect(log.mock.invocationCallOrder[0]).toBeGreaterThan(deleteOrder);
        const entry = log.mock.calls[0][0];
        expect(entry.actionType).toBe(ActivityActionType.AGENT_DELETED);
        expect(entry.actorLabel).toBe('Scout');
        expect(entry.details).toEqual({
            previousStatus: AgentStatus.ARCHIVED,
            contentHash: 'hash-1',
            resourceType: 'agent',
            resourceId: agent.id,
        });
    });

    it('writes nothing for an Agent the caller does not own', async () => {
        const log = jest.fn().mockResolvedValue({});
        const { service, agents } = makeService({ log });
        agents.findByIdAndUser.mockResolvedValue(null);

        await expect(service.archive('u2', makeAgent().id, scope)).rejects.toThrow(
            NotFoundException,
        );
        await expect(service.deleteHard('u2', makeAgent().id, scope)).rejects.toThrow(
            NotFoundException,
        );

        expect(log).not.toHaveBeenCalled();
    });

    it('a failed activity write never fails the action', async () => {
        const log = jest.fn().mockRejectedValue(new Error('activity store down'));
        const { service, agents } = makeService({ log });
        const agent = makeAgent();
        agents.findByIdAndUser.mockResolvedValue(agent);

        await expect(
            service.create('u1', { scope: AgentScope.TENANT, name: 'Scout' }, scope),
        ).resolves.toMatchObject({ name: 'Scout' });
        await expect(service.archive('u1', agent.id, scope)).resolves.toEqual({ archived: true });
        await expect(service.deleteHard('u1', agent.id, scope)).resolves.toEqual({
            deleted: true,
        });
        expect(log).toHaveBeenCalledTimes(3);
    });

    it('still creates, archives and deletes without an activity log wired', async () => {
        const { service, agents } = makeService();
        const agent = makeAgent();
        agents.findByIdAndUser.mockResolvedValue(agent);

        await expect(
            service.create('u1', { scope: AgentScope.TENANT, name: 'Scout' }),
        ).resolves.toMatchObject({ name: 'Scout' });
        await expect(service.archive('u1', agent.id)).resolves.toEqual({ archived: true });
        await expect(service.deleteHard('u1', agent.id)).resolves.toEqual({ deleted: true });
    });
});
