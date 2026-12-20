import { GitFacadeService } from '../git.facade';

/**
 * A repository's description leaves for the provider as one line of plain text,
 * whichever caller asked: the facade is the one place they all go through.
 */

const OPTIONS = { providerId: 'github', userId: 'user-1', workId: 'work-1' } as const;
const MARKDOWN = '# AI tools\n\nThe **best** ones, from [our list](https://example.com).';
const PLAIN = 'AI tools. The best ones, from our list.';

function makeFacade() {
    const repository = { owner: 'acme', name: 'ai-tools', fullName: 'acme/ai-tools' };
    const plugin = {
        id: 'github',
        createRepository: jest.fn().mockResolvedValue(repository),
        createRepositoryFromTemplate: jest.fn().mockResolvedValue(repository),
        updateRepository: jest.fn().mockResolvedValue(repository),
    };
    const facade = new GitFacadeService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
    );
    (facade as unknown as { resolvePluginAndToken: jest.Mock }).resolvePluginAndToken = jest
        .fn()
        .mockResolvedValue({ plugin, token: 'tok' });
    return { facade, plugin };
}

describe('GitFacadeService: the description of a repository', () => {
    it('is plain text when a repository is created', async () => {
        const { facade, plugin } = makeFacade();
        const createOptions = { name: 'ai-tools', description: MARKDOWN, isPrivate: true };

        await facade.createRepository(createOptions, OPTIONS);

        expect(plugin.createRepository).toHaveBeenCalledWith(
            { name: 'ai-tools', description: PLAIN, isPrivate: true },
            'tok',
        );
        expect(createOptions.description).toBe(MARKDOWN);
    });

    it('is plain text when a repository is created from a template', async () => {
        const { facade, plugin } = makeFacade();

        await facade.createRepositoryFromTemplate(
            'ever-works',
            'template',
            { name: 'ai-tools', description: MARKDOWN },
            OPTIONS,
        );

        expect(plugin.createRepositoryFromTemplate).toHaveBeenCalledWith(
            'ever-works',
            'template',
            { name: 'ai-tools', description: PLAIN },
            'tok',
        );
    });

    it('is plain text when a repository is updated', async () => {
        const { facade, plugin } = makeFacade();

        await facade.updateRepository('acme', 'ai-tools', { description: MARKDOWN }, OPTIONS);

        expect(plugin.updateRepository).toHaveBeenCalledWith(
            'acme',
            'ai-tools',
            { description: PLAIN },
            'tok',
        );
    });

    it('is not added when the caller gave none', async () => {
        const { facade, plugin } = makeFacade();

        await facade.updateRepository('acme', 'ai-tools', { isPrivate: true }, OPTIONS);
        await facade.createRepository({ name: 'ai-tools' }, OPTIONS);

        expect(plugin.updateRepository.mock.calls[0][2]).toEqual({ isPrivate: true });
        expect(plugin.updateRepository.mock.calls[0][2]).not.toHaveProperty('description');
        expect(plugin.createRepository.mock.calls[0][0]).not.toHaveProperty('description');
    });
});
