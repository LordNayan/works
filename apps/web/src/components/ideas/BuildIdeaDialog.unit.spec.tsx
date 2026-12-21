import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next-intl', () => ({
    useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}));

const routerPushMock = vi.fn();
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ push: routerPushMock }),
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
        <a href={href}>{children}</a>
    ),
}));

const toastSuccessMock = vi.fn();
vi.mock('sonner', () => ({ toast: { success: (text: string) => toastSuccessMock(text) } }));

vi.mock('@/app/actions/dashboard/work-proposals', () => ({
    getIdeaBuildOptionsAction: vi.fn(),
    chooseIdeaBuildAction: vi.fn(),
    improveWorkWithIdeaAction: vi.fn(),
}));

import {
    chooseIdeaBuildAction,
    getIdeaBuildOptionsAction,
    improveWorkWithIdeaAction,
} from '@/app/actions/dashboard/work-proposals';
import { IDEA_BUILDABLE_WORK_KINDS } from '@ever-works/contracts';
import type { IdeaBuildOptions, WorkProposal } from '@/lib/api/work-proposals';
import { BuildIdeaDialog } from './BuildIdeaDialog';

const T = 'dashboard.ideasPage.buildDialog';

const idea = { id: 'i1', title: 'Garden tools', status: 'pending' } as WorkProposal;

const OPTIONS: IdeaBuildOptions = {
    kinds: [...IDEA_BUILDABLE_WORK_KINDS],
    suggestedKind: 'blog',
    buildKind: null,
    buildPluginIds: null,
    targetWorkId: null,
    plugins: [
        {
            pluginId: 'ready',
            name: 'Ready Search',
            category: 'search',
            reason: 'Finds sources',
            alwaysOn: false,
            setup: null,
        },
        {
            pluginId: 'locked',
            name: 'Locked Search',
            category: 'search',
            reason: 'Finds more',
            alwaysOn: false,
            setup: 'key',
        },
    ],
    works: [{ id: 'w1', name: 'Garden Directory', slug: 'garden', kind: 'directory' }],
    hasMoreWorks: false,
    automaticBuilds: false,
};

const answer = (changes: Partial<IdeaBuildOptions> = {}, disabledKinds: string[] = []) =>
    vi.mocked(getIdeaBuildOptionsAction).mockResolvedValue({
        ok: true,
        options: { ...OPTIONS, ...changes },
        disabledKinds,
    } as never);

const open = (props: Partial<Parameters<typeof BuildIdeaDialog>[0]> = {}) => {
    const onOpenChange = vi.fn();
    render(<BuildIdeaDialog idea={idea} open onOpenChange={onOpenChange} {...props} />);
    return { onOpenChange };
};

const checkbox = (id: string) => screen.getByTestId<HTMLInputElement>(id);
const submit = () => fireEvent.click(screen.getByTestId('build-idea-submit'));

describe('BuildIdeaDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        answer();
        vi.mocked(chooseIdeaBuildAction).mockResolvedValue({ ok: true, idea } as never);
        vi.mocked(improveWorkWithIdeaAction).mockResolvedValue({ ok: true, workId: 'w1' } as never);
    });

    it('asks for nothing until it is opened', () => {
        open({ open: false });
        expect(getIdeaBuildOptionsAction).not.toHaveBeenCalled();
    });

    it('shows that it is loading', () => {
        vi.mocked(getIdeaBuildOptionsAction).mockReturnValue(new Promise(() => {}) as never);
        open();
        expect(screen.getByRole('status')).toHaveTextContent(`${T}.loading`);
    });

    it('says why the options did not load, and tries again', async () => {
        vi.mocked(getIdeaBuildOptionsAction).mockResolvedValueOnce({
            ok: false,
            error: 'The server is restarting.',
        } as never);
        open();

        expect(await screen.findByRole('alert')).toHaveTextContent('The server is restarting.');
        fireEvent.click(screen.getByText(`${T}.tryAgain`));
        expect(await screen.findByTestId('build-idea-submit')).toBeInTheDocument();
    });

    it('leads to the plain Work form when the options cannot load', async () => {
        vi.mocked(getIdeaBuildOptionsAction).mockRejectedValue(new Error('offline'));
        open();

        fireEvent.click(await screen.findByText(`${T}.openForm`));
        expect(routerPushMock).toHaveBeenCalledWith('/works/new?proposal=i1');
    });

    it('opens on the suggested type, and says which plugin needs a key', async () => {
        open();
        await screen.findByTestId('build-idea-submit');

        expect(checkbox('build-idea-kind-blog').checked).toBe(true);
        expect(screen.getByText(`${T}.kind.suggested`)).toBeInTheDocument();
        expect(checkbox('build-idea-plugin-ready').checked).toBe(true);
        expect(checkbox('build-idea-plugin-locked').checked).toBe(false);
        expect(checkbox('build-idea-plugin-locked').disabled).toBe(true);
        expect(screen.getByText(`${T}.plugins.needs.key`)).toBeInTheDocument();
        expect(screen.getByText(`${T}.plugins.setUp`)).toHaveAttribute(
            'href',
            '/settings/plugins/search',
        );
    });

    it('ticks a plugin once it was set up in the other tab, keeping the other choices', async () => {
        open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-kind-directory'));
        fireEvent.click(checkbox('build-idea-plugin-ready'));

        answer({ plugins: OPTIONS.plugins.map((plugin) => ({ ...plugin, setup: null })) });
        fireEvent.focus(window);

        await waitFor(() => expect(checkbox('build-idea-plugin-locked').checked).toBe(true));
        expect(checkbox('build-idea-plugin-locked').disabled).toBe(false);
        expect(checkbox('build-idea-plugin-ready').checked).toBe(false);
        expect(checkbox('build-idea-kind-directory').checked).toBe(true);
    });

    it('keeps the form when the options cannot be read again', async () => {
        open();
        await screen.findByTestId('build-idea-submit');

        vi.mocked(getIdeaBuildOptionsAction).mockRejectedValue(new Error('offline'));
        fireEvent.focus(window);

        await waitFor(() => expect(getIdeaBuildOptionsAction).toHaveBeenCalledTimes(2));
        expect(screen.getByTestId('build-idea-submit')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('records the choices, then opens the Work form on the chosen type', async () => {
        open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-kind-directory'));
        fireEvent.click(checkbox('build-idea-plugin-ready'));
        submit();

        await waitFor(() =>
            expect(chooseIdeaBuildAction).toHaveBeenCalledWith(
                'i1',
                { kind: 'directory', pluginIds: [], targetWorkId: null },
                { queue: false },
            ),
        );
        expect(routerPushMock).toHaveBeenCalledWith('/works/new?proposal=i1&kind=directory');
    });

    it('queues the build where the server runs it on its own', async () => {
        answer({ automaticBuilds: true });
        const onQueued = vi.fn();
        const { onOpenChange } = open({ onQueued });
        await screen.findByTestId('build-idea-submit');
        submit();

        await waitFor(() => expect(onQueued).toHaveBeenCalledWith(idea));
        expect(chooseIdeaBuildAction).toHaveBeenCalledWith(
            'i1',
            { kind: 'blog', pluginIds: ['ready'], targetWorkId: null },
            { queue: true },
        );
        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(routerPushMock).not.toHaveBeenCalled();
    });

    it('does not queue an Idea the server would refuse to queue again', async () => {
        answer({ automaticBuilds: true });
        open({ idea: { ...idea, status: 'queued' } });
        await screen.findByTestId('build-idea-submit');
        submit();

        await waitFor(() =>
            expect(chooseIdeaBuildAction).toHaveBeenCalledWith('i1', expect.anything(), {
                queue: false,
            }),
        );
    });

    it('improves the Work the person picks, and opens it', async () => {
        open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-into-existing-work'));
        expect(screen.getByTestId('build-idea-submit')).toBeDisabled();

        fireEvent.click(screen.getByLabelText(/Garden Directory/));
        submit();

        await waitFor(() =>
            expect(improveWorkWithIdeaAction).toHaveBeenCalledWith('i1', {
                targetWorkId: 'w1',
                pluginIds: ['ready'],
            }),
        );
        expect(chooseIdeaBuildAction).not.toHaveBeenCalled();
        expect(routerPushMock).toHaveBeenCalledWith('/works/w1');
    });

    it('stays open with the reason when the server refuses', async () => {
        vi.mocked(improveWorkWithIdeaAction).mockResolvedValue({
            ok: false,
            error: 'You cannot edit this Work.',
        } as never);
        const { onOpenChange } = open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-into-existing-work'));
        fireEvent.click(screen.getByLabelText(/Garden Directory/));
        submit();

        expect(await screen.findByRole('alert')).toHaveTextContent('You cannot edit this Work.');
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(routerPushMock).not.toHaveBeenCalled();
    });

    it('says so when no Work can be improved', async () => {
        answer({ works: [] });
        open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-into-existing-work'));

        expect(screen.getByText(`${T}.work.empty`)).toBeInTheDocument();
        expect(screen.getByTestId('build-idea-submit')).toBeDisabled();
    });

    it('finds a Work by name in a long list', async () => {
        const works = Array.from({ length: 8 }, (_, index) => ({
            id: `w${index}`,
            name: `Work ${index}`,
            slug: `work-${index}`,
            kind: 'blog',
        }));
        answer({ works });
        open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-into-existing-work'));
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'work 3' } });

        expect(screen.getByText('Work 3')).toBeInTheDocument();
        expect(screen.queryByText('Work 4')).not.toBeInTheDocument();
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } });
        expect(screen.getByText(`${T}.work.noMatch`)).toBeInTheDocument();
    });

    it('treats a switched-off type as the Work form does', async () => {
        answer({ suggestedKind: 'blog' }, ['app', 'blog']);
        open();
        await screen.findByTestId('build-idea-submit');

        expect(screen.queryByTestId('build-idea-kind-app')).not.toBeInTheDocument();
        expect(checkbox('build-idea-kind-blog').disabled).toBe(true);
        expect(checkbox('build-idea-kind-website').checked).toBe(true);
    });

    it('sends a type that starts from a repository to its own form, recording nothing', async () => {
        open();
        await screen.findByTestId('build-idea-submit');
        fireEvent.click(checkbox('build-idea-kind-repo'));

        expect(screen.getByText(`${T}.kind.repositoryNote`)).toBeInTheDocument();
        expect(screen.queryByTestId('build-idea-plugin-ready')).not.toBeInTheDocument();
        submit();
        expect(routerPushMock).toHaveBeenCalledWith('/works/new?kind=repo&mode=manual');
        expect(chooseIdeaBuildAction).not.toHaveBeenCalled();
    });
});
