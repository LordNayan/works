import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localeMessages, localeNames } from '@/lib/__tests__/locale-messages';

const mocks = vi.hoisted(() => ({ inviteMember: vi.fn(), createInvitation: vi.fn() }));

vi.mock('@/app/actions/dashboard/members', () => ({ inviteMember: mocks.inviteMember }));
vi.mock('@/app/actions/invitations', () => ({ createInvitation: mocks.createInvitation }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('@/components/anonymous/AccountRequiredNote', () => ({ AccountRequiredNote: () => null }));
// The styled dropdown opens a floating list; a native select is enough to pick a role here.
vi.mock('@/components/ui/select', () => ({
    Select: ({
        value,
        onValueChange,
        children,
    }: {
        value: string;
        onValueChange: (value: string) => void;
        children: React.ReactNode;
    }) => (
        <select
            aria-label="role"
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
        >
            {children}
        </select>
    ),
}));

import { InviteMemberDialog } from './InviteMemberDialog';

function renderDialog(locale: string) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)} timeZone="UTC">
            <InviteMemberDialog
                workId="work-1"
                open
                onOpenChange={vi.fn()}
                onMemberAdded={vi.fn()}
                isOwner
            />
        </NextIntlClientProvider>,
    );
}

function openOwnerClaim(claimLinkLabel: string) {
    fireEvent.click(screen.getByRole('button', { name: claimLinkLabel }));
    fireEvent.change(screen.getByLabelText('role'), { target: { value: 'owner-claim' } });
}

describe('InviteMemberDialog', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => cleanup());

    it('shows the two ways to invite in the language of the page', () => {
        renderDialog('fr');

        expect(screen.getByRole('button', { name: 'Invitation directe' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Lien de réclamation' })).toBeInTheDocument();
        expect(screen.queryByText('Direct invite')).toBeNull();
        expect(screen.queryByText('Claim link')).toBeNull();
    });

    it('suggests an invented login for an owner claim, never a real person', () => {
        renderDialog('en');
        openOwnerClaim('Claim link');

        const username = screen.getByLabelText('Provider username (e.g. GitHub login)');
        expect(username).toHaveAttribute('placeholder', 'example-user');
        expect(screen.getByLabelText('Email address (optional)')).toHaveAttribute(
            'placeholder',
            'leave blank to deliver manually',
        );
    });

    // At 375 px the email field shows about 40 characters; a longer hint is cut off mid-word.
    it.each(localeNames())(
        'keeps the owner-claim email hint short enough for a phone in %s',
        (locale) => {
            const hint =
                localeMessages(locale).dashboard.workDetail.members.invite.ownerClaim
                    .emailPlaceholder;
            const characters = Array.from(hint).length;

            expect(characters).toBeLessThanOrEqual(35);
        },
    );

    it('explains the owner claim, and asks for the username, in the language of the page', () => {
        renderDialog('fr');
        openOwnerClaim('Lien de réclamation');

        expect(
            screen.getByRole('option', { name: 'Propriétaire (réclamation)' }),
        ).toBeInTheDocument();
        expect(
            screen.getByText("Transférer la propriété du travail à l'acceptation."),
        ).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Créer le lien' }));

        expect(
            screen.getByText(
                "Le nom d'utilisateur chez le fournisseur est requis pour les invitations de réclamation de propriété.",
            ),
        ).toBeInTheDocument();
        expect(mocks.createInvitation).not.toHaveBeenCalled();
    });

    it('hands over the new link in the language of the page', async () => {
        mocks.createInvitation.mockResolvedValue({
            ok: true,
            data: { claimUrl: 'https://works.example.com/claim/abc' },
        });
        renderDialog('fr');
        fireEvent.click(screen.getByRole('button', { name: 'Lien de réclamation' }));
        fireEvent.change(screen.getByLabelText('Adresse e-mail'), {
            target: { value: 'colleague@example.com' },
        });

        fireEvent.click(screen.getByRole('button', { name: 'Créer le lien' }));

        await waitFor(() => expect(screen.getByText('Invitation créée')).toBeInTheDocument());
        expect(
            screen.getByText(
                'Lien à usage unique affiché une seule fois. Partagez-le avec le destinataire.',
            ),
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: "Copier l'URL" })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Terminé' })).toBeInTheDocument();
    });

    it('creates an owner claim for the login that was typed', async () => {
        mocks.createInvitation.mockResolvedValue({ ok: true, data: { claimUrl: null } });
        renderDialog('en');
        openOwnerClaim('Claim link');
        fireEvent.change(screen.getByLabelText('Provider username (e.g. GitHub login)'), {
            target: { value: 'example-user' },
        });

        fireEvent.click(screen.getByRole('button', { name: 'Create link' }));

        await waitFor(() =>
            expect(mocks.createInvitation).toHaveBeenCalledWith('work-1', {
                role: 'owner-claim',
                email: undefined,
                expectedProviderUsername: 'example-user',
            }),
        );
    });

    it('asks for the email of a direct invite in the language of the page', () => {
        renderDialog('fr');

        fireEvent.click(screen.getByRole('button', { name: "Envoyer l'invitation" }));

        expect(screen.getByText("L'adresse e-mail est requise.")).toBeInTheDocument();
        expect(mocks.inviteMember).not.toHaveBeenCalled();
    });
});
