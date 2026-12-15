import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { WorkParticipant } from './WorkParticipant';
const state = vi.hoisted(() => ({
    view: vi.fn(),
    ask: vi.fn(),
    slug: 'studio',
    visible: true,
    work: 'one',
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/i18n/navigation', () => ({ Link: 'a' }));
vi.mock('@/lib/hooks/use-dashboard-current-work', () => ({
    useDashboardCurrentWork: () => ({
        id: state.work,
        name: 'Time tracking',
        organizationId: 'org',
    }),
}));
vi.mock('@/lib/hooks/use-workspace-scope', () => ({
    useWorkspaceScope: () => ({ kind: 'organization', slug: state.slug }),
}));
vi.mock('@/lib/hooks/use-organizations', () => ({
    useOrganizations: () => ({ organizations: [{ slug: 'studio', id: 'org' }] }),
}));
vi.mock('@/lib/hooks/use-chat-panel', () => ({ useChatPanelVisible: () => state.visible }));
vi.mock('@/app/actions/dashboard/work-si', () => ({
    getWorkConsultation: state.view,
    askWorkConsultation: state.ask,
}));

const release = {
    organizationId: 'org',
    releaseId: 'current',
    origin: 'https://dir.example.com',
    global: true,
};
const reply = {
    work_si_release: 'current',
    answer: 'Clock tracks time.',
    claims: [{ source: 'clock', path: '/item/clock' }],
};
beforeEach(() => {
    vi.resetAllMocks();
    state.slug = 'studio';
    state.work = 'one';
    state.visible = true;
    state.view.mockResolvedValue(release);
    state.ask.mockResolvedValue(reply);
});

async function open() {
    const view = render(<WorkParticipant className="row" />);
    fireEvent.click(await screen.findByText('Time tracking'));
    fireEvent.change(screen.getByLabelText('question'), { target: { value: 'What is Clock?' } });
    return view;
}

it('asks the selected Work, pins the release and delegates only after explicit choice', async () => {
    await open();
    fireEvent.click(screen.getByText('ask'));
    await screen.findByText(reply.answer);
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://dir.example.com/item/clock');
    expect(state.ask).toHaveBeenCalledWith('one', 'current', 'work', 'What is Clock?');
    fireEvent.click(screen.getByLabelText('global'));
    expect(screen.queryByText(reply.answer)).toBeNull();
    fireEvent.click(screen.getByText('both'));
    await screen.findByText(reply.answer);
    expect(state.ask).toHaveBeenLastCalledWith('one', 'current', 'global', 'What is Clock?');
});

it('hides the switch when access is not scoped to the current workspace', () => {
    state.slug = 'other';
    render(<WorkParticipant className="row" />);
    expect(state.view).not.toHaveBeenCalled();
    expect(state.ask).not.toHaveBeenCalled();
});

it('never reuses a release after replacement or shows a delayed result after a Work change', async () => {
    state.ask.mockResolvedValueOnce({ ...reply, work_si_release: 'stale' });
    const view = await open();
    fireEvent.click(screen.getByText('ask'));
    await screen.findByRole('alert');
    expect(screen.queryByText(reply.answer)).toBeNull();
    let finish!: (result: typeof reply) => void;
    state.ask.mockReturnValueOnce(
        new Promise((resolve) => {
            finish = resolve;
        }),
    );
    fireEvent.click(screen.getByText('ask'));
    state.work = 'two';
    view.rerender(<WorkParticipant className="row" />);
    await act(async () => finish(reply));
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByLabelText('question')).toBeNull();
});
