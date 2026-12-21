import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localeMessages } from '@/lib/__tests__/locale-messages';

vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
    usePathname: () => '/missions/mission-1/tasks',
}));

import { MissionTabs } from './MissionTabs';

function renderTabs(locale: string) {
    render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)} timeZone="UTC">
            <MissionTabs missionId="mission-1" />
        </NextIntlClientProvider>,
    );
}

describe('MissionTabs', () => {
    afterEach(() => cleanup());

    it('names the tabs in the language of the page', () => {
        renderTabs('de');

        expect(screen.getByRole('link', { name: 'Übersicht' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Aufgaben' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Agenten' })).toBeInTheDocument();
        expect(screen.queryByText('Overview')).toBeNull();
    });

    it('keeps the English labels on the English page', () => {
        renderTabs('en');

        expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Tasks' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Agents' })).toBeInTheDocument();
    });
});
