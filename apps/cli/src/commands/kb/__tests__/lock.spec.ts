import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const http = {
    get: vi.fn(),
    post: vi.fn(),
};

vi.mock('../../../services/http-client', () => ({
    getHttpClient: () => http,
}));

vi.mock('../../auth', () => ({
    requireAuth: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('ora', () => ({
    default: () => {
        const spinner = {
            start: () => spinner,
            succeed: () => spinner,
            fail: () => spinner,
        };
        return spinner;
    },
}));

import { lockCommand } from '../lock';

const WORK_ID = '11111111-1111-4111-8111-111111111111';
const DOCUMENT_ID = '22222222-2222-4222-8222-222222222222';

describe('kb lock --mode', () => {
    let exit: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        http.get.mockReset();
        http.post.mockReset();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
            throw new Error(`process.exit(${code})`);
        }) as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each(['full', 'additions-only'])('sends %s, a mode the API accepts', async (mode) => {
        http.post.mockResolvedValue({ data: { id: DOCUMENT_ID, locked: true, lockMode: mode } });

        await lockCommand.parseAsync([WORK_ID, DOCUMENT_ID, '--mode', mode], { from: 'user' });

        expect(http.post).toHaveBeenCalledWith(
            `/works/${WORK_ID}/kb/documents/${DOCUMENT_ID}/lock`,
            { mode },
        );
        expect(exit).not.toHaveBeenCalled();
    });

    it('refuses content before sending, since the API has no such mode', async () => {
        await expect(
            lockCommand.parseAsync([WORK_ID, DOCUMENT_ID, '--mode', 'content'], { from: 'user' }),
        ).rejects.toThrow('process.exit(1)');

        expect(http.post).not.toHaveBeenCalled();
    });
});
