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
    it("passes the provider's bytes through unchanged, with the resolved token and the ref", async () => {
        const bytes = Uint8Array.from([0x61, 0xe9, 0x0a]);
        const getFileBytes = jest.fn().mockResolvedValue(bytes);
        const facade = makeFacade({ getFileBytes });

        await expect(
            facade.getFileBytes('member', 'widgets', '.works/works.yml', OPTIONS, 'sha-1'),
        ).resolves.toBe(bytes);
        expect(getFileBytes).toHaveBeenCalledWith(
            'member',
            'widgets',
            '.works/works.yml',
            'sha-1',
            'tok',
        );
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
