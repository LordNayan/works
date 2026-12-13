import { GitFacadeService } from '../git.facade';

/**
 * APW-03 — `GitFacadeService.getCommitShaForRef`: a pass-through to the provider, and
 * `null` for a provider without the method, so the App Blueprint release read falls back
 * to the default branch's head instead of failing (`catalog.md` §1.3).
 */

const OPTIONS = { providerId: 'github', token: 'catalog-token' } as const;
const SHA = '128208915eceedb0fe66b95750a2e339cb0b759c';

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

describe('GitFacadeService — getCommitShaForRef (APW-03)', () => {
    it('passes the provider answer through with the resolved token', async () => {
        const getCommitShaForRef = jest.fn().mockResolvedValue(SHA);
        const facade = makeFacade({ getCommitShaForRef });

        await expect(
            facade.getCommitShaForRef('ever-works', 'cal-template', 'v0.1.0', OPTIONS),
        ).resolves.toBe(SHA);
        expect(getCommitShaForRef).toHaveBeenCalledWith(
            'ever-works',
            'cal-template',
            'v0.1.0',
            'tok',
        );
    });

    it('passes a provider null (unknown ref) through unchanged', async () => {
        const facade = makeFacade({ getCommitShaForRef: jest.fn().mockResolvedValue(null) });
        await expect(
            facade.getCommitShaForRef('ever-works', 'cal-template', 'v9.9.9', OPTIONS),
        ).resolves.toBeNull();
    });

    it('answers null — never throws — for a provider without the method', async () => {
        await expect(
            makeFacade({}).getCommitShaForRef('ever-works', 'cal-template', 'v0.1.0', OPTIONS),
        ).resolves.toBeNull();
        await expect(
            makeFacade({ getCommitShaForRef: undefined }).getCommitShaForRef(
                'ever-works',
                'cal-template',
                'v0.1.0',
                OPTIONS,
            ),
        ).resolves.toBeNull();
    });
});
