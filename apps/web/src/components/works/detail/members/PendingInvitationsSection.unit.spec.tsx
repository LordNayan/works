import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkInvitation } from '@/lib/api/invitations';
import { localeMessages } from '@/lib/__tests__/locale-messages';

const mocks = vi.hoisted(() => ({ revokeInvitation: vi.fn() }));

vi.mock('@/app/actions/invitations', () => ({ revokeInvitation: mocks.revokeInvitation }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

import { PendingInvitationsSection } from './PendingInvitationsSection';

function invitation(overrides: Partial<WorkInvitation>): WorkInvitation {
    return {
        id: 'inv-1',
        role: 'manager',
        email: null,
        tokenExpiresAt: '2026-12-28T10:00:00.000Z',
        metadata: null,
        ...overrides,
    } as WorkInvitation;
}

const INVITATIONS = [
    invitation({ id: 'inv-1', role: 'manager', email: 'colleague@example.com' }),
    invitation({
        id: 'inv-2',
        role: 'owner-claim',
        metadata: { expectedProviderUsername: 'example-user' },
    }),
    invitation({ id: 'inv-3', role: 'viewer' }),
];

function renderSection(locale: string, invitations: WorkInvitation[] = INVITATIONS) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)} timeZone="UTC">
            <PendingInvitationsSection workId="work-1" invitations={invitations} canManage />
        </NextIntlClientProvider>,
    );
}

describe('PendingInvitationsSection', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => cleanup());

    it('lists the pending links in the language of the page', () => {
        renderSection('fr');

        expect(screen.getByText('Invitations en attente')).toBeInTheDocument();
        expect(
            screen.getByText("Liens à usage unique en attente d'acceptation."),
        ).toBeInTheDocument();
        expect(screen.getByText('(lien uniquement)')).toBeInTheDocument();
        expect(screen.getAllByText(/^Expire le /)).toHaveLength(3);
        expect(screen.getAllByRole('button', { name: 'Révoquer' })).toHaveLength(3);
        expect(screen.queryByText('Pending invitations')).toBeNull();
    });

    it('names each role as the rest of the page does, not by its internal id', () => {
        renderSection('fr');

        const rows = screen.getAllByRole('listitem');
        expect(within(rows[0]).getByText('Gestionnaire')).toBeInTheDocument();
        expect(within(rows[1]).getByText('Propriétaire (réclamation)')).toBeInTheDocument();
        expect(within(rows[1]).getByText('@example-user')).toBeInTheDocument();
        expect(within(rows[2]).getByText('Lecteur')).toBeInTheDocument();
        expect(screen.queryByText('owner-claim')).toBeNull();
    });

    it('keeps the raw name of a role this page does not know yet', () => {
        renderSection('en', [invitation({ role: 'auditor' as WorkInvitation['role'] })]);

        expect(screen.getByText('auditor')).toBeInTheDocument();
    });

    it('says the link is being revoked in the language of the page', () => {
        mocks.revokeInvitation.mockReturnValue(new Promise(() => {}));
        renderSection('fr');

        fireEvent.click(screen.getAllByRole('button', { name: 'Révoquer' })[0]);

        expect(screen.getByRole('button', { name: 'Révocation…' })).toBeDisabled();
        expect(mocks.revokeInvitation).toHaveBeenCalledWith('work-1', 'inv-1');
    });

    it('drops the row once the link is revoked', async () => {
        mocks.revokeInvitation.mockResolvedValue({ ok: true, data: true });
        renderSection('fr');

        fireEvent.click(screen.getAllByRole('button', { name: 'Révoquer' })[0]);

        await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
        expect(screen.queryByText('colleague@example.com')).toBeNull();
    });

    it('keeps the row and says why when the revoke fails', async () => {
        mocks.revokeInvitation.mockResolvedValue({
            ok: false,
            error: 'Failed to revoke invitation. Please try again.',
        });
        renderSection('fr');

        fireEvent.click(screen.getAllByRole('button', { name: 'Révoquer' })[0]);

        expect(
            await screen.findByText('Failed to revoke invitation. Please try again.'),
        ).toBeInTheDocument();
        expect(screen.getAllByRole('listitem')).toHaveLength(3);
        expect(screen.getAllByRole('button', { name: 'Révoquer' })).toHaveLength(3);
    });
});
