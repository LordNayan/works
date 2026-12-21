import { estimateTokens } from '../agents/prompt-assembler.service';

export interface SkillBudgetCandidate {
    readonly slug: string;
    readonly body: string;
    readonly priority: number;
}

export interface DroppedSkill<T extends SkillBudgetCandidate> {
    readonly skill: T;
    readonly skillTokens: number;
    readonly usedTokens: number;
}

export interface SkillBudgetFit<T extends SkillBudgetCandidate> {
    readonly kept: T[];
    readonly dropped: DroppedSkill<T>[];
}

/**
 * Skills feature, Phase 10.4 greedy fit-into-budget: keep skills in
 * priority order (lower = higher) until the next one would push the
 * bundle over `capTokens`. A skill that does not fit is dropped whole,
 * never cut, and a smaller one after it may still fit.
 *
 * Token count uses the char/4 estimator of the prompt assembler so every
 * cap that reads it agrees.
 */
export function fitSkillsToTokenBudget<T extends SkillBudgetCandidate>(
    skills: readonly T[],
    capTokens: number,
): SkillBudgetFit<T> {
    const sorted = [...skills].sort((a, b) => a.priority - b.priority);
    const kept: T[] = [];
    const dropped: DroppedSkill<T>[] = [];
    let usedTokens = 0;
    for (const skill of sorted) {
        const skillTokens = estimateTokens(skill.body);
        const fits = usedTokens + skillTokens <= capTokens;
        if (fits) {
            kept.push(skill);
            usedTokens += skillTokens;
            continue;
        }
        dropped.push({ skill, skillTokens, usedTokens });
    }
    return { kept, dropped };
}
