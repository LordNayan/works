import { NotFoundException } from '@nestjs/common';
import {
    PROMPT_TOPIC_CHECK_TIMEOUT_MS,
    WorkPromptTopicService,
} from '../work-prompt-topic.service';

const USER = { id: 'user-1' } as never;
const FIRST_PROMPT = 'List open source databases';
const OTHER_PROMPT = 'List vegan restaurants in Lisbon';

function generatedWork(overrides: Record<string, unknown> = {}) {
    return {
        id: 'work-1',
        name: 'Databases',
        description: 'Open source databases',
        configCache: {
            metadata: {
                initial_prompt: FIRST_PROMPT,
                last_request_data: { prompt: 'Add ten graph databases' },
            },
        },
        ...overrides,
    };
}

function makeService(askJson: jest.Mock, work: unknown = generatedWork()) {
    const ensureCanEdit = jest.fn().mockResolvedValue({ work });
    const service = new WorkPromptTopicService({ askJson } as never, { ensureCanEdit } as never);
    (service as unknown as { logger: { warn: jest.Mock } }).logger.warn = jest.fn();
    return { service, ensureCanEdit };
}

const answering = (verdict: string) => jest.fn().mockResolvedValue({ result: { verdict } });

describe('WorkPromptTopicService.isOffTopic', () => {
    it('warns when the prompt is clearly about another subject', async () => {
        const askJson = answering('different_topic');
        const { service } = makeService(askJson);

        await expect(service.isOffTopic('work-1', OTHER_PROMPT, USER)).resolves.toBe(true);

        const [, , options, facadeOptions] = askJson.mock.calls[0];
        expect(options.variables.subject).toContain(FIRST_PROMPT);
        expect(options.variables.newPrompt).toContain(OTHER_PROMPT);
        expect(facadeOptions).toEqual({ userId: 'user-1', workId: 'work-1' });
    });

    it.each(['same_topic', 'unclear'])('goes ahead on "%s"', async (verdict) => {
        const { service } = makeService(answering(verdict));
        await expect(service.isOffTopic('work-1', OTHER_PROMPT, USER)).resolves.toBe(false);
    });

    it.each(['No AI provider is configured', 'Budget exceeded', 'AI response validation failed'])(
        'goes ahead when the check fails: %s',
        async (message) => {
            const { service } = makeService(jest.fn().mockRejectedValue(new Error(message)));
            await expect(service.isOffTopic('work-1', OTHER_PROMPT, USER)).resolves.toBe(false);
        },
    );

    it('goes ahead when no answer comes in time', async () => {
        jest.useFakeTimers();
        try {
            const { service } = makeService(jest.fn(() => new Promise(() => undefined)));
            const answer = service.isOffTopic('work-1', OTHER_PROMPT, USER);
            await jest.advanceTimersByTimeAsync(PROMPT_TOPIC_CHECK_TIMEOUT_MS);
            await expect(answer).resolves.toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([
        ['an empty prompt', '   '],
        ['the first prompt again', ` ${FIRST_PROMPT} `],
        ['the last prompt again', 'Add ten graph databases'],
    ])('asks nothing for %s', async (_case, prompt) => {
        const askJson = answering('different_topic');
        const { service } = makeService(askJson);
        await expect(service.isOffTopic('work-1', prompt, USER)).resolves.toBe(false);
        expect(askJson).not.toHaveBeenCalled();
    });

    it.each([null, undefined, {}, { metadata: {} }])(
        'asks nothing before the first generation (%j)',
        async (configCache) => {
            const askJson = answering('different_topic');
            const { service } = makeService(askJson, generatedWork({ configCache }));
            await expect(service.isOffTopic('work-1', OTHER_PROMPT, USER)).resolves.toBe(false);
            expect(askJson).not.toHaveBeenCalled();
        },
    );

    it('refuses a person who cannot edit the Work, before any AI call', async () => {
        const askJson = answering('different_topic');
        const { service, ensureCanEdit } = makeService(askJson);
        ensureCanEdit.mockRejectedValue(new NotFoundException());
        await expect(service.isOffTopic('work-1', OTHER_PROMPT, USER)).rejects.toThrow(
            NotFoundException,
        );
        expect(askJson).not.toHaveBeenCalled();
    });
});
