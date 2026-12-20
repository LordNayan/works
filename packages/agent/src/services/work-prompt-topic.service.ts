import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { AiFacadeService } from '../facades/ai.facade';
import type { User } from '../entities/user.entity';
import type { Work } from '../entities/work.entity';
import { fenceUntrusted } from '../utils/untrusted-content';
import { WorkOwnershipService } from './work-ownership.service';

/** A person waits for this answer before their update starts. */
export const PROMPT_TOPIC_CHECK_TIMEOUT_MS = 8_000;

const SUBJECT_MAX_LENGTH = 4_000;
const PROMPT_MAX_LENGTH = 4_000;

const promptTopicSchema = z.object({
    verdict: z
        .enum(['same_topic', 'different_topic', 'unclear'])
        .describe('Whether the new instructions belong to the subject of the Work'),
});

export const PROMPT_TOPIC_PROMPT = `
You check one thing: whether new instructions for an existing collection of content are about its subject.

{subject}

{newPrompt}

Answer with one verdict:
- "same_topic" when the new instructions continue, narrow, widen, correct or reorganize the collection, or only say how to do the work (a number of items, a language, a tone, sources to use).
- "different_topic" only when they clearly ask for another subject, so that the result would belong in a separate collection.
- "unclear" in every other case.
`;

@Injectable()
export class WorkPromptTopicService {
    private readonly logger = new Logger(WorkPromptTopicService.name);

    constructor(
        private readonly aiFacade: AiFacadeService,
        private readonly ownershipService: WorkOwnershipService,
    ) {}

    /**
     * Whether a person's new prompt is clearly about something else than the Work.
     * It only ever warns: no provider, no credit, a timeout or an unclear answer
     * all answer `false`, and the update goes ahead.
     */
    async isOffTopic(workId: string, prompt: string, user: User): Promise<boolean> {
        const { work } = await this.ownershipService.ensureCanEdit(workId, user.id);
        const earlierPrompts = earlierPromptsOf(work);
        if (!isNewPrompt(prompt, earlierPrompts)) return false;

        try {
            const verdict = await withinTimeout(
                this.askVerdict(work, earlierPrompts[0], prompt, user),
            );
            return verdict === 'different_topic';
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            this.logger.warn(`Topic check of work ${workId} gave no answer: ${reason}`);
            return false;
        }
    }

    private async askVerdict(work: Work, firstPrompt: string, newPrompt: string, user: User) {
        const { result } = await this.aiFacade.askJson(
            PROMPT_TOPIC_PROMPT,
            promptTopicSchema,
            {
                temperature: 0,
                variables: {
                    subject: fenceUntrusted('collection', describeSubject(work, firstPrompt), {
                        source: 'the collection',
                        maxChars: SUBJECT_MAX_LENGTH,
                    }),
                    newPrompt: fenceUntrusted('new_instructions', newPrompt, {
                        source: 'the new instructions',
                        maxChars: PROMPT_MAX_LENGTH,
                    }),
                },
                routing: { complexity: 'simple' },
            },
            { userId: user.id, workId: work.id },
        );
        return result.verdict;
    }
}

/** The prompts the Work was built from, the first one first. Empty before its first generation. */
function earlierPromptsOf(work: Work): string[] {
    const metadata = work.configCache?.metadata as
        { initial_prompt?: unknown; last_request_data?: { prompt?: unknown } } | undefined;
    const candidates = [metadata?.initial_prompt, metadata?.last_request_data?.prompt];
    return candidates.filter(
        (prompt): prompt is string => typeof prompt === 'string' && prompt.trim() !== '',
    );
}

function isNewPrompt(prompt: string, earlierPrompts: string[]): boolean {
    const trimmed = prompt.trim();
    if (!trimmed || earlierPrompts.length === 0) return false;
    return !earlierPrompts.some((earlier) => earlier.trim() === trimmed);
}

function describeSubject(work: Work, firstPrompt: string): string {
    return [
        `Name: ${work.name}`,
        `Description: ${work.description ?? ''}`,
        `First instructions: ${firstPrompt}`,
    ].join('\n');
}

/** The call itself is not cancelled: its late answer is ignored. */
async function withinTimeout<T>(answer: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`no answer within ${PROMPT_TOPIC_CHECK_TIMEOUT_MS} ms`)),
            PROMPT_TOPIC_CHECK_TIMEOUT_MS,
        );
        timer.unref?.();
    });
    try {
        return await Promise.race([answer, timeout]);
    } finally {
        clearTimeout(timer);
    }
}
