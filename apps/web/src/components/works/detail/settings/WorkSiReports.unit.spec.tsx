import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ReportAnswer } from '@/components/ai/conversations/ReportAnswer';
import { WorkSiReports } from './WorkSiReports';

const actions = vi.hoisted(() => ({
    getWorkSiFeedback: vi.fn(),
    reportWorkSiAnswer: vi.fn(),
    resolveWorkSiFeedback: vi.fn(),
}));
vi.mock('@/app/actions/dashboard/work-si', () => actions);
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/components/ui/button', () => ({
    Button: ({ loading: _, ...props }: Record<string, unknown>) => <button {...props} />,
}));
const ticket = {
    target: 'work' as const,
    nonce: 'nonce',
    sources: ['clock'],
    mac: 'signed',
    expiresAt: 123,
};
const report = { target: 'work', id: 'issue', reason: 'citation', sources: ['clock'] };
beforeEach(() => {
    vi.resetAllMocks();
});

it('sends one structured reason and no conversation', async () => {
    actions.reportWorkSiAnswer.mockResolvedValue({ submitted: true });
    render(<ReportAnswer workId="demo" ticket={ticket} />);
    fireEvent.click(screen.getByText('flag'));
    expect(screen.getByText('send')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('citation'));
    fireEvent.click(screen.getByText('send'));
    expect(await screen.findByText('sent')).toBeVisible();
    expect(actions.reportWorkSiAnswer.mock.calls).toEqual([['demo', ticket, 'citation']]);
    expect(screen.queryByText('send')).toBeNull();
});

it('never shows reports from a different release', async () => {
    actions.getWorkSiFeedback.mockResolvedValue({ releaseId: 'older', reports: [report] });
    render(<WorkSiReports workId="demo" releaseId="current" />);
    fireEvent.click(screen.getByText('queue'));
    expect(await screen.findByRole('alert')).toHaveTextContent('loadingError');
    expect(screen.queryByText('citation')).toBeNull();
});

it.each(['dismissed', 'reviewed'])(
    'reloads only after the owner has marked the report %s',
    async (decision) => {
        actions.getWorkSiFeedback
            .mockResolvedValueOnce({ releaseId: 'current', reports: [report] })
            .mockResolvedValueOnce({ releaseId: 'current', reports: [] });
        actions.resolveWorkSiFeedback.mockResolvedValue({ decision });
        render(<WorkSiReports workId="demo" releaseId="current" />);
        fireEvent.click(screen.getByText('queue'));
        expect(await screen.findByText('citation')).toBeVisible();
        fireEvent.click(screen.getByText(decision));
        await waitFor(() => expect(screen.getByText('done')).toBeVisible());
        expect(actions.resolveWorkSiFeedback.mock.calls).toEqual([['demo', 'issue', decision]]);
        expect(screen.queryByText('citation')).toBeNull();
    },
);

it('drops a stale list after a rejected decision', async () => {
    actions.getWorkSiFeedback.mockResolvedValue({ releaseId: 'current', reports: [report] });
    actions.resolveWorkSiFeedback.mockRejectedValue(new Error('changed'));
    render(<WorkSiReports workId="demo" releaseId="current" />);
    fireEvent.click(screen.getByText('queue'));
    fireEvent.click(await screen.findByText('reviewed'));
    expect(await screen.findByRole('alert')).toHaveTextContent('saveError');
    expect(screen.queryByText('citation')).toBeNull();
});
