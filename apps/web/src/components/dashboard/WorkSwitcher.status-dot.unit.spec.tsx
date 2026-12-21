import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Work } from '@/lib/api/work';
import { GenerateStatusType } from '@/lib/api/enums';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { WorkSwitcher } from './WorkSwitcher';

/**
 * At 375 px the header leaves the Work switcher about 100 px. The status pill did not fit in any
 * language ("Nicht gestartet" ran over the search button), so below sm it shows as a dot named
 * after the status, and from sm up as the pill.
 */

const state = vi.hoisted(() => ({ work: null as Work | null }));

vi.mock('@/i18n/navigation', () => ({
    usePathname: () => '/works/work-1',
    getPathname: () => '/works/work-1',
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('nextjs-toploader/app', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/app/actions/dashboard/works', () => ({
    getWorks: () => Promise.resolve({ success: true, works: [] }),
    getWorkForStatusRefresh: () => Promise.resolve(null),
}));
vi.mock('@/lib/hooks/use-dashboard-current-work', () => ({
    useDashboardCurrentWork: () => state.work,
}));

function exampleWork(generateStatus?: Work['generateStatus']): Work {
    return {
        id: 'work-1',
        name: 'Example tools',
        slug: 'example-tools',
        generateStatus,
    } as Work;
}

function renderSwitcher(work: Work) {
    state.work = work;
    return render(
        <NextIntlClientProvider locale="de" messages={localeMessages('de')}>
            <WorkSwitcher />
        </NextIntlClientProvider>,
    );
}

describe('WorkSwitcher: the current Work status in the header', () => {
    afterEach(() => {
        cleanup();
    });

    it('shows a dot named after the status below sm and the pill from sm up', () => {
        renderSwitcher(exampleWork());

        const dot = screen.getByRole('img', { name: 'Nicht gestartet' });
        expect(dot).toHaveAttribute('title', 'Nicht gestartet');
        expect(dot).toHaveClass('h-2', 'w-2', 'rounded-full', 'sm:hidden', 'bg-slate-400');

        const pill = screen.getByText('Nicht gestartet');
        expect(pill).toHaveClass('hidden', 'sm:inline-flex', 'rounded-full', 'px-2', 'text-[11px]');
        expect(pill).toHaveClass('bg-slate-100', 'text-slate-600');
        expect(pill).not.toHaveClass('inline-flex');
    });

    it('names a Work generated with warnings in full on the dot, in the pill colour', () => {
        renderSwitcher(
            exampleWork({
                status: GenerateStatusType.GENERATED,
                warnings: ['A source could not be read'],
            } as Work['generateStatus']),
        );

        const dot = screen.getByRole('img', { name: 'Mit Warnungen generiert' });
        expect(dot).toHaveClass('bg-amber-500');
        expect(screen.getByText('Generiert')).toHaveClass('bg-amber-100/70', 'sm:inline-flex');
    });

    it('keeps the error details on the dot, which opens the same popup as the pill', () => {
        renderSwitcher(
            exampleWork({
                status: GenerateStatusType.ERROR,
                error: 'The data repository was not found',
            } as Work['generateStatus']),
        );

        const dot = screen.getByRole('img', { name: 'Fehler' });
        const trigger = dot.closest('[aria-haspopup]');
        expect(trigger).not.toBeNull();
        expect(trigger).toContainElement(screen.getByText('Fehler'));
    });
});
