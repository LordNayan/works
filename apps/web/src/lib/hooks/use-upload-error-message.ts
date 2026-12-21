'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import type { UploadError } from '@/lib/api/uploads';

/** The API's upload refusal codes (`apps/api/src/uploads/uploads.service.ts`) worded on screen. */
const REFUSAL_KEYS = {
    EmptyFile: 'empty',
    FileTooLarge: 'tooLarge',
    MimeNotAllowed: 'typeNotAllowed',
    MimeMismatch: 'typeMismatch',
    NotTextContent: 'typeMismatch',
} as const;

type RefusalCode = keyof typeof REFUSAL_KEYS;

const PAYLOAD_TOO_LARGE = 413;

function isRefusalCode(code: string | undefined): code is RefusalCode {
    if (code === undefined) {
        return false;
    }
    return Object.hasOwn(REFUSAL_KEYS, code);
}

/**
 * Words an `UploadError` in the page language. A refusal the API words
 * without a known code (a bad Work id, say) keeps the API's own text, as
 * before; the error's English `message` is left untouched for logs.
 */
export function useUploadErrorMessage(): (error: UploadError) => string {
    const t = useTranslations('common.uploadErrors');
    return useCallback(
        (error: UploadError) => {
            if (isRefusalCode(error.code)) {
                return t(REFUSAL_KEYS[error.code]);
            }
            if (error.status === PAYLOAD_TOO_LARGE) {
                return t('tooLarge');
            }
            if (error.reason === 'server') {
                return error.message;
            }
            if (error.reason === 'rejected') {
                return t('rejected', { status: error.status });
            }
            return t(error.reason);
        },
        [t],
    );
}
