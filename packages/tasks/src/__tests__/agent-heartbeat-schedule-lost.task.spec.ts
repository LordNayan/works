import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

/**
 * A heartbeat cadence with no upcoming time.
 *
 * `computeNextHeartbeat` answers null for a cadence that does not parse or
 * never matches again (a 29 February cron after its last leap day). The
 * worker used to release such an Agent as `active` with a null slot, so it
 * never ran again and every surface read it as idle. It now asks the
 * dispatcher to pause it with the schedule as its stated reason. A manual
 * Agent answers null by design and is released exactly as before.
 */
const {
    taskMock,
    createApplicationContextMock,
    computeNextHeartbeatMock,
    StubInternalModule,
    AgentRepositoryToken,
    AgentRunRepositoryToken,
    AgentRunServiceToken,
    AgentScheduleDispatcherServiceToken,
} = vi.hoisted(() => {
    class StubInternalModule {}
    class AgentRepositoryToken {}
    class AgentRunRepositoryToken {}
    class AgentRunServiceToken {}
    class AgentScheduleDispatcherServiceToken {}
    return {
        taskMock: vi.fn(),
        createApplicationContextMock: vi.fn(),
        computeNextHeartbeatMock: vi.fn(),
        StubInternalModule,
        AgentRepositoryToken,
        AgentRunRepositoryToken,
        AgentRunServiceToken,
        AgentScheduleDispatcherServiceToken,
    };
});

vi.mock('@trigger.dev/sdk', () => ({
    task: taskMock,
    schedules: { task: vi.fn() },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@nestjs/core', () => ({
    NestFactory: { createApplicationContext: createApplicationContextMock },
}));

vi.mock('@ever-works/agent/database', () => ({
    AgentRepository: AgentRepositoryToken,
    AgentRunRepository: AgentRunRepositoryToken,
}));

vi.mock('@ever-works/agent/agents', () => ({
    AgentRunService: AgentRunServiceToken,
    AgentScheduleDispatcherService: AgentScheduleDispatcherServiceToken,
    computeNextHeartbeat: computeNextHeartbeatMock,
    isScheduledCadence: (cadence: string | null) => Boolean(cadence) && cadence !== 'manual',
}));

vi.mock('../trigger/worker/modules/trigger-internal.module', () => ({
    TriggerInternalModule: StubInternalModule,
}));

vi.mock('../trigger/worker/trigger-logger', () => ({
    createTriggerLogger: vi.fn().mockReturnValue({ __kind: 'trigger-logger' }),
}));

type TaskConfig = {
    id: string;
    run: (payload: any, params?: any) => Promise<any>;
    onFailure: (params: { payload: any; error: unknown }) => Promise<void>;
};

const OWNER = '11111111-1111-4111-8111-111111111111';
const AGENT_ID = '22222222-2222-4222-8222-222222222222';
const LEAP_DAY = '0 9 29 2 *';

describe('agentHeartbeatTask — a cadence with no upcoming time', () => {
    let agents: any;
    let runs: any;
    let runner: any;
    let dispatcher: any;
    let registeredConfig: TaskConfig;

    beforeAll(async () => {
        vi.resetModules();
        await import('../tasks/trigger/agent-heartbeat.task');
        const lastCall = taskMock.mock.calls[taskMock.mock.calls.length - 1];
        registeredConfig = lastCall[0] as TaskConfig;
    });

    function agentWith(cadence: string | null) {
        const agent = { id: AGENT_ID, userId: OWNER, heartbeatCadence: cadence };
        agents.findById.mockResolvedValue(agent);
    }

    beforeEach(() => {
        vi.clearAllMocks();
        computeNextHeartbeatMock.mockReturnValue(null);

        agents = {
            findById: vi.fn(),
            releaseAfterRun: vi.fn().mockResolvedValue(undefined),
            incrementErrorCount: vi.fn().mockResolvedValue({ paused: false }),
        };
        agentWith(LEAP_DAY);
        runs = {
            findById: vi.fn().mockResolvedValue(null),
            findInFlightForAgent: vi.fn().mockResolvedValue(null),
            createQueued: vi.fn().mockResolvedValue({ id: 'run-1', status: 'queued' }),
            markStarted: vi.fn().mockResolvedValue(true),
            markCompleted: vi.fn().mockResolvedValue(undefined),
            markFailed: vi.fn().mockResolvedValue(undefined),
        };
        runner = { execute: vi.fn().mockResolvedValue({ status: 'dispatched' }) };
        dispatcher = { pauseForUnschedulableCadence: vi.fn().mockResolvedValue(true) };

        createApplicationContextMock.mockResolvedValue({
            useLogger: vi.fn(),
            get: vi.fn().mockImplementation((token: unknown) => {
                if (token === AgentRepositoryToken) return agents;
                if (token === AgentRunRepositoryToken) return runs;
                if (token === AgentRunServiceToken) return runner;
                if (token === AgentScheduleDispatcherServiceToken) return dispatcher;
                throw new Error(`Unexpected DI token: ${String(token)}`);
            }),
            close: vi.fn().mockResolvedValue(undefined),
        });
    });

    const payload = {
        agentId: AGENT_ID,
        userId: OWNER,
        scheduledFor: '2028-02-29T09:00:00Z',
    };
    const params = { ctx: { run: { id: 'run_abc' } } };
    const expectedPause = {
        agentId: AGENT_ID,
        userId: OWNER,
        cadence: LEAP_DAY,
        runId: 'run-1',
    };

    it('pauses the Agent after a completed run instead of leaving it idle', async () => {
        await registeredConfig.run(payload, params);

        expect(agents.releaseAfterRun).toHaveBeenCalledWith(AGENT_ID, null, 'completed');
        expect(dispatcher.pauseForUnschedulableCadence).toHaveBeenCalledTimes(1);
        expect(dispatcher.pauseForUnschedulableCadence).toHaveBeenCalledWith(expectedPause);
    });

    it('pauses the Agent after a cancelled run', async () => {
        runner.execute.mockResolvedValueOnce({ status: 'cancelled' });

        await registeredConfig.run(payload, params);

        expect(agents.releaseAfterRun).toHaveBeenCalledWith(AGENT_ID, null, 'cancelled');
        expect(dispatcher.pauseForUnschedulableCadence).toHaveBeenCalledWith(expectedPause);
    });

    it('pauses the Agent after a failed run that did not reach the failure threshold', async () => {
        runner.execute.mockResolvedValueOnce({ status: 'dispatch-failed' });

        await registeredConfig.run(payload, params);

        expect(agents.incrementErrorCount).toHaveBeenCalledWith(AGENT_ID, null);
        expect(dispatcher.pauseForUnschedulableCadence).toHaveBeenCalledWith(expectedPause);
    });

    it('leaves an Agent the failure threshold already stopped in its error status', async () => {
        runner.execute.mockResolvedValueOnce({ status: 'dispatch-failed' });
        agents.incrementErrorCount.mockResolvedValueOnce({ paused: true });

        await registeredConfig.run(payload, params);

        expect(dispatcher.pauseForUnschedulableCadence).not.toHaveBeenCalled();
    });

    it('pauses the Agent when its run was already terminal before the worker started', async () => {
        runs.findById.mockResolvedValueOnce({ id: 'run-1', agentId: AGENT_ID, status: 'failed' });

        await registeredConfig.run({ ...payload, runId: 'run-1' }, params);

        expect(runner.execute).not.toHaveBeenCalled();
        expect(dispatcher.pauseForUnschedulableCadence).toHaveBeenCalledWith(expectedPause);
    });

    it('pauses the Agent when the worker itself fails', async () => {
        runs.findById.mockResolvedValueOnce({ id: 'run-1', agentId: AGENT_ID, status: 'running' });

        await registeredConfig.onFailure({
            payload: { ...payload, runId: 'run-1' },
            error: new Error('worker crashed'),
        });

        expect(agents.incrementErrorCount).toHaveBeenCalledWith(AGENT_ID, null);
        expect(dispatcher.pauseForUnschedulableCadence).toHaveBeenCalledWith(expectedPause);
    });

    it('releases a manual Agent as before, without pausing it', async () => {
        agentWith('manual');

        await registeredConfig.run(payload, params);

        expect(agents.releaseAfterRun).toHaveBeenCalledWith(AGENT_ID, null, 'completed');
        expect(dispatcher.pauseForUnschedulableCadence).not.toHaveBeenCalled();
    });

    it('releases an Agent with no cadence as before, without pausing it', async () => {
        agentWith(null);

        await registeredConfig.run(payload, params);

        expect(dispatcher.pauseForUnschedulableCadence).not.toHaveBeenCalled();
    });

    it('never pauses an Agent whose cadence has a next time', async () => {
        const next = new Date('2032-02-29T09:00:00Z');
        computeNextHeartbeatMock.mockReturnValue(next);

        await registeredConfig.run(payload, params);

        expect(agents.releaseAfterRun).toHaveBeenCalledWith(AGENT_ID, next, 'completed');
        expect(dispatcher.pauseForUnschedulableCadence).not.toHaveBeenCalled();
    });
});
