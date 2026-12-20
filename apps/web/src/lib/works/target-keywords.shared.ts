/**
 * The target keywords of a new Work's first generation: the ones the person typed in the
 * pipeline settings, or the AI's suggestions when they typed none.
 *
 * `typed` comes from a form driven by the pipeline's own schema, so its type is not known here.
 */
export function targetKeywordsFor(typed: unknown, suggested: string[]): string[] {
    if (!Array.isArray(typed)) return suggested;

    const keywords = typed
        .filter((keyword): keyword is string => typeof keyword === 'string')
        .map((keyword) => keyword.trim())
        .filter((keyword) => keyword !== '');

    return keywords.length > 0 ? keywords : suggested;
}
