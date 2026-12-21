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
const DOC_ID = '00000000-0000-4000-8000-000000000002';

const TWO_TAGS: Array<[string, Record<string, unknown>]> = [
    [
        'create_kb_document',
        {
            id: WORK_ID,
            body: {
                path: 'brand/voice',
                title: 'Voice',
                class: 'brand',
                body: '# Voice',
                tags: ['brand', 'tone'],
            },
        },
    ],
    ['update_kb_document', { id: WORK_ID, docId: DOC_ID, body: { tags: ['brand', 'tone'] } }],
];

const unconfirmedTools = () =>
    buildGeneratedTools(ALL_OPERATIONS, {
        userConfirmed: createUserConfirmationCheck({ latestUserText: 'tag it', pending: [] }),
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

describe('knowledge base document tags from the chat', () => {
    it.each(TWO_TAGS)('%s with two tags reaches the confirmation card', async (toolName, args) => {
        const out = await run(unconfirmedTools()[toolName], args);

        expect(out.bulkRejected).toBeUndefined();
        expect(out.__confirmationRequired).toBe(true);
        expect(callApi).not.toHaveBeenCalled();
    });

    it.each(TWO_TAGS)('%s sends both tags once the user confirms', async (toolName, args) => {
        const out = await run(toolsConfirming(toolName, args)[toolName], {
            ...args,
            confirmed: true,
        });

        expect(out.bulkRejected).toBeUndefined();
        expect(callApi).toHaveBeenCalledTimes(1);
        expect(callApi).toHaveBeenCalledWith(
            expect.objectContaining({
                body: expect.objectContaining({ tags: ['brand', 'tone'] }),
            }),
        );
    });

    it('still refuses a body that carries several documents', async () => {
        const out = await run(unconfirmedTools().create_kb_document, {
            id: WORK_ID,
            body: {
                documents: [
                    { path: 'a', title: 'A', class: 'brand', body: 'a' },
                    { path: 'b', title: 'B', class: 'brand', body: 'b' },
                ],
            },
            confirmed: true,
        });

        expect(out.bulkRejected).toBe(true);
        expect(callApi).not.toHaveBeenCalled();
    });

    it('still refuses documents smuggled in as tags', async () => {
        const out = await run(unconfirmedTools().create_kb_document, {
            id: WORK_ID,
            body: {
                path: 'a',
                title: 'A',
                class: 'brand',
                body: 'a',
                tags: [
                    { path: 'b', body: 'b' },
                    { path: 'c', body: 'c' },
                ],
            },
        });

        expect(out.bulkRejected).toBe(true);
        expect(callApi).not.toHaveBeenCalled();
    });
});
