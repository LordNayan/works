import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    switchWebsiteTemplate: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
    Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/app/actions/dashboard/generator', () => ({
    generateItems: vi.fn(),
    updateItems: vi.fn(),
    checkPromptTopic: vi.fn(),
}));
vi.mock('@/app/actions/dashboard/generator-form', () => ({
    getFormSchema: vi.fn().mockResolvedValue({ success: false }),
}));
vi.mock('@/app/actions/dashboard/works', () => ({ updateWorkTemplate: vi.fn() }));
vi.mock('@/app/actions/dashboard/deploy', () => ({
    switchWebsiteTemplate: mocks.switchWebsiteTemplate,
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
vi.mock('../WorkDetailContext', () => ({
    useWorkDetail: () => ({ updateGenerateStatus: vi.fn() }),
}));
vi.mock('./UpdateItemsFields', () => ({ UpdateItemsFields: () => null }));
vi.mock('./DynamicPluginFields', () => ({ DynamicPluginFields: () => null }));
vi.mock('./GenerationProgress', () => ({ GenerationProgress: () => null }));
vi.mock('@/components/works/shared/ProviderSelectionSection', () => ({
    ProviderSelectionSection: () => null,
}));
// Stands in for the picker: unlock the locked template, then pick another one.
vi.mock('@/components/works/shared/WebsiteTemplateSelector', () => ({
    WebsiteTemplateSelector: ({
        onChange,
        helperLinkOnClick,
    }: {
        onChange: (id: string) => void;
        helperLinkOnClick?: () => void;
    }) => (
        <>
            <button type="button" onClick={helperLinkOnClick}>
                unlock template
            </button>
            <button type="button" onClick={() => onChange('template-b')}>
                pick template-b
            </button>
        </>
    ),
}));

import { GeneratorForm } from './GeneratorForm';

const WORK = {
    id: 'work-1',
    name: 'Databases',
    description: '',
    websiteTemplateId: 'template-a',
    websiteRepositoryInitialized: true,
} as never;
const GENERATED = {
    metadata: {
        initial_prompt: 'List open source databases',
        last_request_data: { prompt: 'List open source databases' },
    },
} as never;

async function switchTemplate() {
    render(<GeneratorForm workId="work-1" work={WORK} config={GENERATED} websiteTemplates={[]} />);
    fireEvent.click(screen.getByText('unlock template'));
    fireEvent.click(screen.getByText('pick template-b'));
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    fireEvent.click(await screen.findByText('form.websiteTemplate.switchConfirmButton'));
}

describe('GeneratorForm: switching the template of a Work that has its repository', () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => cleanup());

    it('confirms the switch in the language of the page when the server sends no message', async () => {
        mocks.switchWebsiteTemplate.mockResolvedValue({
            success: true,
            data: { status: 'success' },
            error: null,
        });

        await switchTemplate();

        await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('templateSwitched'));
        expect(mocks.switchWebsiteTemplate).toHaveBeenCalledWith('work-1', 'template-b');
    });

    it('keeps the message the server sends', async () => {
        mocks.switchWebsiteTemplate.mockResolvedValue({
            success: true,
            data: { status: 'success', message: 'Website template switched successfully.' },
            error: null,
        });

        await switchTemplate();

        await waitFor(() =>
            expect(mocks.toast.success).toHaveBeenCalledWith(
                'Website template switched successfully.',
            ),
        );
    });
});
