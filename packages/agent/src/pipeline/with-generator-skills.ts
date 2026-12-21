import { substituteVariables } from '@ever-works/plugin';
import type {
    AskJsonOptions,
    AskJsonResponse,
    FacadeOptions,
    IAiFacade,
    SchemaType,
    StepExecutionContext,
} from '@ever-works/plugin';

/**
 * Skills feature: the step context a generation run hands to its steps
 * when skills are bound for the generator: every `askJson` instruction
 * ends with the skills block. Pipelines send their instructions through
 * `askJson` only; the chat-completion methods stay as they are.
 *
 * Variables are substituted first, then the block is appended, so a
 * `{word}` written inside a skill is never read as a template variable.
 * With no block, the context is returned as it is.
 */
export function withGeneratorSkills(
    execContext: StepExecutionContext,
    skillsBlock: string | undefined,
): StepExecutionContext {
    if (!skillsBlock) return execContext;
    return { ...execContext, aiFacade: appendSkillsToAskJson(execContext.aiFacade, skillsBlock) };
}

function appendSkillsToAskJson(aiFacade: IAiFacade, skillsBlock: string): IAiFacade {
    return {
        ...aiFacade,
        askJson: <T, Template extends string = string>(
            promptTemplate: Template,
            schema: SchemaType<T>,
            options: AskJsonOptions<Template> | undefined,
            facadeOptions: FacadeOptions,
        ): Promise<AskJsonResponse<T>> => {
            const { variables, ...forwarded } = options ?? {};
            const prompt = substituteVariables(promptTemplate, variables);
            return aiFacade.askJson(
                `${prompt}\n\n${skillsBlock}`,
                schema,
                forwarded,
                facadeOptions,
            );
        },
    };
}
