// The strip's labels, captions and folder controls follow the page language.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { AttachmentStrip } from './AttachmentStrip';
import type { ComposerAttachment, ComposerFileAttachment } from './attachments';

afterEach(cleanup);

function fileAttachment(
    name: string,
    type: string,
    overrides: Partial<ComposerFileAttachment> = {},
): ComposerFileAttachment {
    return {
        kind: 'file',
        localId: name,
        file: new File(['x'], name, { type }),
        displayName: name,
        progress: 100,
        uploading: false,
        ...overrides,
    };
}

function folderFile(
    path: string,
    overrides: Partial<ComposerFileAttachment> = {},
): ComposerFileAttachment {
    return fileAttachment(path, 'text/plain', { kind: 'folder-file', ...overrides });
}

function renderStrip(locale: string, attachments: ReadonlyArray<ComposerAttachment>) {
    return render(
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)}>
            <AttachmentStrip
                attachments={attachments}
                onRemove={vi.fn()}
                onRetry={vi.fn()}
                onPreview={vi.fn()}
            />
        </NextIntlClientProvider>,
    );
}

describe('AttachmentStrip in the page language', () => {
    it('names the file controls in German', () => {
        renderStrip('de', [
            fileAttachment('notes.txt', 'text/plain'),
            fileAttachment('brief.pdf', 'application/pdf', {
                url: '/api/uploads/user-1/brief.pdf',
            }),
            fileAttachment('draft.txt', 'text/plain', { error: 'Upload fehlgeschlagen (500)' }),
        ]);

        expect(screen.getByRole('list', { name: 'Anhänge' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Vorschau von notes.txt' })).toBeInTheDocument();
        const download = screen.getByRole('link', { name: 'brief.pdf herunterladen' });
        expect(download).toHaveAttribute('title', 'Herunterladen');
        const retry = screen.getByRole('button', { name: 'Upload von draft.txt wiederholen' });
        expect(retry).toHaveAttribute('title', 'Upload wiederholen');
        expect(screen.getByRole('button', { name: 'notes.txt entfernen' })).toBeInTheDocument();
    });

    it('captions a GitHub repository in German', () => {
        renderStrip('de', [
            {
                kind: 'github-repo',
                localId: 'repo',
                url: 'https://github.com/example/app',
                displayName: 'example/app',
            },
        ]);

        expect(screen.getByText('GitHub-Repository')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'example/app entfernen' })).toBeInTheDocument();
    });

    it('labels the folder card and its file list in German', () => {
        renderStrip('de', [folderFile('docs/intro.md'), folderFile('docs/guides/setup.md')]);

        expect(screen.getByText('2 Dateien · 2 B')).toBeInTheDocument();
        const toggle = screen.getByRole('button', { name: 'Ordner docs aufklappen' });
        expect(toggle).toHaveAttribute('title', 'docs: zum Aufklappen klicken');
        expect(screen.getByRole('button', { name: 'Ordner docs entfernen' })).toBeInTheDocument();

        fireEvent.click(toggle);

        expect(toggle).toHaveAccessibleName('Ordner docs zuklappen');
        expect(toggle).toHaveAttribute('title', 'docs: zum Zuklappen klicken');
        expect(screen.getByRole('list', { name: 'Dateien in docs' })).toBeInTheDocument();
        expect(screen.getByTitle('Vorschau von guides/setup.md')).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: 'guides/setup.md entfernen' }),
        ).toBeInTheDocument();
    });

    it('counts failed folder files in German', () => {
        renderStrip('de', [
            folderFile('docs/intro.md', { error: 'Upload fehlgeschlagen (500)' }),
            folderFile('docs/guides/setup.md'),
        ]);

        expect(screen.getByText('1 von 2 fehlgeschlagen')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Ordner docs aufklappen' }));
        expect(
            screen.getByRole('button', { name: 'Upload von intro.md wiederholen' }),
        ).toBeInTheDocument();
    });

    it('uses the Russian plural forms for a folder that is uploading', () => {
        const uploading = { uploading: true, progress: 40 };
        renderStrip('ru', [
            folderFile('docs/a.md', uploading),
            folderFile('docs/b.md', uploading),
            folderFile('docs/c.md', uploading),
            folderFile('docs/d.md', uploading),
            folderFile('docs/e.md', uploading),
        ]);

        expect(screen.getByText('40% · 5 файлов')).toBeInTheDocument();
    });

    it('says one file, not one files, while a one-file folder uploads', () => {
        renderStrip('en', [folderFile('docs/intro.md', { uploading: true, progress: 40 })]);

        expect(screen.getByText('40% · 1 file')).toBeInTheDocument();
    });
});
