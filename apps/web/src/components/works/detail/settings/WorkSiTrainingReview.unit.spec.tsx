import { beforeEach, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkSiTrainingReview } from './WorkSiTrainingReview';

vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));

const { review, decide } = vi.hoisted(() => ({ review: vi.fn(), decide: vi.fn() }));
vi.mock('@/app/actions/dashboard/work-si', () => ({
    reviewWorkSiTraining: review,
    decideWorkSiTraining: decide,
}));
vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
    useFormatter: () => ({ dateTime: () => '12:00', number: (n: number) => String(n) }),
}));

const initial = {
    releaseId: 'current',
    revision: 2,
    digest: 'proof',
    examples: [
        {
            prompt: 'What does Clock do?',
            answer: 'Tracks hours.',
            sourceRef: 'a',
            rightsRef: 'lic1',
        },
        {
            prompt: 'What does Timer do?',
            answer: 'Times meetings.',
            sourceRef: 'b',
            rightsRef: 'lic2',
        },
    ],
};
beforeEach(() => {
    vi.resetAllMocks();
    review.mockResolvedValue(initial);
});

it('requires separate rights confirmation and submits only the chosen identifiers, then withdraws', async () => {
    decide
        .mockResolvedValueOnce({
            ...initial,
            revision: 3,
            approval: { sourceRefs: ['a'], consentRef: 'receipt', expiresAt: 2000000000 },
        })
        .mockResolvedValueOnce({ ...initial, revision: 4 });
    render(<WorkSiTrainingReview workId="demo" releaseId="current" />);
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('review'));
    fireEvent.click(await screen.findByText('What does Clock do?'));
    expect(screen.getByText('approve').closest('button')?.disabled).toBe(true);
    fireEvent.click(screen.getByText('rights'));
    fireEvent.click(screen.getByText('approve'));
    await screen.findByText('active');
    expect(decide).toHaveBeenCalledWith('demo', {
        action: 'approve',
        revision: 2,
        digest: 'proof',
        confirmRights: true,
        sourceRefs: ['a'],
    });
    expect(screen.queryByText('Times meetings.')).toBeNull();
    fireEvent.click(screen.getByText('withdraw'));
    await screen.findByText('withdrawn');
    expect(decide).toHaveBeenLastCalledWith('demo', { action: 'withdraw', revision: 3 });
    expect(screen.getByText('approve').closest('button')?.disabled).toBe(true);
});

it('clears stale previews and does not send a decision for a different release', async () => {
    render(<WorkSiTrainingReview workId="demo" releaseId="changed" />);
    fireEvent.click(screen.getByText('review'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.queryByText('What does Clock do?')).toBeNull();
    expect(decide).not.toHaveBeenCalled();
});

it('reports a reviewed job separately from authorization and clears it on a failed refresh', async () => {
    const active = {
        ...initial,
        approval: { sourceRefs: ['a'], consentRef: 'receipt', expiresAt: 2000000000 },
        progress: {
            stage: 'preparing',
            attempt: 1,
            provider: 'local',
            reservedUnits: 1024,
            wiped: false,
        },
    };
    review
        .mockResolvedValueOnce(active)
        .mockResolvedValueOnce({
            ...active,
            progress: {
                ...active.progress,
                stage: 'registered',
                wiped: true,
                usage: { units: 50, microUsd: 100 },
            },
        })
        .mockResolvedValueOnce({ ...active, progress: null });
    render(<WorkSiTrainingReview workId="demo" releaseId="current" />);
    fireEvent.click(screen.getByText('review'));
    await screen.findByText('stage.preparing');
    expect(screen.getByText('reserved')).toBeTruthy();
    expect(screen.getByText('wipePending')).toBeTruthy();
    fireEvent.click(screen.getByText('refresh'));
    await screen.findByText('stage.registered');
    expect(screen.getByText('measured')).toBeTruthy();
    expect(screen.getByText('wiped')).toBeTruthy();
    fireEvent.click(screen.getByText('refresh'));
    await screen.findByText('unavailable');
    expect(screen.queryByText('measured')).toBeNull();
    expect(screen.getByText('withdraw').closest('button')?.disabled).toBe(false);
    expect(decide).not.toHaveBeenCalled();
});
