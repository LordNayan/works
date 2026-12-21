import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { UploadError } from '@/lib/api/uploads';
import { localeMessages } from '@/lib/__tests__/locale-messages';
import { useUploadErrorMessage } from './use-upload-error-message';

function wordIn(locale: string, error: UploadError): string {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <NextIntlClientProvider locale={locale} messages={localeMessages(locale)}>
            {children}
        </NextIntlClientProvider>
    );
    const { result } = renderHook(() => useUploadErrorMessage(), { wrapper });
    return result.current(error);
}

describe('useUploadErrorMessage', () => {
    it("words the API's refusal codes in German", () => {
        const cases: ReadonlyArray<[string, string]> = [
            ['FileTooLarge', 'Diese Datei ist größer als das Upload-Limit.'],
            ['MimeNotAllowed', 'Dieser Dateityp kann nicht hochgeladen werden.'],
            ['MimeMismatch', 'Der Inhalt dieser Datei passt nicht zu ihrem Typ.'],
            ['NotTextContent', 'Der Inhalt dieser Datei passt nicht zu ihrem Typ.'],
            ['EmptyFile', 'Diese Datei ist leer.'],
        ];
        for (const [code, german] of cases) {
            const error = new UploadError('English text from the API', 400, 'server', code);
            expect(wordIn('de', error)).toBe(german);
        }
    });

    it('words a refusal too large for the server to read as too large', () => {
        const error = new UploadError('Payload Too Large', 413, 'server');

        expect(wordIn('de', error)).toBe('Diese Datei ist größer als das Upload-Limit.');
    });

    it("words the upload's own failures in German", () => {
        const cases: ReadonlyArray<[UploadError, string]> = [
            [new UploadError('Upload aborted', 0, 'aborted'), 'Upload abgebrochen'],
            [
                new UploadError('Network error during upload', 0, 'network'),
                'Netzwerkfehler beim Upload',
            ],
            [new UploadError('Upload timed out', 0, 'timeout'), 'Zeitüberschreitung beim Upload'],
            [
                new UploadError('Upload failed (502)', 502, 'rejected'),
                'Upload fehlgeschlagen (502)',
            ],
        ];
        for (const [error, german] of cases) {
            expect(wordIn('de', error)).toBe(german);
        }
    });

    it('keeps the text the API wrote for a refusal it sent no known code for', () => {
        const error = new UploadError('workId must be a UUID', 400, 'server', 'InvalidWorkId');

        expect(wordIn('de', error)).toBe('workId must be a UUID');
    });
});
