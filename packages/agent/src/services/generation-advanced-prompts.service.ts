import { Injectable, Logger } from '@nestjs/common';
import type { AdvancedPromptsContext } from '@ever-works/plugin';
import { WorkAdvancedPromptsRepository } from '../database/repositories/work-advanced-prompts.repository';
import type { WorkAdvancedPrompts } from '../entities/work-advanced-prompts.entity';
import {
    activeAdvancedPromptFields,
    advancedPromptsLoadedLogEntry,
} from './work-advanced-prompts-audit';

function toAdvancedPromptsContext(prompts: WorkAdvancedPrompts): AdvancedPromptsContext {
    return {
        relevanceAssessment: prompts.relevanceAssessment,
        itemGeneration: prompts.itemGeneration,
        itemExtraction: prompts.itemExtraction,
        searchQuery: prompts.searchQuery,
        categorization: prompts.categorization,
        deduplication: prompts.deduplication,
        sourceValidation: prompts.sourceValidation,
    };
}

/**
 * Advanced prompts feature: the custom prompts a Work's generation applies,
 * as the pipeline context carries them.
 *
 * Like `WorkAdvancedPromptsService.getPromptsForGeneration` it checks no
 * access: call it only with the id of the Work the run generates. Its one
 * method is also what the Trigger.dev worker reaches over the internal RPC
 * channel, so it must stay the only one.
 */
@Injectable()
export class GenerationAdvancedPromptsService {
    private readonly logger = new Logger(GenerationAdvancedPromptsService.name);

    constructor(private readonly repository: WorkAdvancedPromptsRepository) {}

    /** `null` when the Work has no saved prompt. */
    async resolveForGeneration(workId: string): Promise<AdvancedPromptsContext | null> {
        const prompts = await this.repository.findByWorkId(workId);
        this.logger.log(advancedPromptsLoadedLogEntry(workId, prompts));
        const hasPrompt = activeAdvancedPromptFields(prompts).length > 0;
        if (!prompts || !hasPrompt) return null;
        return toAdvancedPromptsContext(prompts);
    }
}
