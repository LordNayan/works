import { markdownPlainTextWithin } from '@ever-works/contracts';

/** GitHub refuses a longer repository description. */
export const REPOSITORY_DESCRIPTION_MAX_LENGTH = 350;

const LINE_BREAKS = /\r\n?|[\v\f\u0085\u2028\u2029]/g;
const CONTROL_CHARACTERS = /[^\P{Cc}\n\t]/gu;

/**
 * A Work's description is Markdown of any length. A Git provider shows a
 * repository's description as one line of plain text and refuses control
 * characters, so this is the only form that leaves for a provider.
 */
export function toRepositoryDescription(description: string | null | undefined): string {
    if (!description) return '';
    const printable = description.replace(LINE_BREAKS, '\n').replace(CONTROL_CHARACTERS, '');
    return markdownPlainTextWithin(printable, REPOSITORY_DESCRIPTION_MAX_LENGTH);
}
