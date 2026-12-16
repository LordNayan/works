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
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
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

it.each(['clear', 'close', 'organization', 'hide', 'unmount'])(
    'cancels the question on %s and never sends it twice',
    async (action) => {
        vi.stubEnv('NEXT_PUBLIC_COMPANY_SI_CANCEL_ENABLED', 'true');
        const transport = vi.fn(
            (_url: unknown, init: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init.signal?.addEventListener('abort', () => reject(new Error('cancelled')), {
                        once: true,
                    });
                }),
        );
        vi.stubGlobal('fetch', transport);
        const view = await open();
        fireEvent.click(screen.getByText('ask'));
        expect(transport).toHaveBeenCalledOnce();
        const [url, options] = transport.mock.calls[0];
        expect(url).toBe('/api/ever-connect/company-si');
        expect(JSON.parse(String(options.body))).toEqual({
            orgId: 'org-a',
            question: 'My question',
        });
        expect(options.signal?.aborted).toBe(false);
        await act(async () => {
            if (action === 'clear') fireEvent.click(screen.getByText('clear'));
            if (action === 'close') fireEvent.click(screen.getByText('Team A'));
            if (action === 'organization') {
                mocks.slug = 'b';
                view.rerender(<CompanyParticipant className="row" />);
            }
            if (action === 'hide') fireEvent(window, new Event('pagehide'));
            if (action === 'unmount') view.unmount();
        });
        expect(options.signal?.aborted).toBe(true);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(mocks.ask).not.toHaveBeenCalled();
        expect(transport).toHaveBeenCalledOnce();
    },
);

it('does not resubmit a refused web request through a server action', async () => {
    vi.stubEnv('NEXT_PUBLIC_COMPANY_SI_CANCEL_ENABLED', 'true');
    const transport = vi.fn().mockResolvedValue(new Response(null, { status: 502 }));
    vi.stubGlobal('fetch', transport);
    await open();
    fireEvent.click(screen.getByText('ask'));
    expect(await screen.findByRole('alert')).toHaveTextContent('askError');
    expect(transport).toHaveBeenCalledOnce();
    expect(mocks.ask).not.toHaveBeenCalled();
});
