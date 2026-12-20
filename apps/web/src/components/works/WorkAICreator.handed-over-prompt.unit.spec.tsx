import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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
// Sections that load their own data and play no part in the slug.
vi.mock('./RepositoryOwnerCard', () => ({ RepositoryOwnerCard: () => null }));
vi.mock('./detail/generator/DynamicPluginFields', () => ({ DynamicPluginFields: () => null }));
vi.mock('./shared/ProviderSelectionSection', () => ({ ProviderSelectionSection: () => null }));
vi.mock('./shared/WorkTemplatePicker', () => ({ WorkTemplatePicker: () => null }));
vi.mock('./detail/shared', () => ({ CollapsibleSection: () => null }));

import { WorkAICreator } from './WorkAICreator';
import { newWorkHrefWithPrompt } from '@/lib/works/new-work-prompt.shared';

const scrollIntoView = vi.fn();
const promptField = () => document.querySelector('[name="prompt"]') as HTMLTextAreaElement;

describe('WorkAICreator: a prompt handed over by another page', () => {
    beforeEach(() => {
        checkWorkSlug.mockResolvedValue({ available: true, slug: 'x' });
        scrollIntoView.mockClear();
        Element.prototype.scrollIntoView = scrollIntoView;
        window.history.replaceState({}, '', newWorkHrefWithPrompt('List vegan restaurants'));
    });

    afterEach(() => {
        window.history.replaceState({}, '', '/');
    });

    it('opens filled in, and stays editable', () => {
        render(<WorkAICreator websiteTemplates={[]} />);
        expect(promptField().value).toBe('List vegan restaurants');

        fireEvent.change(promptField(), { target: { value: '' } });
        expect(promptField().value).toBe('');
    });

    it('is brought into view', () => {
        render(<WorkAICreator websiteTemplates={[]} />);
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.contexts[0]).toBe(promptField());
    });

    it('leaves the page where it is when no prompt was handed over', () => {
        window.history.replaceState({}, '', '/works/new?mode=ai');
        render(<WorkAICreator websiteTemplates={[]} />);
        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('gives way to the prompt the page itself was opened with', () => {
        render(<WorkAICreator websiteTemplates={[]} initialPrompt="List museums" />);
        expect(promptField().value).toBe('List museums');
    });
});
