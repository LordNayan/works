import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localeMessages } from '@/lib/__tests__/locale-messages';

vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

import { DeployTokenAlert } from './DeployTokenAlert';

function renderAlert(locale: string, props: React.ComponentProps<typeof DeployTokenAlert> = {}) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)} timeZone="UTC">
            <DeployTokenAlert {...props} />
        </NextIntlClientProvider>,
    );
}

describe('DeployTokenAlert', () => {
    afterEach(() => cleanup());

    it('names a provider it does not know in the language of the page', () => {
        renderAlert('fr');

        expect(screen.getByText('Jeton fournisseur de déploiement requis')).toBeInTheDocument();
        expect(screen.queryByText(/Deployment Provider/)).toBeNull();
    });

    it('keeps the name of the provider when it has one', () => {
        renderAlert('fr', { providerId: 'example-host', providerName: 'Example Host' });

        expect(screen.getByText('Jeton Example Host requis')).toBeInTheDocument();
    });
});
