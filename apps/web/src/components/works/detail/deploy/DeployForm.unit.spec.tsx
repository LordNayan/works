import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Work } from '@/lib/api';

const actions = vi.hoisted(() => ({
    deploy: vi.fn(),
    getDeploymentTeams: vi.fn(),
    lookupExistingDeployment: vi.fn(),
    switchWebsiteTemplate: vi.fn(),
    updateWebsiteRepository: vi.fn(),
    updateWebsiteTemplateSettings: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
    useRouter: () => router,
}));
vi.mock('@/app/actions/dashboard/deploy', () => actions);
vi.mock('@/app/actions/dashboard/works', () => ({ updateWebsiteSettings: vi.fn() }));
vi.mock('../WorkDetailContext', () => ({ useWorkDetail: () => ({ config: null }) }));
vi.mock('./DeployConfigDialog', () => ({ DeployConfigDialog: () => null }));
vi.mock('./TeamSelectionDialog', () => ({ TeamSelectionDialog: () => null }));
vi.mock('@/components/works/shared/WebsiteTemplateSelector', () => ({
    WebsiteTemplateSelector: () => null,
    resolveWebsiteTemplateSelection: () => ({
        effectiveTemplate: null,
        isInheritedSelection: true,
    }),
}));

import { DeployForm } from './DeployForm';

const SWITCH = 'website-template-auto-redeploy';

const renderForm = (work: Partial<Work> = {}, canRedeployAfterTemplateUpdates?: boolean) =>
    render(
        <DeployForm
            work={
                {
                    id: 'w1',
                    website: 'https://site.example.com',
                    websiteTemplateAutoUpdate: true,
                    ...work,
                } as Work
            }
            canRedeployAfterTemplateUpdates={canRedeployAfterTemplateUpdates}
        />,
    );

describe('DeployForm: redeploy after template updates', () => {
    beforeEach(() => {
        actions.getDeploymentTeams.mockResolvedValue({ teams: [] });
        actions.updateWebsiteTemplateSettings.mockResolvedValue({ success: true });
    });

    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('is off by default, and turning it on saves only this setting', async () => {
        renderForm({}, true);
        const toggle = screen.getByTestId(SWITCH);
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        expect(screen.getByText('form.websiteTemplate.redeployDescription')).toBeTruthy();

        fireEvent.click(toggle);

        await waitFor(() => expect(toast.success).toHaveBeenCalled());
        expect(actions.updateWebsiteTemplateSettings).toHaveBeenCalledExactlyOnceWith('w1', {
            websiteTemplateAutoRedeploy: true,
        });
        expect(toggle.getAttribute('aria-checked')).toBe('true');
        expect(router.refresh).toHaveBeenCalled();
    });

    it('shows what the Work has saved', () => {
        renderForm({ websiteTemplateAutoRedeploy: true }, true);

        expect(screen.getByTestId(SWITCH).getAttribute('aria-checked')).toBe('true');
    });

    it('goes back, and says why, when the server refuses the change', async () => {
        actions.updateWebsiteTemplateSettings.mockResolvedValue({
            success: false,
            error: 'You cannot edit this Work',
        });
        renderForm({}, true);

        fireEvent.click(screen.getByTestId(SWITCH));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You cannot edit this Work'));
        expect(screen.getByTestId(SWITCH).getAttribute('aria-checked')).toBe('false');
    });

    it.each([
        ['it cannot have an effect for the site', {}, false],
        ['the page did not say whether it can', {}, undefined],
        [
            'the Work takes no automatic template updates',
            { websiteTemplateAutoUpdate: false },
            true,
        ],
    ])('is not shown when %s', (_name, work, available) => {
        renderForm(work, available);

        expect(screen.queryByTestId(SWITCH)).toBeNull();
    });

    it('appears as soon as automatic template updates are turned on', async () => {
        renderForm({ websiteTemplateAutoUpdate: false }, true);

        const [autoUpdate] = screen.getAllByRole('switch');
        fireEvent.click(autoUpdate);

        await waitFor(() => expect(screen.getByTestId(SWITCH)).toBeTruthy());
    });
});
