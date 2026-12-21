import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
    const { enUseTranslations } = await import('@/lib/auth/__tests__/en-messages');
    return { useTranslations: enUseTranslations };
});
vi.mock('@/i18n/navigation', () => ({
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
        <a href={href}>{children}</a>
    ),
}));

import { AnonymousAccountContext } from '@/lib/anonymous/anonymous-account-context';
import { AccountRequiredNote } from './AccountRequiredNote';

describe('AccountRequiredNote', () => {
    afterEach(cleanup);

    it('tells a temporary account what it needs, with the way there', () => {
        render(
            <AnonymousAccountContext value={{ expiresAt: null }}>
                <AccountRequiredNote action="publish" />
            </AnonymousAccountContext>,
        );

        expect(screen.getByRole('note')).toHaveTextContent('Sign up to publish this.');
        expect(screen.getByRole('link', { name: 'Save my account' })).toHaveAttribute(
            'href',
            '/save-account',
        );
    });

    it('shows nothing to everyone else', () => {
        const { container } = render(
            <AnonymousAccountContext value={null}>
                <AccountRequiredNote action="publish" />
            </AnonymousAccountContext>,
        );
        expect(container).toBeEmptyDOMElement();
    });
});
