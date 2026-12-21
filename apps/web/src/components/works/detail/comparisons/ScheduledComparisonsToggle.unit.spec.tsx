import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Comparisons tab's "Generate on a schedule" switch: it writes the Work's
 * `comparisonsEnabled` (the flag `ComparisonSchedulerService` reads every 6 hours)
 * through its own action, and keeps the saved value when a save fails.
 *
 * `next-intl` resolves against the shipped `en.json`, so a missing key fails here.
 */
vi.mock('next-intl', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const bundle = JSON.parse(
        readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'messages', 'en.json'), 'utf8'),
    ) as Record<string, unknown>;
    const resolve = (path: string): unknown =>
        path.split('.').reduce<unknown>((node, segment) => {
            if (node && typeof node === 'object') {
                return (node as Record<string, unknown>)[segment];
            }
            return undefined;
        }, bundle);
    return {
        useTranslations: (namespace: string) => (key: string) => {
            const raw = resolve(`${namespace}.${key}`);
            if (typeof raw !== 'string') {
                throw new Error(`missing message ${namespace}.${key}`);
            }
            return raw;
        },
    };
});

const mocks = vi.hoisted(() => ({
    setScheduledComparisons: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('@/app/actions/dashboard/comparisons', () => ({
    setScheduledComparisons: mocks.setScheduledComparisons,
}));

import { ScheduledComparisonsToggle } from './ScheduledComparisonsToggle';

const WORK_ID = 'work-1';

function theSwitch(): HTMLElement {
    return screen.getByTestId('scheduled-comparisons-switch');
}

describe('ScheduledComparisonsToggle', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('shows the saved value with its label and explanation', () => {
        render(<ScheduledComparisonsToggle workId={WORK_ID} initialEnabled={false} />);

        expect(theSwitch().getAttribute('aria-checked')).toBe('false');
        expect(screen.getByText('Generate on a schedule')).toBeTruthy();
        expect(screen.getByText(/Checked every 6 hours/)).toBeTruthy();
    });

    it('turns scheduled generation on for this Work and says so', async () => {
        mocks.setScheduledComparisons.mockResolvedValue({ success: true });
        render(<ScheduledComparisonsToggle workId={WORK_ID} initialEnabled={false} />);

        await userEvent.click(theSwitch());

        expect(mocks.setScheduledComparisons).toHaveBeenCalledWith(WORK_ID, true);
        await waitFor(() => expect(theSwitch().getAttribute('aria-checked')).toBe('true'));
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Scheduled comparisons turned on');
    });

    it('turns it off again', async () => {
        mocks.setScheduledComparisons.mockResolvedValue({ success: true });
        render(<ScheduledComparisonsToggle workId={WORK_ID} initialEnabled />);

        await userEvent.click(theSwitch());

        expect(mocks.setScheduledComparisons).toHaveBeenCalledWith(WORK_ID, false);
        await waitFor(() => expect(theSwitch().getAttribute('aria-checked')).toBe('false'));
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Scheduled comparisons turned off');
    });

    it('keeps the switch disabled while the save is in flight', async () => {
        let finish: (value: { success: boolean }) => void = () => {};
        mocks.setScheduledComparisons.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            }),
        );
        render(<ScheduledComparisonsToggle workId={WORK_ID} initialEnabled={false} />);

        await userEvent.click(theSwitch());

        expect((theSwitch() as HTMLButtonElement).disabled).toBe(true);
        finish({ success: true });
        await waitFor(() => expect((theSwitch() as HTMLButtonElement).disabled).toBe(false));
    });

    it('keeps the saved value and shows the reason when the API refuses', async () => {
        mocks.setScheduledComparisons.mockResolvedValue({ success: false, error: 'Not allowed' });
        render(<ScheduledComparisonsToggle workId={WORK_ID} initialEnabled={false} />);

        await userEvent.click(theSwitch());

        await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Not allowed'));
        expect(theSwitch().getAttribute('aria-checked')).toBe('false');
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('falls back to its own message when the save throws', async () => {
        mocks.setScheduledComparisons.mockRejectedValue(new Error('network'));
        render(<ScheduledComparisonsToggle workId={WORK_ID} initialEnabled={false} />);

        await userEvent.click(theSwitch());

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith("Couldn't save the schedule. Try again."),
        );
        expect(theSwitch().getAttribute('aria-checked')).toBe('false');
    });
});
