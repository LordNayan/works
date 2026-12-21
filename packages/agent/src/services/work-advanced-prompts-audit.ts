import type { WorkAdvancedPrompts } from '../entities/work-advanced-prompts.entity';

/** The prompt fields of a Work's advanced prompts, one per AI task of a generation. */
export const ADVANCED_PROMPT_FIELDS = [
    'relevanceAssessment',
    'itemGeneration',
    'itemExtraction',
    'searchQuery',
    'categorization',
    'deduplication',
    'sourceValidation',
] as const;

export type AdvancedPromptField = (typeof ADVANCED_PROMPT_FIELDS)[number];

/** The fields that hold a non-empty prompt. */
export function activeAdvancedPromptFields(
    prompts: WorkAdvancedPrompts | null,
): AdvancedPromptField[] {
    if (!prompts) return [];
    return ADVANCED_PROMPT_FIELDS.filter((field) => {
        const value = prompts[field];
        return typeof value === 'string' && value.length > 0;
    });
}

/**
 * Attribution audit log entry for advanced prompts loaded into a generation:
 * field names only, never the prompt text, which is editor-controlled,
 * untrusted and a prompt-injection surface.
 */
export function advancedPromptsLoadedLogEntry(workId: string, prompts: WorkAdvancedPrompts | null) {
    return {
        message: 'advanced-prompts loaded for generation',
        workId,
        activeFields: activeAdvancedPromptFields(prompts),
    };
}
