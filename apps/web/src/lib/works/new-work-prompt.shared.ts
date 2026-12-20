import { ROUTES } from '@/lib/constants';
import { sanitizePrompt } from '@/lib/utils/sanitize';

const PROMPT_KEY = 'prompt';
const PROMPT_MAX_LENGTH = 5000;

/**
 * The new-Work form opened with a prompt. The prompt rides in the fragment: a
 * query of a few thousand non-Latin characters is longer than a server accepts,
 * and a fragment never reaches a server log.
 */
export function newWorkHrefWithPrompt(prompt: string): string {
    const fragment = new URLSearchParams({ [PROMPT_KEY]: prompt.trim() });
    return `${ROUTES.DASHBOARD_WORKS_NEW}?mode=ai#${fragment.toString()}`;
}

/** The prompt of {@link newWorkHrefWithPrompt}, or an empty text. */
export function readNewWorkPrompt(hash: string): string {
    const fragment = new URLSearchParams(hash.replace(/^#/, ''));
    return sanitizePrompt(fragment.get(PROMPT_KEY) ?? '', PROMPT_MAX_LENGTH);
}
