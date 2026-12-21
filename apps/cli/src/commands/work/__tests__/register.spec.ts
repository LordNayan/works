import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('ora', () => ({
    default: () => {
        const spinner = { start: () => spinner, succeed: vi.fn(), fail: vi.fn() };
        return spinner;
    },
}));

import { registerCommand } from '../register';

class ProcessExit extends Error {
    constructor(readonly code: number | string | null | undefined) {
        super(`process.exit(${code})`);
    }
}

describe('work register: a request that never reaches the API', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(process, 'exit').mockImplementation((code) => {
            throw new ProcessExit(code);
        });
        vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('exits 1, like a refused request', async () => {
        const parsing = registerCommand.parseAsync(
            [
                '--repo',
                'https://github.com/example-org/example-repo',
                '--github-token',
                'ghp_exampletoken1234567890',
                '--api-url',
                'https://api.example.com',
            ],
            { from: 'user' },
        );

        await expect(parsing).rejects.toEqual(new ProcessExit(1));
    });
});
