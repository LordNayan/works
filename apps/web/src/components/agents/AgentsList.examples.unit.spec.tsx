import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { localeMessages } from '@/lib/__tests__/locale-messages';

/**
 * The Agents composer types out example prompts. They were English on every page; they now come
 * from the page's messages. The composer is stubbed to list the examples it is handed.
 */

vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/hooks/use-start-from-prompt', () => ({
    useStartFromPrompt: () => vi.fn(),
}));
vi.mock('@/components/common/PromptComposer', () => ({
    PromptComposer: ({ placeholderExamples }: { placeholderExamples?: ReadonlyArray<string> }) => (
        <ul aria-label="examples">
            {placeholderExamples?.map((example) => (
                <li key={example}>{example}</li>
            ))}
        </ul>
    ),
    buildAttachmentRefs: () => [],
}));
vi.mock('./AgentTemplateChips', () => ({
    AgentTemplateChips: () => null,
}));
vi.mock('./AgentCard', () => ({
    AgentCard: () => null,
}));

import { AgentsList } from './AgentsList';

describe('AgentsList example prompts', () => {
    it('hands the composer its example prompts in the page language', () => {
        render(
            <NextIntlClientProvider locale="de" messages={localeMessages('de')}>
                <AgentsList agents={[]} />
            </NextIntlClientProvider>,
        );

        const examples = screen.getAllByRole('listitem');
        expect(examples).toHaveLength(4);
        expect(examples[0]).toHaveTextContent(
            'z. B. „Rechercheassistent, der Paper zur KI-Sicherheit sammelt und jede Woche zusammenfasst“',
        );
    });
});
