import type { IAiFacade, SchemaType, StepExecutionContext } from '@ever-works/plugin';
import { withGeneratorSkills } from '../with-generator-skills';

const SCHEMA: SchemaType<{ ok: boolean }> = {
    parse: (data: unknown) => data as { ok: boolean },
    safeParse: (data: unknown) => ({ success: true, data: data as { ok: boolean } }),
};
const FACADE_OPTIONS = { userId: 'user-marie', workId: 'work-1' };
const SKILLS =
    '## Skills\n\n<skill slug="house-style" priority="10">\nKeep {topic} short.\n</skill>';

function contextWithAskJson() {
    const askJson = jest.fn().mockResolvedValue({ result: { ok: true } });
    const createChatCompletion = jest.fn();
    const aiFacade = { askJson, createChatCompletion } as unknown as IAiFacade;
    const execContext = { aiFacade, work: { id: 'work-1' } } as unknown as StepExecutionContext;
    return { execContext, askJson, createChatCompletion };
}

describe('withGeneratorSkills', () => {
    it('returns the same context, untouched, when no skill is bound', async () => {
        const { execContext, askJson } = contextWithAskJson();

        const result = withGeneratorSkills(execContext, undefined);
        await result.aiFacade.askJson(
            'List {topic}.',
            SCHEMA,
            { variables: { topic: 'tools' } },
            FACADE_OPTIONS,
        );

        expect(result).toBe(execContext);
        expect(askJson).toHaveBeenCalledWith(
            'List {topic}.',
            SCHEMA,
            { variables: { topic: 'tools' } },
            FACADE_OPTIONS,
        );
    });

    it('appends the skills after the substituted instruction and keeps the other options', async () => {
        const { execContext, askJson } = contextWithAskJson();
        const routing = { complexity: 'medium' as const };

        const result = withGeneratorSkills(execContext, SKILLS);
        await result.aiFacade.askJson(
            'List {topic}.',
            SCHEMA,
            { temperature: 0.2, routing, variables: { topic: 'tools' } },
            FACADE_OPTIONS,
        );

        expect(askJson).toHaveBeenCalledWith(
            `List tools.\n\n${SKILLS}`,
            SCHEMA,
            { temperature: 0.2, routing },
            FACADE_OPTIONS,
        );
    });

    it('never reads a {word} inside a skill as a template variable', async () => {
        const { execContext, askJson } = contextWithAskJson();

        await withGeneratorSkills(execContext, SKILLS).aiFacade.askJson(
            'List {topic}.',
            SCHEMA,
            { variables: { topic: 'tools' } },
            FACADE_OPTIONS,
        );

        expect(askJson.mock.calls[0][0]).toContain('Keep {topic} short.');
    });

    it('leaves the chat-completion methods and the rest of the context as they were', () => {
        const { execContext, createChatCompletion } = contextWithAskJson();

        const result = withGeneratorSkills(execContext, SKILLS);

        expect(result.aiFacade.createChatCompletion).toBe(createChatCompletion);
        expect(result.work).toBe(execContext.work);
        expect(execContext.aiFacade.askJson).not.toBe(result.aiFacade.askJson);
    });
});
