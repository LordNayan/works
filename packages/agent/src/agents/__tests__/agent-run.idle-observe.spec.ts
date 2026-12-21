import { AgentRunService } from '../agent-run.service';
import { PromptAssemblerService } from '../prompt-assembler.service';
import {
    AgentAvatarMode,
    AgentIdleBehavior,
    AgentScope,
    AgentStatus,
} from '../../entities/agent.entity';
import type { Agent } from '../../entities/agent.entity';
import type { AgentAiDispatchFacade, AgentAiDispatchResult } from '../agent-ai-dispatch-facade';
import type { AgentToolDescriptor, AgentToolService } from '../agent-tool.service';

/**
 * agents/spec.md §5.2: the idle tick of an `observe` Agent only reads.
 *
 * A scheduled heartbeat with no open Task assigned is offered the reading
 * tools alone and told the tick is read-only. Run now, a heartbeat with
 * assigned work, Task runs and every `propose` Agent keep the tools and the
 * prompt they had.
 */

function makeAgent(over: Partial<Agent> = {}): Agent {
    return {
        id: 'watcher-1',
        userId: 'u1',
        scope: AgentScope.TENANT,
        missionId: null,
        ideaId: null,
        workId: null,
        name: 'Watcher',
        slug: 'watcher',
        title: null,
        capabilities: null,
        aiProviderId: null,
        modelId: 'gpt-4o-mini',
        maxSkillContextTokens: 4000,
        status: AgentStatus.RUNNING,
        permissions: {
            canCreateAgents: true,
            canAssignTasks: true,
            canEditSkills: true,
            canEditAgentFiles: true,
            canSpend: true,
            canCommitToRepo: true,
            canOpenPullRequests: true,
            canCallExternalTools: true,
        },
        targets: null,
        heartbeatCadence: '*/15 * * * *',
        idleBehavior: AgentIdleBehavior.OBSERVE,
        nextHeartbeatAt: null,
        lastRunAt: null,
        lastRunStatus: null,
        errorCount: 0,
        pauseAfterFailures: 3,
        avatarMode: AgentAvatarMode.INITIALS,
        avatarIcon: null,
        avatarImageUploadId: null,
        soulMd: '# Who I am\nI keep an eye on the launch.',
        agentsMd: null,
        heartbeatMd: '# Each tick\nOpen a Task when something is off.',
        toolsMd: null,
        agentYml: null,
        contentHash: null,
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-01'),
        ...over,
    } as Agent;
}

function descriptor(name: string, invoke = jest.fn().mockResolvedValue({ ok: true })) {
    return {
        name,
        description: name,
        parameters: { type: 'object', properties: {} },
        invoke,
    } as unknown as AgentToolDescriptor;
}

function aiResponse(over: Partial<AgentAiDispatchResult> = {}): AgentAiDispatchResult {
    return {
        text: 'Observed: nothing new on the launch board.',
        toolCalls: [],
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
        model: 'gpt-4o-mini',
        ...over,
    };
}

/** What a fully permissioned Agent is offered today, reads and writes mixed. */
const FULL_SURFACE = [
    'getActivity',
    'getKbDocument',
    'createTask',
    'commentOnTask',
    'editAgentFile',
    'commitToRepo',
    'messageAgent',
    'sendEmail',
    'searchWeb',
    'createSubAgent',
];

describe('AgentRunService: idle heartbeat of an observe Agent', () => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    let agents: any;
    let runs: any;
    let runLogs: any;
    let ai: jest.Mocked<AgentAiDispatchFacade>;
    let invokes: Record<string, jest.Mock>;

    beforeEach(() => {
        agents = {
            findById: jest.fn().mockResolvedValue(makeAgent()),
            hasOpenAssignedTasks: jest.fn().mockResolvedValue(false),
        };
        runs = {
            findById: jest
                .fn()
                .mockResolvedValue({ id: 'run-1', triggerKind: 'heartbeat', status: 'running' }),
            findByAgent: jest.fn().mockResolvedValue([]),
            markFailed: jest.fn().mockResolvedValue(undefined),
            markCompleted: jest.fn().mockResolvedValue(undefined),
        };
        runLogs = { append: jest.fn().mockResolvedValue(undefined) };
        ai = { dispatch: jest.fn().mockResolvedValue(aiResponse()) };
        invokes = Object.fromEntries(
            FULL_SURFACE.map((name) => [name, jest.fn().mockResolvedValue({ ok: true })]),
        );
    });

    function makeSvc(): AgentRunService {
        const toolService = {
            resolveAllowedTools: jest
                .fn()
                .mockReturnValue(FULL_SURFACE.map((name) => descriptor(name, invokes[name]))),
        };
        return new AgentRunService(
            agents,
            runs,
            runLogs,
            { findByAgentId: jest.fn().mockResolvedValue(null) } as any,
            new PromptAssemblerService(),
            { resolveActive: jest.fn().mockResolvedValue([]) } as any,
            { log: jest.fn().mockResolvedValue(undefined) } as any,
            undefined,
            undefined,
            toolService as unknown as AgentToolService,
            ai,
        );
    }

    const offeredTools = (): string[] =>
        (ai.dispatch.mock.calls[0][0].tools ?? []).map((tool: { name: string }) => tool.name);
    const userMessage = (): string =>
        ai.dispatch.mock.calls[0][0].messages.find((m: { role: string }) => m.role === 'user')
            .content;

    function heartbeat() {
        return makeSvc().execute({
            runId: 'run-1',
            agentId: 'watcher-1',
            userId: 'u1',
            kind: 'heartbeat',
        });
    }

    it('offers only the reading tools on a scheduled tick with nothing assigned', async () => {
        await heartbeat();

        expect(agents.hasOpenAssignedTasks).toHaveBeenCalledWith('watcher-1');
        expect(offeredTools()).toEqual(['getActivity', 'getKbDocument']);
    });

    it('tells the model the tick is read-only', async () => {
        await heartbeat();

        expect(userMessage()).toMatch(/this heartbeat is read-only/);
        expect(userMessage()).not.toMatch(/What's the next action/);
    });

    it('reaches no write tool when the model calls one anyway', async () => {
        ai.dispatch
            .mockResolvedValueOnce(
                aiResponse({
                    toolCalls: [
                        { id: 'tc1', name: 'createTask', args: { title: 'Fix the banner' } },
                        { id: 'tc2', name: 'commentOnTask', args: { body: 'Looks off' } },
                        { id: 'tc3', name: 'editAgentFile', args: { file: 'SOUL.md' } },
                    ],
                    finishReason: 'tool_calls',
                }),
            )
            .mockResolvedValueOnce(aiResponse());

        const result = await heartbeat();

        expect(result.status).toBe('dispatched');
        expect(invokes.createTask).not.toHaveBeenCalled();
        expect(invokes.commentOnTask).not.toHaveBeenCalled();
        expect(invokes.editAgentFile).not.toHaveBeenCalled();
    });

    it('still lets the model read', async () => {
        ai.dispatch
            .mockResolvedValueOnce(
                aiResponse({
                    toolCalls: [{ id: 'tc1', name: 'getActivity', args: {} }],
                    finishReason: 'tool_calls',
                }),
            )
            .mockResolvedValueOnce(aiResponse());

        await heartbeat();

        expect(invokes.getActivity).toHaveBeenCalledTimes(1);
    });

    it('records which tools were withheld in the run log', async () => {
        await heartbeat();

        expect(runLogs.append).toHaveBeenCalledWith(
            expect.objectContaining({
                runId: 'run-1',
                step: 'tools',
                metadata: expect.objectContaining({
                    idleBehavior: 'observe',
                    withheld: expect.arrayContaining(['createTask', 'commentOnTask']),
                }),
            }),
        );
    });

    it('keeps every tool and the usual prompt when a Task is assigned', async () => {
        agents.hasOpenAssignedTasks.mockResolvedValueOnce(true);

        await heartbeat();

        expect(offeredTools()).toEqual(FULL_SURFACE);
        expect(userMessage()).toMatch(/What's the next action/);
    });

    it('keeps every tool on Run now, without reading Tasks', async () => {
        runs.findById.mockResolvedValueOnce({
            id: 'run-1',
            triggerKind: 'manual',
            status: 'running',
        });

        await heartbeat();

        expect(offeredTools()).toEqual(FULL_SURFACE);
        expect(agents.hasOpenAssignedTasks).not.toHaveBeenCalled();
    });

    it('keeps every tool when the idle state cannot be read', async () => {
        agents.hasOpenAssignedTasks.mockRejectedValueOnce(new Error('DB down'));

        await heartbeat();

        expect(offeredTools()).toEqual(FULL_SURFACE);
    });

    it('leaves a Task run of an observe Agent unchanged', async () => {
        await makeSvc().execute({
            runId: 'run-1',
            agentId: 'watcher-1',
            userId: 'u1',
            kind: 'task',
            taskId: 't1',
            immediateInput: 'Check the launch banner.',
        });

        expect(agents.hasOpenAssignedTasks).not.toHaveBeenCalled();
        expect(offeredTools()).toEqual([...FULL_SURFACE, 'transitionTask']);
    });

    it.each([AgentIdleBehavior.PROPOSE, AgentIdleBehavior.NOOP])(
        'leaves a %s Agent heartbeat exactly as before',
        async (idleBehavior) => {
            agents.findById.mockResolvedValueOnce(makeAgent({ idleBehavior }));

            await heartbeat();

            expect(agents.hasOpenAssignedTasks).not.toHaveBeenCalled();
            expect(offeredTools()).toEqual(FULL_SURFACE);
            expect(userMessage()).toMatch(/What's the next action/);
        },
    );
});
