import type { AdvancedPromptsContext, IPipelineContext } from '@ever-works/plugin';

/**
 * Advanced prompts feature: put the prompts looked up at the start of a run
 * on its context. A resumed run's checkpoint may still carry the prompts of
 * the run it resumes; the fresh lookup wins, so a prompt removed since then
 * is not applied. A context that never had any is left untouched.
 */
export function applyAdvancedPrompts(
    context: IPipelineContext,
    prompts: AdvancedPromptsContext | null,
): void {
    if (prompts) {
        context.advancedPrompts = prompts;
        return;
    }
    if (context.advancedPrompts === undefined) return;
    context.advancedPrompts = null;
}
