import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CompanySiConnection } from './CompanySiConnection';

const api = vi.hoisted(() => ({
    getCompanyConnection: vi.fn(),
    reviewCompanyConnection: vi.fn(),
    connectCompanyFeed: vi.fn(),
    revokeCompanyFeed: vi.fn(),
}));
vi.mock('@/app/actions/dashboard/company-si', () => api);
vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const approval = {
    organizationId: 'a',
    binding: 'approved',
    canPropose: true,
    workId: 'tracking',
    itemSlug: 'clock',
    text: 'Approved title',
};
const code = 's'.repeat(43);
async function click(name: string) {
    fireEvent.click(await screen.findByRole('button', { name }));
}
async function preview() {
    render(<CompanySiConnection orgId="a" />);
    await click('manage');
    await click('review');
    await screen.findByText('Approved title');
}
describe('Company SI connection', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        api.getCompanyConnection.mockResolvedValue({ state: 'none' });
        api.reviewCompanyConnection.mockResolvedValue(approval);
        api.connectCompanyFeed.mockImplementation(async (_id, _binding, allowIdeas) => ({
            code,
            allowIdeas,
            revision: 'pending',
            expiresAt: Date.now() + 900000,
        }));
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });
    it('reviews only on request, defaults to reading and exposes no secret in the initial response view', async () => {
        await preview();
        expect(api.connectCompanyFeed).not.toHaveBeenCalled();
        expect(screen.getByRole('checkbox')).not.toBeChecked();
        await click('create');
        await screen.findByText('pending');
        expect(api.connectCompanyFeed).toHaveBeenCalledWith('a', 'approved', false);
        expect(screen.queryByDisplayValue(code)).toBeNull();
        expect(screen.queryByText(code)).toBeNull();
        expect(screen.getByText('read')).toBeVisible();
        await click('cancel');
        expect(api.revokeCompanyFeed).not.toHaveBeenCalled();
        await click('keep');
        expect(screen.queryByText('confirm')).toBeNull();
        await click('cancel');
        await click('cancel');
        await screen.findByText('none');
        expect(api.revokeCompanyFeed).toHaveBeenCalledWith('a', 'pending');
        expect(screen.queryByText('copy')).toBeNull();
    });
    it('requires an explicit choice for pending Ideas and discards a used code on refresh', async () => {
        await preview();
        fireEvent.click(screen.getByRole('checkbox'));
        await click('create');
        await screen.findByText('ideas');
        expect(api.connectCompanyFeed).toHaveBeenCalledWith('a', 'approved', true);
        api.getCompanyConnection.mockResolvedValue({
            state: 'connected',
            revision: 'current',
            allowIdeas: true,
        });
        await click('refresh');
        await screen.findByText('connected');
        expect(screen.queryByText('copy')).toBeNull();
        expect(screen.queryByText('help')).toBeNull();
        await click('disconnect');
        expect(api.revokeCompanyFeed).not.toHaveBeenCalled();
        await click('disconnect');
        await screen.findByText('none');
        expect(api.revokeCompanyFeed).toHaveBeenCalledWith('a', 'current');
    });
    it('does not offer writes when the action grant is absent', async () => {
        api.reviewCompanyConnection.mockResolvedValue({ ...approval, canPropose: false });
        await preview();
        expect(screen.queryByRole('checkbox')).toBeNull();
        await click('create');
        await screen.findByText('read');
        expect(api.connectCompanyFeed).toHaveBeenCalledWith('a', 'approved', false);
    });
    it('discards an old response across an organization change', async () => {
        let resolve!: (value: unknown) => void;
        api.reviewCompanyConnection.mockImplementation(
            () =>
                new Promise((res) => {
                    resolve = res;
                }),
        );
        const page = render(<CompanySiConnection orgId="a" />);
        await click('manage');
        await click('review');
        page.rerender(<CompanySiConnection orgId="b" />);
        await act(async () => resolve(approval));
        expect(screen.queryByText(approval.text)).toBeNull();
        expect(screen.queryByText('create')).toBeNull();
        await click('manage');
        await waitFor(() => expect(api.getCompanyConnection).toHaveBeenLastCalledWith('b'));
    });
    it('forces a new status read on a stale connection without exposing backend details', async () => {
        api.getCompanyConnection.mockResolvedValue({
            state: 'connected',
            revision: 'old',
            allowIdeas: true,
        });
        api.revokeCompanyFeed.mockRejectedValue(new Error('private data'));
        render(<CompanySiConnection orgId="a" />);
        await click('manage');
        await click('disconnect');
        await click('disconnect');
        expect(await screen.findByRole('alert')).toHaveTextContent('error');
        expect(screen.queryByText('private data')).toBeNull();
        expect(screen.queryByText('disconnect')).toBeNull();
        expect(screen.getByText('refresh')).toBeVisible();
    });
    it('hides an expired handoff and never copies it after expiry', async () => {
        await preview();
        await click('create');
        await screen.findByText('copy');
        const late = Date.now() + 900001;
        vi.spyOn(Date, 'now').mockReturnValue(late);
        await click('copy');
        await screen.findByText('expired');
        expect(screen.queryByText('copy')).toBeNull();
        expect(screen.queryByDisplayValue(code)).toBeNull();
    });
});
