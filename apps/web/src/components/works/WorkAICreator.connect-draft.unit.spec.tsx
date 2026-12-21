import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
    CREATE_WORK_DRAFT_STORAGE_KEY,
    type CreateWorkDraftFields,
} from '@/lib/works/create-work-draft.shared';

vi.mock('next-intl', () => ({
    useTranslations: () =>
        Object.assign(
            (key: string, vars?: Record<string, unknown>) =>
                vars ? `${key}:${JSON.stringify(vars)}` : key,
            // The example-prompt chips read their list with `t.raw`.
            { raw: () => ({}) },
        ),
}));
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
    Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const createWorkWithAI = vi.fn();
const checkWorkSlug = vi.fn();
vi.mock('@/app/actions/dashboard', () => ({
    createWorkWithAI: (...args: unknown[]) => createWorkWithAI(...args),
    checkWorkSlug: (...args: unknown[]) => checkWorkSlug(...args),
}));
vi.mock('@/app/actions/dashboard/generator-form', () => ({
    getGlobalFormSchema: vi.fn().mockResolvedValue({ success: false }),
}));
// One stable object, so the schema effect does not re-run on every render.
const providerSelection = {
    providers: {},
    handleProviderChange: vi.fn(),
    buildSelectedProviders: () => ({}),
    getUnconfiguredProviders: () => [],
    syncResolvedPipeline: vi.fn(),
};
vi.mock('@/lib/hooks/use-provider-selection', () => ({
    useProviderSelection: () => providerSelection,
}));
vi.mock('./RepositoryOwnerCard', () => ({ RepositoryOwnerCard: () => null }));
vi.mock('./detail/generator/DynamicPluginFields', () => ({ DynamicPluginFields: () => null }));
vi.mock('./shared/ProviderSelectionSection', () => ({ ProviderSelectionSection: () => null }));
vi.mock('./shared/WorkTemplatePicker', () => ({ WorkTemplatePicker: () => null }));
vi.mock('./detail/shared', () => ({ CollapsibleSection: () => null }));

import { WorkAICreator } from './WorkAICreator';

function fieldNamed(name: string): Element {
    const field = document.querySelector(`[name="${name}"]`);
    if (!field) {
        throw new Error(`no field named ${name}`);
    }
    return field;
}
const generateButton = () => screen.getByRole('button', { name: /generateButton/ });

const TYPED: CreateWorkDraftFields = {
    prompt: 'A directory of tools for remote teams',
    workName: 'Remote tools',
    slug: 'remote-tools-hub',
    slugDirty: true,
    organization: false,
    owner: '',
    websiteTemplateId: 'web',
};

describe('WorkAICreator — fields kept across a Connect sign-in', () => {
    beforeEach(() => {
        checkWorkSlug.mockImplementation((slug: string) =>
            Promise.resolve({ available: true, slug }),
        );
    });

    afterEach(() => {
        window.sessionStorage.clear();
        createWorkWithAI.mockReset();
        checkWorkSlug.mockReset();
    });

    it('opens with the fields typed before the sign-in, over every other seed', () => {
        render(<WorkAICreator websiteTemplates={[]} initialPrompt="Seeded prompt" draft={TYPED} />);

        expect(fieldNamed('name')).toHaveValue('Remote tools');
        expect(fieldNamed('slug')).toHaveValue('remote-tools-hub');
        expect(fieldNamed('prompt')).toHaveValue('A directory of tools for remote teams');
    });

    it('keeps a typed slug when the name changes after the return', () => {
        render(<WorkAICreator websiteTemplates={[]} draft={TYPED} />);

        fireEvent.change(fieldNamed('name'), { target: { value: 'Remote tools 2' } });

        expect(fieldNamed('slug')).toHaveValue('remote-tools-hub');
    });

    it('tells the page what is typed', () => {
        const onDraftChange = vi.fn();
        render(<WorkAICreator websiteTemplates={[]} onDraftChange={onDraftChange} />);

        fireEvent.change(fieldNamed('name'), { target: { value: 'Remote tools' } });
        fireEvent.change(fieldNamed('prompt'), { target: { value: 'A directory' } });

        expect(onDraftChange).toHaveBeenLastCalledWith(
            expect.objectContaining({ workName: 'Remote tools', prompt: 'A directory' }),
        );
    });

    it('forgets the kept fields once the Work is created', async () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'ai-creator', fields: TYPED }),
        );
        createWorkWithAI.mockResolvedValue({ success: true, work: { id: 'w1' } });
        render(<WorkAICreator websiteTemplates={[]} draft={TYPED} />);

        await waitFor(() => expect(generateButton()).not.toBeDisabled());
        fireEvent.click(generateButton());

        await waitFor(() => expect(createWorkWithAI).toHaveBeenCalled());
        await waitFor(() =>
            expect(window.sessionStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY)).toBeNull(),
        );
    });

    it('keeps them when the create asks for a git provider first', async () => {
        window.sessionStorage.setItem(
            CREATE_WORK_DRAFT_STORAGE_KEY,
            JSON.stringify({ form: 'ai-creator', fields: TYPED }),
        );
        createWorkWithAI.mockResolvedValue({ success: false, requiresGitProvider: true });
        render(<WorkAICreator websiteTemplates={[]} draft={TYPED} />);

        await waitFor(() => expect(generateButton()).not.toBeDisabled());
        fireEvent.click(generateButton());

        await waitFor(() => expect(createWorkWithAI).toHaveBeenCalled());
        expect(window.sessionStorage.getItem(CREATE_WORK_DRAFT_STORAGE_KEY)).not.toBeNull();
    });
});
