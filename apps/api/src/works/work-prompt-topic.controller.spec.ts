jest.mock('@ever-works/agent/services', () => ({ WorkPromptTopicService: class {} }));
jest.mock('../auth', () => ({
    AuthService: class {},
    AuthSessionGuard: class {},
    CurrentUser: () => () => undefined,
}));

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CheckPromptTopicDto } from './dto/check-prompt-topic.dto';
import { WorkPromptTopicController } from './work-prompt-topic.controller';

const AUTH = { userId: 'user-1' } as never;

describe('WorkPromptTopicController', () => {
    it.each([true, false])('answers offTopic %s for the person who asks', async (offTopic) => {
        const user = { id: 'user-1' };
        const isOffTopic = jest.fn().mockResolvedValue(offTopic);
        const getUser = jest.fn().mockResolvedValue(user);
        const controller = new WorkPromptTopicController(
            { getUser } as never,
            { isOffTopic } as never,
        );

        const body = { prompt: 'List vegan restaurants' };
        await expect(controller.checkPromptTopic(AUTH, 'work-1', body)).resolves.toEqual({
            offTopic,
        });
        expect(isOffTopic).toHaveBeenCalledWith('work-1', body.prompt, user);
    });
});

describe('CheckPromptTopicDto', () => {
    const errorsFor = (prompt: unknown) =>
        validate(plainToInstance(CheckPromptTopicDto, { prompt }));

    it('takes any prompt an update takes', async () => {
        await expect(errorsFor('a'.repeat(5000))).resolves.toHaveLength(0);
    });

    it.each([undefined, 12, 'a'.repeat(5001)])('refuses %p', async (prompt) => {
        await expect(errorsFor(prompt)).resolves.toHaveLength(1);
    });
});
