import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const { getRunMock } = vi.hoisted(() => ({ getRunMock: vi.fn() }));

vi.mock('@/app/actions/agents', () => ({ getAgentRunDetailAction: getRunMock }));

import { useAgentRunEnd } from './use-agent-run-end';

async function nextPoll() {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
    });
}

describe('useAgentRunEnd', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        getRunMock.mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('reads nothing while no run was started', async () => {
        const onEnded = vi.fn();
        renderHook(() => useAgentRunEnd('agent-1', null, onEnded));

        await nextPoll();
        await nextPoll();

        expect(getRunMock).not.toHaveBeenCalled();
        expect(onEnded).not.toHaveBeenCalled();
    });

    it('waits while the run is queued or running, then says it ended', async () => {
        getRunMock
            .mockResolvedValueOnce({ id: 'run-1', status: 'queued' })
            .mockResolvedValueOnce({ id: 'run-1', status: 'running' })
            .mockResolvedValueOnce({ id: 'run-1', status: 'completed' });
        const onEnded = vi.fn();
        renderHook(() => useAgentRunEnd('agent-1', 'run-1', onEnded));

        await nextPoll();
        await nextPoll();
        expect(onEnded).not.toHaveBeenCalled();

        await nextPoll();
        expect(getRunMock).toHaveBeenCalledWith('agent-1', 'run-1');
        expect(onEnded).toHaveBeenCalledTimes(1);
    });

    it.each(['failed', 'cancelled'])('says a %s run ended', async (status) => {
        getRunMock.mockResolvedValueOnce({ id: 'run-1', status });
        const onEnded = vi.fn();
        renderHook(() => useAgentRunEnd('agent-1', 'run-1', onEnded));

        await nextPoll();

        expect(onEnded).toHaveBeenCalledTimes(1);
    });

    it('keeps polling after a read fails', async () => {
        getRunMock
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce({ id: 'run-1', status: 'completed' });
        const onEnded = vi.fn();
        renderHook(() => useAgentRunEnd('agent-1', 'run-1', onEnded));

        await nextPoll();
        expect(onEnded).not.toHaveBeenCalled();

        await nextPoll();
        expect(onEnded).toHaveBeenCalledTimes(1);
    });

    it('stops polling once it is unmounted', async () => {
        getRunMock.mockResolvedValue({ id: 'run-1', status: 'running' });
        const { unmount } = renderHook(() => useAgentRunEnd('agent-1', 'run-1', vi.fn()));

        await nextPoll();
        unmount();
        await nextPoll();

        expect(getRunMock).toHaveBeenCalledTimes(1);
    });
});
