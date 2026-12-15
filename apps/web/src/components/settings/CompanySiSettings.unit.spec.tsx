import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CompanySiSettings } from './CompanySiSettings';
vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));

const { get, save, ask } = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), ask: vi.fn() }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/app/actions/dashboard/company-si', () => ({
    getCompanyModel: get,
    setCompanyModel: save,
    askCompanySi: ask,
}));

describe('Company SI', () => {
    beforeEach(() => vi.resetAllMocks());
    it('sends only this question and drops the private reply when the organization changes', async () => {
        ask.mockResolvedValue({
            answer: 'Organization A only',
            evidence: [{ source: 'catalog', recordId: 'item-1', observedAt: 1800000000 }],
        });
        const { rerender } = render(<CompanySiSettings key="a" orgId="a" />);
        expect(ask).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('question'), { target: { value: 'My question' } });
        fireEvent.click(screen.getByText('ask'));
        await screen.findByText('Organization A only');
        expect(ask).toHaveBeenCalledWith('a', 'My question');
        rerender(<CompanySiSettings key="b" orgId="b" />);
        expect(screen.queryByText('Organization A only')).toBeNull();
        expect(screen.getByLabelText('question')).toHaveValue('');
    });
    it('requires explicit approval and includes the policy version for every update', async () => {
        const model = { revision: 1, policy: 'p1', profile: null, profiles: ['local'] };
        get.mockResolvedValue(model);
        save.mockResolvedValue({ ...model, profile: 'local', revision: 2 });
        render(<CompanySiSettings orgId="a" />);
        fireEvent.click(screen.getByText('manage'));
        fireEvent.change(await screen.findByLabelText('profile'), { target: { value: 'local' } });
        expect(screen.getByText('save').closest('button')).toBeDisabled();
        fireEvent.click(screen.getByLabelText('approve'));
        fireEvent.click(screen.getByText('save'));
        await waitFor(() =>
            expect(save).toHaveBeenCalledWith('a', { revision: 1, policy: 'p1', profile: 'local' }),
        );
        await screen.findByText('saved');
        fireEvent.change(screen.getByLabelText('profile'), { target: { value: '' } });
        expect(screen.getByLabelText('disconnect')).not.toBeChecked();
    });
});
