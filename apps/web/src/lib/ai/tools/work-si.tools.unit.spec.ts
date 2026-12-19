import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createUserConfirmationCheck,
    createUserConfirmationCheckFromMessages,
} from './generated/confirmation';
import { createAskWorkSiTool, createWorkSiDraftTool } from './work-si.tools';

const mutate = vi.hoisted(() => vi.fn());
const lookup = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/server-api', () => ({ serverFetch: lookup, serverMutation: mutate }));

describe('Work SI chat delegation', () => {
    beforeEach(() => {
        vi.unstubAllEnvs();
        vi.resetAllMocks();
        lookup.mockResolvedValue({ releaseId: 'release', global: true });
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
        for (const [enabled, target] of [
            ['true', 'global'],
            ['false', 'work'],
        ]) {
            vi.stubEnv('WORK_SI_GLOBAL_ENABLED', enabled);
            expect(
                await tool.execute!({ ...input, alsoAskEverSi: enabled === 'true' }, options),
            ).toEqual({
                answer: 'yes',
                claims: [],
                release: 'release',
            });
            expect(mutate).toHaveBeenLastCalledWith({
                endpoint: '/works/demo/si/consultation',
                method: 'POST',
                data: { question: input.question, releaseId: 'release', target },
                wrapInData: false,
            });
        }
        vi.unstubAllEnvs();
    });
    it('never widens an approved Work-only question when the global switch changes', async () => {
        const input = { workId: 'demo', question: 'Which tools export CSV?' };
        const options = { toolCallId: 'request', messages: [] };
        vi.stubEnv('WORK_SI_GLOBAL_ENABLED', 'false');
        const ask = createAskWorkSiTool(() => false);
        const first = await ask.execute!(input, options);
        expect(first).toMatchObject({
            action: 'Send this question to Work SI',
            args: { ...input, alsoAskEverSi: false, releaseId: 'release' },
        });
        const confirmed = createUserConfirmationCheckFromMessages([
            {
                id: '1',
                role: 'assistant',
                parts: [
                    {
                        type: 'tool-askWorkSi',
                        toolCallId: options.toolCallId,
                        state: 'output-available',
                        input,
                        output: first,
                    },
                ],
            },
            {
                id: '2',
                role: 'user',
                parts: [
                    {
                        type: 'text',
                        text: 'Yes, I confirm — proceed with askWorkSi for demo (confirmed: true, card request).',
                    },
                ],
            },
        ]);
        vi.stubEnv('WORK_SI_GLOBAL_ENABLED', 'true');
        const tool = createAskWorkSiTool(confirmed);
        const request = { ...input, confirmed: true };
        expect(await tool.execute!({ ...request, alsoAskEverSi: true }, options)).toMatchObject({
            __confirmationRequired: true,
            action: 'Send this public question to Ever SI and Work SI',
        });
        expect(mutate).not.toHaveBeenCalled();
        mutate.mockResolvedValue({ answer: 'Clock', claims: [], work_si_release: 'release' });
        await tool.execute!(request, options);
        expect(mutate).toHaveBeenCalledWith(
            expect.objectContaining({
                endpoint: '/works/demo/si/consultation',
                data: { question: input.question, releaseId: 'release', target: 'work' },
            }),
        );
        expect(await tool.execute!(request, options)).toMatchObject({
            __confirmationRequired: true,
        });
        expect(mutate).toHaveBeenCalledTimes(1);
    });

    it('requires a new card for a legacy approval and refuses an unavailable global recipient', async () => {
        const input = {
            workId: 'demo',
            question: 'What is public?',
            confirmed: true,
            alsoAskEverSi: true,
        };
        const options = { toolCallId: 'request', messages: [] };
        const check = createUserConfirmationCheck({
            latestUserText: 'yes',
            pending: [
                {
                    toolName: 'askWorkSi',
                    args: { workId: input.workId, question: input.question },
                },
            ],
        });
        const tool = createAskWorkSiTool(check);
        vi.stubEnv('WORK_SI_GLOBAL_ENABLED', 'true');
        expect(await tool.execute!(input, options)).toMatchObject({
            __confirmationRequired: true,
            args: { alsoAskEverSi: true },
        });
        vi.stubEnv('WORK_SI_GLOBAL_ENABLED', 'false');
        expect(await createAskWorkSiTool(() => true).execute!(input, options)).toMatchObject({
            error: expect.any(String),
        });
        expect(mutate).not.toHaveBeenCalled();
    });

    it('sends an approved joint question once and binds the recipient, Work and text', async () => {
        vi.stubEnv('WORK_SI_GLOBAL_ENABLED', 'true');
        const args = { workId: 'demo', question: 'Which plans are listed?', alsoAskEverSi: true };
        const check = createUserConfirmationCheck({
            latestUserText: 'yes',
            pending: [{ toolName: 'askWorkSi', args: { ...args, releaseId: 'release' } }],
        });
        const tool = createAskWorkSiTool(check);
        const options = { toolCallId: 'request', messages: [] };
        const input = { ...args, confirmed: true };
        for (const change of [
            { workId: 'other' },
            { question: 'Other?' },
            { alsoAskEverSi: false },
        ]) {
            expect(await tool.execute!({ ...input, ...change }, options)).toMatchObject({
                __confirmationRequired: true,
            });
        }
        expect(mutate).not.toHaveBeenCalled();
        mutate.mockResolvedValue({ answer: 'Clock', claims: [], work_si_release: 'release' });
        await tool.execute!(input, options);
        expect(mutate).toHaveBeenCalledWith(
            expect.objectContaining({
                endpoint: '/works/demo/si/consultation',
                data: { question: args.question, releaseId: 'release', target: 'global' },
            }),
        );
        expect(await tool.execute!(input, options)).toMatchObject({ __confirmationRequired: true });
        expect(mutate).toHaveBeenCalledTimes(1);
    });
    it('does not forward a question or a draft after the approved release changes', async () => {
        const options = { toolCallId: 'request', messages: [] };
        const question = { workId: 'demo', question: 'Which tools support CSV?' };
        const draft = {
            workId: 'demo',
            url: 'https://demo.example',
            excerpt: 'Clock is a simple time tracker for teams.',
        };
        const pending = [
            {
                toolName: 'askWorkSi',
                args: { ...question, alsoAskEverSi: false, releaseId: 'old' },
            },
            { toolName: 'draftWorkSiItem', args: { ...draft, releaseId: 'old' } },
        ];
        lookup.mockResolvedValue({ releaseId: 'new', global: true });
        const ask = createAskWorkSiTool(
            createUserConfirmationCheck({ latestUserText: 'yes', pending: [pending[0]] }),
        );
        const propose = createWorkSiDraftTool(
            createUserConfirmationCheck({ latestUserText: 'yes', pending: [pending[1]] }),
        );
        expect(await ask.execute!({ ...question, confirmed: true }, options)).toMatchObject({
            __confirmationRequired: true,
            args: { releaseId: 'new' },
        });
        expect(await propose.execute!({ ...draft, confirmed: true }, options)).toMatchObject({
            __confirmationRequired: true,
            args: { releaseId: 'new' },
        });
        expect(lookup).toHaveBeenCalledTimes(2);
        for (const call of lookup.mock.calls)
            expect(call).toEqual(['/works/demo/si/consultation', { cache: 'no-store' }]);
        expect(mutate).not.toHaveBeenCalled();
    });

    it('withholds output after withdrawal, unavailable delegation or a changed response release', async () => {
        vi.stubEnv('WORK_SI_GLOBAL_ENABLED', 'true');
        const tool = createAskWorkSiTool(() => true);
        const input = {
            workId: 'demo',
            question: 'Is it listed?',
            alsoAskEverSi: true,
            confirmed: true,
        };
        const options = { toolCallId: 'request', messages: [] };
        lookup
            .mockResolvedValueOnce({ releaseId: 'release', global: false })
            .mockRejectedValueOnce(new Error('private'));
        for (let i = 0; i < 2; i++)
            expect(await tool.execute!(input, options)).toEqual({
                error: 'Work SI is unavailable for this directory.',
            });
        expect(mutate).not.toHaveBeenCalled();
        mutate.mockResolvedValue({ work_si_release: 'wrong', answer: 'must stay hidden' });
        expect(await tool.execute!(input, options)).toEqual({
            error: 'Work SI is unavailable for this directory.',
        });
    });

    it('cannot publish on draft generation', async () => {
        const check = vi.fn().mockReturnValue(true);
        const tool = createWorkSiDraftTool(check);
        const data = {
            url: 'https://example.test',
            excerpt: 'Clock is a simple time tracker for teams.',
        };
        mutate.mockResolvedValue({ item: { name: 'Clock' }, receipt: 'r', release: 'release' });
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
            data: { ...data, pipeline: 'agent-pipeline', releaseId: 'release' },
        });
    });
});
