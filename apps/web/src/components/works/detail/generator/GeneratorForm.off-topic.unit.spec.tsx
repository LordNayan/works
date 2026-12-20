import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
const push = vi.fn();
const router = { push, back: vi.fn(), refresh: vi.fn(), replace: vi.fn() };
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => router,
    Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const generateItems = vi.fn();
const updateItems = vi.fn();
const checkPromptTopic = vi.fn();
vi.mock('@/app/actions/dashboard/generator', () => ({
    generateItems: (...args: unknown[]) => generateItems(...args),
    updateItems: (...args: unknown[]) => updateItems(...args),
    checkPromptTopic: (...args: unknown[]) => checkPromptTopic(...args),
}));
vi.mock('@/app/actions/dashboard/generator-form', () => ({
    getFormSchema: vi.fn().mockResolvedValue({ success: false }),
}));
vi.mock('@/app/actions/dashboard/works', () => ({ updateWorkTemplate: vi.fn() }));
vi.mock('@/app/actions/dashboard/deploy', () => ({ switchWebsiteTemplate: vi.fn() }));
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
vi.mock('../WorkDetailContext', () => ({
    useWorkDetail: () => ({ updateGenerateStatus: vi.fn() }),
}));
// Sections that play no part in the prompt.
vi.mock('./UpdateItemsFields', () => ({ UpdateItemsFields: () => null }));
vi.mock('./DynamicPluginFields', () => ({ DynamicPluginFields: () => null }));
vi.mock('./GenerationProgress', () => ({ GenerationProgress: () => null }));
vi.mock('@/components/works/shared/ProviderSelectionSection', () => ({
    ProviderSelectionSection: () => null,
}));
vi.mock('@/components/works/shared/WebsiteTemplateSelector', () => ({
    WebsiteTemplateSelector: () => null,
}));

import { GeneratorForm } from './GeneratorForm';

const FIRST_PROMPT = 'List open source databases';
const OTHER_PROMPT = 'List vegan restaurants in Lisbon';
const WORK = { id: 'work-1', name: 'Databases', description: '' } as never;
const GENERATED = {
    metadata: { initial_prompt: FIRST_PROMPT, last_request_data: { prompt: FIRST_PROMPT } },
} as never;

const NEVER_GENERATED = {} as never;

function renderForm(config: never = GENERATED) {
    render(<GeneratorForm workId="work-1" work={WORK} config={config} websiteTemplates={[]} />);
}

function submitWith(prompt: string) {
    fireEvent.change(screen.getByPlaceholderText('promptPlaceholder'), {
        target: { value: prompt },
    });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
}

describe('GeneratorForm: a prompt about another topic', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        generateItems.mockResolvedValue({ success: true });
        updateItems.mockResolvedValue({ success: true });
        checkPromptTopic.mockResolvedValue({ offTopic: true });
    });

    it('asks before anything starts', async () => {
        renderForm();
        submitWith(OTHER_PROMPT);

        await screen.findByText('offTopicTitle');
        expect(checkPromptTopic).toHaveBeenCalledWith('work-1', OTHER_PROMPT);
        expect(generateItems).not.toHaveBeenCalled();
    });

    it('updates with that prompt on "Update anyway", without a second check', async () => {
        renderForm();
        submitWith(OTHER_PROMPT);
        fireEvent.click(await screen.findByText('offTopicUpdateAnyway'));

        await waitFor(() => expect(generateItems).toHaveBeenCalledTimes(1));
        expect(generateItems.mock.calls[0][1].prompt).toBe(OTHER_PROMPT);
        expect(checkPromptTopic).toHaveBeenCalledTimes(1);
    });

    it('opens the new-Work form with that prompt on "Create a new Work"', async () => {
        renderForm();
        submitWith(OTHER_PROMPT);
        fireEvent.click(await screen.findByText('offTopicCreateNew'));

        expect(push).toHaveBeenCalledWith(
            expect.stringMatching(/^\/works\/new\?mode=ai#prompt=List\+vegan/),
        );
        expect(generateItems).not.toHaveBeenCalled();
    });

    it('starts at once when the prompt fits', async () => {
        checkPromptTopic.mockResolvedValue({ offTopic: false });
        renderForm();
        submitWith(OTHER_PROMPT);

        await waitFor(() => expect(generateItems).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('offTopicTitle')).toBeNull();
    });

    it('starts when the check itself fails', async () => {
        checkPromptTopic.mockRejectedValue(new Error('network'));
        renderForm();
        submitWith(OTHER_PROMPT);

        await waitFor(() => expect(generateItems).toHaveBeenCalledTimes(1));
    });

    it('checks nothing for an unchanged prompt', async () => {
        renderForm();
        submitWith(`${FIRST_PROMPT} `);

        await waitFor(() => expect(updateItems).toHaveBeenCalledTimes(1));
        expect(checkPromptTopic).not.toHaveBeenCalled();
    });

    it('checks nothing for an empty prompt', () => {
        renderForm();
        submitWith('   ');

        expect(checkPromptTopic).not.toHaveBeenCalled();
        expect(generateItems).not.toHaveBeenCalled();
    });

    it('checks nothing on the first generation', async () => {
        renderForm(NEVER_GENERATED);
        submitWith(OTHER_PROMPT);

        await waitFor(() => expect(generateItems).toHaveBeenCalledTimes(1));
        expect(checkPromptTopic).not.toHaveBeenCalled();
    });
});
