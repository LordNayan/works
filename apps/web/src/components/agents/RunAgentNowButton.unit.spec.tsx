import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { runNowMock, runEndMock, toastSuccess, toastInfo, toastError } = vi.hoisted(() => ({
    runNowMock: vi.fn(),
    runEndMock: vi.fn(),
    toastSuccess: vi.fn(),
    toastInfo: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
}));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('sonner', () => ({
    toast: { success: toastSuccess, info: toastInfo, error: toastError },
}));
vi.mock('@/app/actions/agents', () => ({ runAgentNowAction: runNowMock }));
vi.mock('@/lib/hooks/use-agent-run-end', () => ({ useAgentRunEnd: runEndMock }));

import { RunAgentNowButton } from './RunAgentNowButton';

function runButton() {
    return screen.getByTestId('agent-run-now');
}

describe('RunAgentNowButton', () => {
    beforeEach(() => {
        runNowMock.mockReset();
        runEndMock.mockReset();
        toastSuccess.mockReset();
        toastInfo.mockReset();
        toastError.mockReset();
    });

    it.each(['active', 'error'] as const)('is enabled for a %s Agent', (status) => {
        render(<RunAgentNowButton agentId="agent-1" status={status} />);

        expect(runButton()).toBeEnabled();
        expect(runButton()).toHaveTextContent('runNow');
        expect(screen.queryByTestId('agent-run-now-reason')).toBeNull();
    });

    it.each([
        ['paused', 'runReasonPaused'],
        ['draft', 'runReasonDraft'],
        ['running', 'runReasonRunning'],
        ['archived', 'runReasonArchived'],
    ] as const)('is disabled for a %s Agent and says why', (status, reason) => {
        render(<RunAgentNowButton agentId="agent-1" status={status} />);

        expect(runButton()).toBeDisabled();
        const description = screen.getByTestId('agent-run-now-reason');
        expect(description).toHaveTextContent(reason);
        expect(runButton()).toHaveAttribute('aria-describedby', description.id);
        expect(screen.getByRole('tooltip')).toHaveTextContent(reason);
    });

    it('starts a run, confirms it and then holds the button while it runs', async () => {
        runNowMock.mockResolvedValueOnce({ ok: true, outcome: 'dispatched', runId: 'run-1' });
        render(<RunAgentNowButton agentId="agent-1" status="active" />);

        fireEvent.click(runButton());

        await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('runStarted'));
        expect(runNowMock).toHaveBeenCalledWith('agent-1');
        await waitFor(() => expect(runButton()).toBeDisabled());
        expect(screen.getByTestId('agent-run-now-reason')).toHaveTextContent('runReasonRunning');
    });

    it('watches the run it started and is available again once that run ends', async () => {
        runNowMock.mockResolvedValueOnce({ ok: true, outcome: 'dispatched', runId: 'run-1' });
        render(<RunAgentNowButton agentId="agent-1" status="active" />);
        expect(runEndMock).toHaveBeenLastCalledWith('agent-1', null, expect.any(Function));

        fireEvent.click(runButton());
        await waitFor(() => expect(runButton()).toBeDisabled());
        expect(runEndMock).toHaveBeenLastCalledWith('agent-1', 'run-1', expect.any(Function));

        const onEnded = runEndMock.mock.lastCall?.[2] as () => void;
        act(() => {
            onEnded();
        });

        expect(runButton()).toBeEnabled();
        expect(screen.queryByTestId('agent-run-now-reason')).toBeNull();
    });

    it('is busy while the request is in flight', async () => {
        let answerSkipped: () => void = () => {
            throw new Error('runAgentNowAction was not called');
        };
        runNowMock.mockReturnValueOnce(
            new Promise((done) => {
                answerSkipped = () => {
                    done({ ok: true, outcome: 'skipped', reason: 'already-claimed' });
                };
            }),
        );
        render(<RunAgentNowButton agentId="agent-1" status="active" />);

        fireEvent.click(runButton());

        await waitFor(() => expect(runButton()).toBeDisabled());
        answerSkipped();
        await waitFor(() => expect(toastInfo).toHaveBeenCalledWith('runAlreadyStarting'));
        expect(runButton()).toBeEnabled();
    });

    it.each([
        ['already-claimed', 'runAlreadyStarting'],
        ['concurrency-limit', 'runBusy'],
    ])('explains a %s skip and stays available', async (reason, message) => {
        runNowMock.mockResolvedValueOnce({ ok: true, outcome: 'skipped', reason });
        render(<RunAgentNowButton agentId="agent-1" status="active" />);

        fireEvent.click(runButton());

        await waitFor(() => expect(toastInfo).toHaveBeenCalledWith(message));
        expect(runButton()).toBeEnabled();
    });

    it("shows the API's refusal", async () => {
        runNowMock.mockResolvedValueOnce({
            ok: false,
            message: 'This agent is paused. Resume it first.',
        });
        render(<RunAgentNowButton agentId="agent-1" status="active" />);

        fireEvent.click(runButton());

        await waitFor(() =>
            expect(toastError).toHaveBeenCalledWith('This agent is paused. Resume it first.'),
        );
        expect(toastSuccess).not.toHaveBeenCalled();
        expect(runButton()).toBeEnabled();
    });

    it('falls back to a generic message when the action itself fails', async () => {
        runNowMock.mockRejectedValueOnce(new Error('network'));
        render(<RunAgentNowButton agentId="agent-1" status="active" />);

        fireEvent.click(runButton());

        await waitFor(() => expect(toastError).toHaveBeenCalledWith('runFailed'));
    });
});
