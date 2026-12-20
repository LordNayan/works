import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getAuthFromCookie, checkPromptTopicCall, redirect } = vi.hoisted(() => ({
    getAuthFromCookie: vi.fn(),
    checkPromptTopicCall: vi.fn(),
    redirect: vi.fn((path: string) => {
        throw new Error(`redirect ${path}`);
    }),
}));

vi.mock('@/lib/auth', () => ({ getAuthFromCookie }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('next-intl/server', () => ({ getTranslations: vi.fn() }));
vi.mock('./oauth', () => ({ checkGitProviderConnection: vi.fn() }));
vi.mock('@/lib/api', () => ({
    itemsGeneratorAPI: { checkPromptTopic: checkPromptTopicCall },
    workAPI: {},
    gitProvidersAPI: {},
}));

import { checkPromptTopic } from './generator';

describe('checkPromptTopic', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        getAuthFromCookie.mockResolvedValue({ id: 'user-1' });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([true, false])('passes on the answer of the API: %s', async (offTopic) => {
        checkPromptTopicCall.mockResolvedValue({ offTopic });

        await expect(checkPromptTopic('work-1', 'List restaurants')).resolves.toEqual({ offTopic });
        expect(checkPromptTopicCall).toHaveBeenCalledWith('work-1', 'List restaurants');
    });

    it.each([
        ['the API fails', () => checkPromptTopicCall.mockRejectedValue(new Error('500'))],
        ['an older API answers nothing useful', () => checkPromptTopicCall.mockResolvedValue({})],
    ])('lets the update start when %s', async (_case, arrange) => {
        arrange();
        await expect(checkPromptTopic('work-1', 'List restaurants')).resolves.toEqual({
            offTopic: false,
        });
    });

    it('asks nothing for a person who is signed out', async () => {
        getAuthFromCookie.mockResolvedValue(null);

        await expect(checkPromptTopic('work-1', 'List restaurants')).rejects.toThrow('redirect');
        expect(checkPromptTopicCall).not.toHaveBeenCalled();
    });
});
