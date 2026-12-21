import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/actions/email-addresses', () => ({
    createEmailAddressAction: vi.fn(),
    sendEmailAddressVerificationAction: vi.fn(),
}));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));

import { AddEmailAddressWizard } from './AddEmailAddressWizard';
import { providersFor } from './email-providers';
import type { EmailAddressDirection } from '@/lib/api/email-addresses';

/**
 * The provider step's note said only Postmark and Mailgun can receive mail,
 * while the list right above it offers the Ever Email Router for a receiving
 * address. The note now names exactly the providers the step offers.
 */

function openProviderStep(direction: EmailAddressDirection) {
    render(
        <AddEmailAddressWizard
            open
            onClose={vi.fn()}
            onCreated={vi.fn()}
            apiOrigin="https://api.example.com"
        />,
    );
    const choice = document.querySelector(`input[name="email-direction"][value="${direction}"]`);
    if (!choice) throw new Error(`no ${direction} choice`);
    fireEvent.click(choice);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
}

describe('AddEmailAddressWizard — which providers can receive', () => {
    it('names every provider offered for a receiving address', () => {
        openProviderStep('inbound');

        const note = screen.getByText(/can receive mail/);
        for (const provider of providersFor('inbound')) {
            expect(note.textContent).toContain(provider.name);
        }
        expect(note.textContent).toContain('Ever Email Router');
    });

    it('names only the providers that can also send, for an address that does both', () => {
        openProviderStep('both');

        const note = screen.getByText(/can send and receive mail/);
        expect(note.textContent).toContain('Postmark');
        expect(note.textContent).toContain('Mailgun');
        expect(note.textContent).not.toContain('Ever Email Router');
    });

    it('shows no receiving note for a sending address', () => {
        openProviderStep('outbound');

        expect(screen.queryByText(/can (send and )?receive mail/)).toBeNull();
    });
});
