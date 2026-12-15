import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAskWorkSiTool, createWorkSiDraftTool } from './work-si.tools';

const mutate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/server-api', () => ({ serverMutation: mutate }));

describe('Work SI chat delegation', () => {
    beforeEach(() => {
        vi.unstubAllEnvs();
        vi.resetAllMocks();
    });
    it('requires a user-backed approval and sends no other context to either route', async () => {
        const check = vi.fn().mockReturnValue(false);
        const tool = createAskWorkSiTool(check);
        const input = { workId: 'demo', question: 'Is it available?', confirmed: true };
        const options = { toolCallId: 'test', messages: [] };
        expect(await tool.execute!(input, options)).toMatchObject({ __confirmationRequired: true });
        expect(mutate).not.toHaveBeenCalled();
        check.mockReturnValue(true);
        mutate.mockResolvedValue({
            answer: 'yes',
            claims: [],
            cursor: 'hidden',
            work_si_release: 'release',
        });
        for (const [enabled, path] of [
            ['true', 'global-ask'],
            ['false', 'ask'],
        ]) {
            vi.stubEnv('WORK_SI_GLOBAL_ENABLED', enabled);
            expect(await tool.execute!(input, options)).toEqual({
                answer: 'yes',
                claims: [],
                release: 'release',
            });
            expect(mutate).toHaveBeenLastCalledWith({
                endpoint: '/works/demo/si/' + path,
                method: 'POST',
                data: { question: input.question },
                wrapInData: false,
            });
        }
        vi.unstubAllEnvs();
    });
    it('cannot publish on draft generation', async () => {
        const check = vi.fn().mockReturnValue(true);
        const tool = createWorkSiDraftTool(check);
        const data = {
            url: 'https://example.test',
            excerpt: 'Clock is a simple time tracker for teams.',
        };
        mutate.mockResolvedValue({ item: { name: 'Clock' }, receipt: 'r' });
        const output = await tool.execute!(
            { workId: 'demo', confirmed: true, ...data },
            { toolCallId: 'demo', messages: [] },
        );
        expect(output).toMatchObject({ reviewRequired: true });
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(mutate).toHaveBeenCalledWith({
            endpoint: '/works/demo/si/draft',
            method: 'POST',
            wrapInData: false,
            data: { ...data, pipeline: 'agent-pipeline' },
        });
    });
});
