import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
    CREATE_WORK_DRAFT_STORAGE_KEY,
    type CreateWorkDraftFields,
    type CreateWorkDraftProps,
} from '@/lib/works/create-work-draft.shared';

vi.mock('next-intl', () => ({
    useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
}));
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ push: vi.fn() }),
    Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/hooks/use-start-from-prompt', () => ({
    useStartFromPrompt: () => vi.fn(),
}));

/** Stands in for a form: reports what "was typed" and shows the draft it opened with. */
function draftFormProbe(testId: string, typed: CreateWorkDraftFields) {
    return function DraftFormProbe({ draft, onDraftChange }: CreateWorkDraftProps) {
        useEffect(() => {
            onDraftChange?.(typed);
        }, [onDraftChange]);
        return <div data-testid={testId} data-draft={JSON.stringify(draft ?? null)} />;
    };
}

vi.mock('@/components/works/WorkAICreator', () => ({
    WorkAICreator: draftFormProbe('work-ai-creator', {
        workName: 'Remote tools',
        prompt: 'A directory',
    }),
}));
vi.mock('@/components/works/RepositoryWorkForm', () => ({
    RepositoryWorkForm: draftFormProbe('repository-work-form', {
        repositoryUrl: 'https://github.com/a/b',
    }),
}));
vi.mock('@/components/works/WorkImportForm', () => ({ WorkImportForm: () => null }));
vi.mock('@/components/works/app/AppWorkForm', () => ({ AppWorkForm: () => null }));
vi.mock('./deploy-provider-selector', () => ({ DeployProviderSelector: () => null }));
vi.mock('./git-provider-selector', () => ({
    GitProviderSelector: ({ prepareConnect }: { prepareConnect?: () => string }) => (
        <button
            type="button"
            data-testid="connect"
            onClick={(event) => {
                event.currentTarget.dataset.returnPath = prepareConnect?.() ?? '';
            }}
        />
    ),
}));

import NewWorkClient from './new-work-client';

type NewWorkClientProps = React.ComponentProps<typeof NewWorkClient>;

const BASE_PROPS: NewWorkClientProps = {
    user: { id: 'u-1', email: 'u@example.com' } as NewWorkClientProps['user'],
    providers: [],
    defaultProviderId: null,
    deployProviders: [],
    defaultDeployProviderId: null,
    websiteTemplates: [],
};

function storedDraft(): unknown {
    const raw = window.sessionStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY);
    if (!raw) {
        return null;
    }
    return JSON.parse(raw);
}

function pressConnect(): string | undefined {
    const button = screen.getByTestId('connect');
    fireEvent.click(button);
    return button.dataset.returnPath;
}

function draftShown(testId: string): unknown {
    return JSON.parse(screen.getByTestId(testId).dataset.draft ?? 'null');
}

describe('NewWorkClient — the form survives the Connect sign-in', () => {
    beforeEach(() => {
        window.sessionStorage.clear();
        window.history.replaceState({}, '', '/works/new?mode=ai&kind=blog');
    });

    afterEach(() => {
        window.sessionStorage.clear();
        window.history.replaceState({}, '', '/');
    });

    it('comes back to the same form, mode and kind, and keeps what was typed', () => {
        render(<NewWorkClient {...BASE_PROPS} initialMode="ai" initialKind="blog" />);

        expect(pressConnect()).toBe('/works/new?mode=ai&kind=blog');
        expect(storedDraft()).toEqual({
            form: 'ai-creator',
            fields: { workName: 'Remote tools', prompt: 'A directory' },
        });
    });

    it('opens with the typed fields on the sign-in’s return', () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'ai-creator', fields: { workName: 'Remote tools' } }),
        );

        render(
            <NewWorkClient
                {...BASE_PROPS}
                initialMode="ai"
                initialKind="blog"
                returnedFromConnect
            />,
        );

        expect(draftShown('work-ai-creator')).toEqual({ workName: 'Remote tools' });
    });

    it('ignores a stored draft on an ordinary visit', () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'ai-creator', fields: { workName: 'Old draft' } }),
        );

        render(<NewWorkClient {...BASE_PROPS} initialMode="ai" initialKind="blog" />);

        expect(draftShown('work-ai-creator')).toBeNull();
    });

    it('keeps the Repository form’s own fields, and never hands it the AI form’s', () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'ai-creator', fields: { workName: 'Remote tools' } }),
        );
        render(
            <NewWorkClient
                {...BASE_PROPS}
                initialMode="manual"
                initialKind="repo"
                returnedFromConnect
            />,
        );

        expect(draftShown('repository-work-form')).toBeNull();
        expect(pressConnect()).toBe('/works/new?mode=manual&kind=repo');
        expect(storedDraft()).toEqual({
            form: 'repository',
            fields: { repositoryUrl: 'https://github.com/a/b' },
        });
    });

    it('keeps no draft for a form that has none, and still comes back to it', () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'ai-creator', fields: { workName: 'Old draft' } }),
        );
        render(<NewWorkClient {...BASE_PROPS} initialMode="import" initialKind="website" />);

        expect(pressConnect()).toBe('/works/new?mode=import&kind=website');
        expect(storedDraft()).toBeNull();
    });
});
