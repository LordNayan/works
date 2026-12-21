import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api-call', () => ({
    callApi: vi.fn(async () => ({ success: true, data: { ok: true } })),
}));

import { callApi } from './api-call';
import { createUserConfirmationCheck } from './confirmation';
import { buildGeneratedTools } from './factory';
import { ALL_OPERATIONS } from './registry.all';

type Exec = (args: Record<string, unknown>, opts: unknown) => Promise<Record<string, unknown>>;
const run = (tool: unknown, args: Record<string, unknown>) =>
    ((tool as { execute: Exec }).execute as Exec)(args, {});

const WORK_ID = '00000000-0000-4000-8000-000000000001';

const GENERATING_TOOLS: Array<[string, Record<string, unknown>, string]> = [
    ['generate_comparison', { id: WORK_ID }, '/api/works/{id}/comparisons/generate'],
    [
        'generate_manual_comparison',
        { id: WORK_ID, body: { itemASlug: 'alpha', itemBSlug: 'beta' } },
        '/api/works/{id}/comparisons/generate-manual',
    ],
];

const unconfirmedTools = () =>
    buildGeneratedTools(ALL_OPERATIONS, {
        userConfirmed: createUserConfirmationCheck({ latestUserText: 'compare them', pending: [] }),
    });

function toolsConfirming(toolName: string, cardArgs: Record<string, unknown>) {
    return buildGeneratedTools(ALL_OPERATIONS, {
        userConfirmed: createUserConfirmationCheck({
            latestUserText: `Yes, I confirm — proceed with ${toolName} (confirmed: true).`,
            pending: [{ toolName, args: cardArgs }],
        }),
    });
}

beforeEach(() => vi.mocked(callApi).mockClear());

describe('comparison generation from the chat', () => {
    it.each(GENERATING_TOOLS)(
        '%s shows a confirmation card before it starts',
        async (toolName, args) => {
            const out = await run(unconfirmedTools()[toolName], args);

            expect(out.__confirmationRequired).toBe(true);
            expect(out.toolName).toBe(toolName);
            expect(callApi).not.toHaveBeenCalled();
        },
    );

    it.each(GENERATING_TOOLS)(
        '%s runs once the user confirms the card',
        async (toolName, args, path) => {
            const out = await run(toolsConfirming(toolName, args)[toolName], {
                ...args,
                confirmed: true,
            });

            expect(out.__confirmationRequired).toBeUndefined();
            expect(callApi).toHaveBeenCalledTimes(1);
            expect(callApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'POST',
                    path,
                    pathParams: { id: WORK_ID },
                    body: args.body,
                }),
            );
        },
    );

    it('a read-only comparison tool still runs without a card', async () => {
        const out = await run(unconfirmedTools().list_comparisons, { id: WORK_ID });

        expect(out.__confirmationRequired).toBeUndefined();
        expect(callApi).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'GET',
                path: '/api/works/{id}/comparisons',
                pathParams: { id: WORK_ID },
            }),
        );
    });
});
