// The Work's owner row names the role the owner holds: after an owner claim that is
// the claimant, while whoever created the Work stays on as a Manager.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import type { Work, WorkOwner } from '@/lib/api';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { MembersList } from './MembersList';

vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('@/app/actions/dashboard/members', () => ({
    updateMemberRole: vi.fn(),
    removeMember: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

const OWNER: WorkOwner = { id: 'user-2', username: 'sam', email: 'sam@example.com' };
const WORK = { id: 'work-1', userRole: 'owner' } as unknown as Work;

function renderIn(locale: string) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)}>
            <MembersList
                work={WORK}
                members={[]}
                owner={OWNER}
                onMemberRemoved={vi.fn()}
                onMemberUpdated={vi.fn()}
            />
        </NextIntlClientProvider>,
    );
}

describe('MembersList owner row', () => {
    it('labels the owner as Owner', () => {
        renderIn('en');

        expect(screen.getByText('sam')).toBeInTheDocument();
        expect(screen.getByText('Owner')).toBeInTheDocument();
        expect(screen.queryByText('Creator')).not.toBeInTheDocument();
    });

    it('labels the owner in the page language', () => {
        renderIn('de');

        expect(screen.getByText('Eigentümer')).toBeInTheDocument();
    });
});
