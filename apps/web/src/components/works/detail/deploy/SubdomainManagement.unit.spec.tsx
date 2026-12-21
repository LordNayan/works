import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Work } from '@/lib/api';
import type { SubdomainState } from '@/lib/api/plugins-capabilities/deploy';
import { localeMessages } from '@/lib/__tests__/locale-messages';

const { getWorkSubdomain } = vi.hoisted(() => ({ getWorkSubdomain: vi.fn() }));

vi.mock('@/app/actions/dashboard/deploy', () => ({
    getWorkSubdomain,
    setWorkSubdomain: vi.fn(),
}));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
    useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SubdomainManagement } from './SubdomainManagement';

const work = { id: 'work-1' } as Work;

async function renderCard(state: SubdomainState) {
    getWorkSubdomain.mockResolvedValue({ success: true, subdomain: state });
    render(
        <NextIntlClientProvider locale="en" messages={localeMessages('en')} timeZone="UTC">
            <SubdomainManagement work={work} />
        </NextIntlClientProvider>,
    );
    return screen.findByLabelText('Change subdomain');
}

describe('SubdomainManagement', () => {
    afterEach(() => cleanup());

    it('a Worker on the member’s own Cloudflare zone shows that zone next to the label', async () => {
        await renderCard({
            subdomain: 'crm',
            fqdn: 'crm.acme.dev',
            url: 'https://crm.acme.dev',
            recordOk: true,
            editable: true,
        });

        expect(screen.getByRole('link', { name: /crm\.acme\.dev/ })).toHaveAttribute(
            'href',
            'https://crm.acme.dev',
        );
        expect(screen.getByText('.acme.dev')).toBeInTheDocument();
        expect(screen.queryByText('.ever.works')).toBeNull();
    });

    it('a Work on the platform zone keeps the platform suffix', async () => {
        await renderCard({
            subdomain: 'my-site',
            fqdn: 'my-site.ever.works',
            url: 'https://my-site.ever.works',
            recordOk: true,
            editable: true,
        });

        expect(screen.getByText('.ever.works')).toBeInTheDocument();
    });

    it('before a label is allocated the suffix is the platform one', async () => {
        await renderCard({
            subdomain: null,
            fqdn: null,
            url: null,
            recordOk: false,
            editable: true,
        });

        expect(screen.getByText('.ever.works')).toBeInTheDocument();
    });
});
