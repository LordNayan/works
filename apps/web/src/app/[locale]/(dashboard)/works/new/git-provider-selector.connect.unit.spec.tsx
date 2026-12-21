import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const connectOAuthProvider = vi.fn();
vi.mock('@/app/actions/dashboard/oauth', () => ({
    connectOAuthProvider: (...args: unknown[]) => connectOAuthProvider(...args),
}));
vi.mock('next-intl', () => ({
    useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

import { GitProviderSelector } from './git-provider-selector';
import type { ProviderWithConnection } from './page';

/**
 * The sidebar's Connect button leaves the page for the provider's sign-in. It
 * used to send the person back to a bare `/works/new`, which the page turns
 * into a redirect to `/new`: the form they were filling was gone.
 */

const GITHUB_NOT_CONNECTED = [
    { provider: { id: 'github', name: 'GitHub' }, connectionInfo: null },
] as unknown as ProviderWithConnection[];

function renderSelector(prepareConnect?: () => string) {
    render(
        <GitProviderSelector
            providers={GITHUB_NOT_CONNECTED}
            selectedProviderId="github"
            onSelect={vi.fn()}
            compact
            prepareConnect={prepareConnect}
        />,
    );
}

const connectButton = () => screen.getByRole('button', { name: /connect/ });

describe('GitProviderSelector — Connect', () => {
    beforeEach(() => {
        connectOAuthProvider.mockReset();
        connectOAuthProvider.mockResolvedValue({ success: false, error: 'stop here' });
    });

    it('asks the page where the sign-in comes back to', async () => {
        const prepareConnect = vi.fn(() => '/works/new?mode=ai&kind=blog');
        renderSelector(prepareConnect);

        fireEvent.click(connectButton());

        await waitFor(() =>
            expect(connectOAuthProvider).toHaveBeenCalledWith(
                'github',
                '/works/new?mode=ai&kind=blog',
            ),
        );
        expect(prepareConnect).toHaveBeenCalledTimes(1);
    });

    it('still comes back to the create page when the page asks nothing', async () => {
        renderSelector();

        fireEvent.click(connectButton());

        await waitFor(() =>
            expect(connectOAuthProvider).toHaveBeenCalledWith('github', '/works/new'),
        );
    });
});
