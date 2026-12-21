// The extra sections of the export form and of the GitHub sync follow the page language.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { DataManagement } from './DataManagement';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('@/lib/account/account-import.client', () => ({
    applyAccountImport: vi.fn(),
    previewAccountImport: vi.fn(),
}));
vi.mock('@/app/actions/account-transfer', () => ({
    exportAccountData: vi.fn(),
    getSyncStatus: vi.fn(() =>
        Promise.resolve({
            success: true,
            data: { configured: true, hasOAuth: true, repoOwner: 'example', repoName: 'backup' },
        }),
    ),
    configureSyncRepo: vi.fn(),
    pushToGitHub: vi.fn(),
    pullFromGitHub: vi.fn(),
    removeSyncConfig: vi.fn(),
    applyPull: vi.fn(),
}));

afterEach(cleanup);

function renderIn(locale: string) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)}>
            <DataManagement />
        </NextIntlClientProvider>,
    );
}

describe('export and sync sections in the page language', () => {
    it('labels the export sections in German', () => {
        renderIn('de');

        const exportSections = screen.getByRole('group', { name: 'Zusätzlich exportieren' });
        expect(within(exportSections).getByLabelText('Agenten')).toBeInTheDocument();
        expect(
            within(exportSections).getByLabelText('Fähigkeiten und ihre Bindungen'),
        ).toBeInTheDocument();
        expect(within(exportSections).getByLabelText('Chatverläufe der Aufgaben')).toBeDisabled();

        fireEvent.click(within(exportSections).getByLabelText('Aufgaben'));
        fireEvent.click(within(exportSections).getByLabelText('Chatverläufe der Aufgaben'));

        expect(
            within(exportSections).getByText(
                'Chatverläufe können den Umfang stark vergrößern. Aktivieren Sie sie nur, wenn Sie sie brauchen.',
            ),
        ).toBeInTheDocument();
    });

    it('labels the sync sections in German, without naming the payload format', async () => {
        renderIn('de');

        const syncSections = await screen.findByRole('group', {
            name: 'Zusätzlich synchronisieren',
        });
        expect(within(syncSections).getByLabelText('Agenten')).toBeInTheDocument();
        expect(within(syncSections).getByLabelText('Aufgaben')).toBeInTheDocument();
        expect(screen.queryByText(/v2 payload/)).not.toBeInTheDocument();
    });

    it('reads plainly in English', async () => {
        renderIn('en');

        expect(screen.getByRole('group', { name: 'Also export' })).toBeInTheDocument();
        const syncSections = await screen.findByRole('group', { name: 'Also sync' });
        expect(
            within(syncSections).getByLabelText('Skills and their bindings'),
        ).toBeInTheDocument();
        expect(within(syncSections).getByLabelText('Task chat threads')).toBeDisabled();
    });
});
