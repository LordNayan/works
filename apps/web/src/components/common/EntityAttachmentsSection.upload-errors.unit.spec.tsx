// A failed upload on a Mission, Idea, Agent or Task is reported in the page language.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { UploadError } from '@/lib/api/uploads';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { EntityAttachmentsSection } from './EntityAttachmentsSection';

// The section's button can render as a link; routing is not under test here.
vi.mock('@/i18n/navigation', () => ({
    Link: ({ children, href }: { children: ReactNode; href: string }) => (
        <a href={href}>{children}</a>
    ),
}));

afterEach(cleanup);

const TEST_ID = 'attachments';

function renderWithUploader(uploader: (file: File) => Promise<{ id: string; url?: string }>) {
    render(
        <NextIntlClientProvider locale="de" messages={localeMessages('de')}>
            <EntityAttachmentsSection
                initial={[]}
                onAttach={vi.fn()}
                onDetach={vi.fn()}
                uploader={uploader}
                testId={TEST_ID}
            />
        </NextIntlClientProvider>,
    );
    fireEvent.change(screen.getByTestId(`${TEST_ID}-input`), {
        target: { files: [new File(['x'], 'tool.exe', { type: 'application/x-msdownload' })] },
    });
}

describe('EntityAttachmentsSection upload errors', () => {
    it("words the API's refusal in German", async () => {
        renderWithUploader(() =>
            Promise.reject(
                new UploadError('MIME type not allowed', 415, 'server', 'MimeNotAllowed'),
            ),
        );

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Dieser Dateityp kann nicht hochgeladen werden.',
        );
    });

    it('says the upload failed in German when the failure has no message', async () => {
        renderWithUploader(() => Promise.reject('offline'));

        expect(await screen.findByRole('alert')).toHaveTextContent('Upload fehlgeschlagen');
    });
});
