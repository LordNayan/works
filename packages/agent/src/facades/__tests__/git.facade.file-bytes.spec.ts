import { GitFacadeService } from '../git.facade';

/**
 * APW-18 — `GitFacadeService.getFileBytes`: a pass-through to the provider, and `undefined` for a provider without
 * the method, so the App spec readers read the text with `getFileContent` as before.
 */

const OPTIONS = { providerId: 'github', token: 'member-token' } as const;

function makeFacade(plugin: Record<string, unknown>) {
    const facade = new GitFacadeService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
    );
    (
        facade as unknown as {
            resolvePluginAndToken: () => Promise<{ plugin: unknown; token: string }>;
        }
    ).resolvePluginAndToken = jest
        .fn()
        .mockResolvedValue({ plugin: { id: 'github', ...plugin }, token: 'tok' });
    return facade;
}

describe('GitFacadeService — getFileBytes (APW-18)', () => {
    it("passes the provider's answer through unchanged, with the resolved token, the ref and maxBytes", async () => {
        const answer = { size: 3, bytes: Uint8Array.from([0x61, 0xe9, 0x0a]) };
        const getFileBytes = jest.fn().mockResolvedValue(answer);
        const facade = makeFacade({ getFileBytes });

        await expect(
            facade.getFileBytes('member', 'widgets', '.works/works.yml', OPTIONS, 'sha-1', 262_144),
        ).resolves.toBe(answer);
        expect(getFileBytes).toHaveBeenCalledWith(
            'member',
            'widgets',
            '.works/works.yml',
            'sha-1',
            'tok',
            262_144,
        );
    });

    it('passes a size-only answer (a file larger than maxBytes) through unchanged', async () => {
        const answer = { size: 90_000_000, bytes: null };
        const facade = makeFacade({ getFileBytes: jest.fn().mockResolvedValue(answer) });
        await expect(
            facade.getFileBytes('member', 'widgets', '.works/works.yml', OPTIONS, 'sha-1', 262_144),
        ).resolves.toEqual(answer);
    });

    it('passes a provider null (no such file) through unchanged', async () => {
        const facade = makeFacade({ getFileBytes: jest.fn().mockResolvedValue(null) });
        await expect(
            facade.getFileBytes('member', 'widgets', '.works/works.yml', OPTIONS),
        ).resolves.toBeNull();
    });

    it('answers undefined — never throws — for a provider without the method', async () => {
        await expect(
            makeFacade({}).getFileBytes('member', 'widgets', '.works/works.yml', OPTIONS),
        ).resolves.toBe(undefined);
        await expect(
            makeFacade({ getFileBytes: undefined }).getFileBytes(
                'member',
                'widgets',
                '.works/works.yml',
                OPTIONS,
            ),
        ).resolves.toBe(undefined);
    });

    it('lets a broken read throw, so a reader can tell it from no file', async () => {
        const facade = makeFacade({
            getFileBytes: jest.fn().mockRejectedValue(new Error('Server Error')),
        });
        await expect(
            facade.getFileBytes('member', 'widgets', '.works/works.yml', OPTIONS),
        ).rejects.toThrow('Server Error');
    });
});
