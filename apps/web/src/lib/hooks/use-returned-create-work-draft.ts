'use client';

import { useMemo, useSyncExternalStore } from 'react';
import {
    parseCreateWorkDraft,
    readStoredCreateWorkDraft,
    type CreateWorkDraft,
} from '@/lib/works/create-work-draft.shared';

function subscribeToNothing(): () => void {
    return () => undefined;
}

function readNothing(): string | null {
    return null;
}

/**
 * The create-Work draft saved before a Connect sign-in, read only when the page
 * is that sign-in's return. Anywhere else a stored draft is ignored. The server
 * render has no storage, so the draft arrives on the first client render.
 */
export function useReturnedCreateWorkDraft(returnedFromConnect: boolean): CreateWorkDraft | null {
    const raw = useSyncExternalStore(subscribeToNothing, readStoredCreateWorkDraft, readNothing);
    return useMemo(() => {
        if (!returnedFromConnect) {
            return null;
        }
        return parseCreateWorkDraft(raw);
    }, [raw, returnedFromConnect]);
}
