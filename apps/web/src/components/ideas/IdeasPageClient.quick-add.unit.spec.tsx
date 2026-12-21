import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComposerAttachment } from '@/components/common/PromptComposer';
import { localeMessages } from '@/lib/__tests__/locale-messages';

/**
 * The quick-add box refuses to start the chat while an attachment is still uploading or has
 * failed. Both refusals were English on every page; they now come from the page's messages.
 * The composer is stubbed so a test can hand the page an attachment in either state.
 */

const composer = vi.hoisted(() => ({ attachments: [] as unknown[] }));

vi.mock('@/components/common/PromptComposer', () => ({
    PromptComposer: ({
        onChange,
        onSubmit,
        onAttachmentsChange,
        placeholderExamples,
    }: {
        onChange: (value: string) => void;
        onSubmit: () => void;
        onAttachmentsChange?: (attachments: ReadonlyArray<ComposerAttachment>) => void;
        placeholderExamples?: ReadonlyArray<string>;
    }) => (
        <div>
            <ul aria-label="examples">
                {placeholderExamples?.map((example) => (
                    <li key={example}>{example}</li>
                ))}
            </ul>
            <button type="button" onClick={() => onChange('A long enough idea description')}>
                type
            </button>
            <button
                type="button"
                onClick={() => onAttachmentsChange?.(composer.attachments as ComposerAttachment[])}
            >
                attach
            </button>
            <button type="button" onClick={onSubmit}>
                submit
            </button>
        </div>
    ),
    buildAttachmentRefs: () => [],
}));
vi.mock('@/i18n/navigation', () => ({
    useRouter: () => ({ push: vi.fn() }),
    usePathname: () => '/ideas',
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
        <a href={href}>{children}</a>
    ),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const startFromPrompt = vi.fn();
vi.mock('@/lib/hooks/use-start-from-prompt', () => ({
    useStartFromPrompt: () => startFromPrompt,
}));
vi.mock('@/app/actions/dashboard/work-proposals', () => ({
    createIdeaAction: vi.fn(),
    buildIdeaAction: vi.fn(),
    dismissProposalAction: vi.fn(),
}));

import { IdeasPageClient } from './IdeasPageClient';

function submitWith(attachments: unknown[]) {
    composer.attachments = attachments;
    render(
        <NextIntlClientProvider locale="de" messages={localeMessages('de')}>
            <IdeasPageClient initialIdeas={[]} />
        </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByText('type'));
    fireEvent.click(screen.getByText('attach'));
    fireEvent.click(screen.getByText('submit'));
}

describe('IdeasPageClient quick-add: attachments before the chat starts', () => {
    beforeEach(() => {
        vi.mocked(toast.error).mockClear();
        startFromPrompt.mockClear();
    });

    it('hands the composer its example prompts in the page language', () => {
        render(
            <NextIntlClientProvider locale="de" messages={localeMessages('de')}>
                <IdeasPageClient initialIdeas={[]} />
            </NextIntlClientProvider>,
        );

        const examples = screen.getAllByRole('listitem');
        expect(examples).toHaveLength(6);
        expect(examples[0]).toHaveTextContent(
            'z. B. „Eine kuratierte Liste der besten KI-Coding-Agenten, die dieses Jahr erschienen sind“',
        );
    });

    it('asks to wait for an upload in the page language', () => {
        submitWith([{ kind: 'file', uploading: true }]);

        expect(toast.error).toHaveBeenCalledWith(
            'Warten Sie, bis die Anhänge hochgeladen sind, bevor Sie den Chat starten.',
        );
        expect(startFromPrompt).not.toHaveBeenCalled();
    });

    it('asks to remove a failed upload in the page language', () => {
        submitWith([{ kind: 'file', uploading: false, error: 'Too large' }]);

        expect(toast.error).toHaveBeenCalledWith(
            'Entfernen Sie fehlgeschlagene Anhänge, bevor Sie den Chat starten.',
        );
        expect(startFromPrompt).not.toHaveBeenCalled();
    });
});
