import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompanyParticipant } from './CompanyParticipant';

const mocks = vi.hoisted(() => ({
    visible: true,
    slug: 'a',
    available: vi.fn(),
    ask: vi.fn(),
    check: vi.fn(),
    orgs: [
        { slug: 'a', id: 'org-a', displayName: 'Team A' },
        { slug: 'b', id: 'org-b', displayName: 'Team B' },
    ],
}));
vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/hooks/use-chat-panel', () => ({ useChatPanelVisible: () => mocks.visible }));
vi.mock('@/lib/hooks/use-workspace-scope', () => ({
    useWorkspaceScope: () =>
        mocks.slug ? { kind: 'organization', slug: mocks.slug } : { kind: 'personal' },
}));
vi.mock('@/lib/hooks/use-organizations', () => ({
    useOrganizations: () => ({ organizations: mocks.orgs }),
}));
vi.mock('@/app/actions/dashboard/company-si', () => ({
    companyConsultationAvailable: mocks.available,
    askCompanySi: mocks.ask,
    checkCompanyReply: mocks.check,
}));
const panel = <CompanyParticipant className="row" />;
const reply = () => ({
    answer: 'Approved answer',
    evidence: [],
    receipt: { expiresAt: Date.now() + 300000, run: 'run', proof: 'proof', digest: 'digest' },
});

beforeEach(() => {
    mocks.visible = true;
    mocks.slug = 'a';
    vi.resetAllMocks();
    mocks.available.mockResolvedValue(true);
    mocks.ask.mockResolvedValue(reply());
    mocks.check.mockResolvedValue({ current: true });
});
afterEach(() => {
    vi.useRealTimers();
});

async function open() {
    const view = render(panel);
    fireEvent.click(await screen.findByText('Team A'));
    fireEvent.change(screen.getByLabelText('question'), { target: { value: 'My question' } });
    return view;
}

it('does not contact the service in a personal tab or while hidden', async () => {
    mocks.slug = '';
    const view = render(panel);
    mocks.visible = false;
    mocks.slug = 'b';
    view.rerender(<CompanyParticipant className="row" />);
    expect(mocks.available).not.toHaveBeenCalled();
    expect(mocks.ask).not.toHaveBeenCalled();
});

it('withdraws a result on permission loss without resending the question', async () => {
    await open();
    vi.useFakeTimers();
    mocks.check.mockResolvedValue({ current: false });
    await act(async () => {
        fireEvent.click(screen.getByText('ask'));
    });
    expect(screen.getByText('Approved answer')).toBeTruthy();
    await act(async () => {
        await vi.advanceTimersByTimeAsync(15001);
    });
    expect(mocks.check).toHaveBeenCalledWith('org-a', expect.objectContaining({ run: 'run' }));
    expect(screen.queryByText('Approved answer')).toBeNull();
    expect(screen.getByLabelText('question')).toHaveValue('');
    expect(mocks.ask).toHaveBeenCalledTimes(1);
});

it('discards a late reply on organization switch, panel close or page hide', async () => {
    let finish!: (value: ReturnType<typeof reply>) => void;
    mocks.ask.mockReturnValueOnce(
        new Promise((resolve) => {
            finish = resolve;
        }),
    );
    const view = await open();
    fireEvent.click(screen.getByText('ask'));
    expect(mocks.ask).toHaveBeenCalledWith('org-a', 'My question');
    mocks.slug = 'b';
    view.rerender(<CompanyParticipant className="row" />);
    fireEvent.click(await screen.findByText('Team B'));
    await act(async () => finish(reply()));
    expect(screen.queryByText('Approved answer')).toBeNull();
    expect(screen.getByLabelText('question')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('question'), { target: { value: 'B' } });
    fireEvent.click(screen.getByText('ask'));
    await screen.findByText('Approved answer');
    fireEvent(window, new Event('pagehide'));
    expect(screen.queryByText('Approved answer')).toBeNull();
    mocks.visible = false;
    view.rerender(<CompanyParticipant className="row" />);
    expect(screen.queryByText('Team B')).toBeNull();
});

it.each(['rejected', 'stalled'])(
    'clears the answer if a permission check is %s',
    async (outcome) => {
        await open();
        vi.useFakeTimers();
        if (outcome === 'rejected') mocks.check.mockRejectedValueOnce(new Error('unavailable'));
        else mocks.check.mockReturnValueOnce(new Promise(() => {}));
        await act(async () => {
            fireEvent.click(screen.getByText('ask'));
        });
        expect(screen.getByText('Approved answer')).toBeTruthy();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(outcome === 'rejected' ? 15001 : 30001);
        });
        expect(screen.queryByText('Approved answer')).toBeNull();
        expect(screen.getByRole('alert')).toHaveTextContent('expired');
        expect(screen.getByLabelText('question')).toHaveValue('');
        expect(mocks.ask).toHaveBeenCalledTimes(1);
        expect(mocks.check).toHaveBeenCalledTimes(1);
    },
);
