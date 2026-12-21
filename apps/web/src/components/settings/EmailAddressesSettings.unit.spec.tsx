import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailAddress } from '@/lib/api/email-addresses';
import { localeMessages } from '@/lib/__tests__/locale-messages';

const mocks = vi.hoisted(() => ({
    sendVerification: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/app/actions/email-addresses', () => ({
    removeEmailAddressAction: vi.fn(),
    sendEmailAddressVerificationAction: mocks.sendVerification,
    setEmailAddressDisabledAction: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('./AddEmailAddressWizard', () => ({ AddEmailAddressWizard: () => null }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

import { EmailAddressesSettings } from './EmailAddressesSettings';

function address(overrides: Partial<EmailAddress> = {}): EmailAddress {
    return {
        id: 'addr-1',
        userId: 'user-1',
        address: 'team@example.com',
        direction: 'outbound',
        pluginId: 'postmark',
        providerSettings: {},
        verified: false,
        defaultForReplies: false,
        disabledAt: null,
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
        ...overrides,
    };
}

function renderPage(locale: string, addresses: EmailAddress[]) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)} timeZone="UTC">
            <EmailAddressesSettings
                initialAddresses={addresses}
                apiOrigin="https://api.example.com"
            />
        </NextIntlClientProvider>,
    );
}

describe('EmailAddressesSettings', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => cleanup());

    it('shows the page in the language of the page', () => {
        renderPage('de', [
            address(),
            address({ id: 'addr-2', direction: 'inbound', disabledAt: '2026-12-20T10:00:00.000Z' }),
        ]);

        expect(screen.getByRole('heading', { name: 'E-Mail-Adressen' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Adresse hinzufügen' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'Richtung' })).toBeInTheDocument();
        expect(screen.getByText('Ausgehend')).toBeInTheDocument();
        expect(screen.getByText('Eingehend')).toBeInTheDocument();
        expect(screen.getByText('(deaktiviert)')).toBeInTheDocument();
        expect(
            screen.getByText('Nicht bestätigt: Agenten können noch nicht davon senden'),
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Bestätigung senden' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Deaktivieren' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Aktivieren' })).toBeInTheDocument();
        expect(screen.queryByText('Email Addresses')).toBeNull();
    });

    it('explains the empty list in the language of the page', () => {
        renderPage('fr', []);

        const label = screen.getByText('Ajouter une adresse', { selector: 'strong' });
        expect(label.closest('p')).toHaveTextContent(
            'Aucune adresse e-mail pour le moment. Cliquez sur Ajouter une adresse',
        );
    });

    it('asks before removing, in the language of the page', () => {
        renderPage('de', [address()]);

        fireEvent.click(screen.getAllByRole('button', { name: 'Entfernen' })[0]);

        expect(screen.getByText('team@example.com entfernen?')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Abbrechen' })).toBeInTheDocument();
    });

    it('confirms the email it sent in the language of the page', async () => {
        mocks.sendVerification.mockResolvedValue({
            success: true,
            data: { alreadyVerified: false },
        });
        renderPage('de', [address()]);

        fireEvent.click(screen.getByRole('button', { name: 'Bestätigung senden' }));

        await waitFor(() =>
            expect(mocks.toastSuccess).toHaveBeenCalledWith(
                'Bestätigungs-E-Mail an team@example.com gesendet',
            ),
        );
    });

    it('keeps the English page as it was', () => {
        renderPage('en', [address({ direction: 'both' })]);

        expect(screen.getByRole('heading', { name: 'Email Addresses' })).toBeInTheDocument();
        expect(screen.getByText('Both')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Send confirmation' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Disable' })).toBeInTheDocument();
    });
});
