'use client';

import { useSyncExternalStore } from 'react';
import { readNewWorkPrompt } from '@/lib/works/new-work-prompt.shared';

function subscribeToHash(onChange: () => void): () => void {
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
}

/** The prompt another page opened the new-Work form with. The server never sees it. */
export function useHandedOverPrompt(): string {
    const hash = useSyncExternalStore(
        subscribeToHash,
        () => window.location.hash,
        () => '',
    );
    return readNewWorkPrompt(hash);
}
