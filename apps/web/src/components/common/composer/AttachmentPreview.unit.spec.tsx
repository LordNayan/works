// The preview's controls and its reading, truncation and failure notes follow the page language.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { AttachmentPreview } from './AttachmentPreview';
import { TEXT_PREVIEW_BYTES, type ComposerFileAttachment } from './attachments';

afterEach(cleanup);

function textAttachment(file: File, url?: string): ComposerFileAttachment {
    return {
        kind: 'file',
        localId: file.name,
        file,
        displayName: file.name,
        progress: 100,
        uploading: false,
        url,
    };
}

/** A text file whose read fails, as a file removed from disk after it was picked would. */
function unreadableFile(name: string): File {
    const file = new File(['x'], name, { type: 'text/plain' });
    Object.defineProperty(file, 'slice', {
        value: () => ({ text: () => Promise.reject(new Error('NotReadableError')) }),
    });
    return file;
}

const ATTACHMENTS = [
    textAttachment(
        new File(['a'.repeat(TEXT_PREVIEW_BYTES + 1)], 'notes.txt', { type: 'text/plain' }),
        '/api/uploads/user-1/notes.txt',
    ),
    textAttachment(unreadableFile('broken.txt')),
];

function Harness() {
    const [index, setIndex] = useState(0);
    return (
        <NextIntlClientProvider locale="de" messages={localeMessages('de')}>
            <AttachmentPreview
                attachments={ATTACHMENTS}
                index={index}
                onIndexChange={setIndex}
                onClose={vi.fn()}
            />
        </NextIntlClientProvider>
    );
}

describe('AttachmentPreview in the page language', () => {
    it('names the viewer and its controls in German', () => {
        render(<Harness />);

        expect(
            screen.getByRole('dialog', { name: 'Anhangsvorschau: notes.txt' }),
        ).toBeInTheDocument();
        expect(screen.getByText(/· 1 von 2$/)).toBeInTheDocument();
        const download = screen.getByRole('link', { name: 'notes.txt herunterladen' });
        expect(download).toHaveAttribute('title', 'Herunterladen');
        const close = screen.getByRole('button', { name: 'Anhangsvorschau schließen' });
        expect(close).toHaveAttribute('title', 'Schließen (Esc)');
        expect(screen.getByRole('button', { name: 'Vorheriger Anhang' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Nächster Anhang' })).toBeInTheDocument();
        expect(screen.getByText('Datei wird gelesen…')).toBeInTheDocument();
    });

    it('says in German that a long file is cut and that a file could not be read', async () => {
        render(<Harness />);

        expect(
            await screen.findByText('Die ersten 128 KB dieser Datei werden angezeigt.'),
        ).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Nächster Anhang' }));

        expect(
            await screen.findByText('Diese Datei konnte nicht gelesen werden.'),
        ).toBeInTheDocument();
    });
});
