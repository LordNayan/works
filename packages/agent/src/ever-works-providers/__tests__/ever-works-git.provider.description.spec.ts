import { EverWorksGitProvider } from '../ever-works-git.provider';

/** This provider creates its repositories without the git facade, so it cleans the description itself. */
describe('EverWorksGitProvider.createRepository: the description', () => {
    const ORIGINAL_ENV = { ...process.env };

    beforeEach(() => {
        process.env.STORAGE_EVER_WORKS_GIT_ENABLED = 'true';
        process.env.EVER_WORKS_CUSTOMERS_GITHUB_PAT = 'test-token';
        process.env.EVER_WORKS_CUSTOMERS_GITHUB_ORG = 'ever-works-cloud';
        delete process.env.DEMO;
    });

    afterEach(() => {
        process.env = { ...ORIGINAL_ENV };
    });

    async function sentDescription(description?: string): Promise<string> {
        const fetchImpl = jest.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    id: 1,
                    name: 'acme-tools',
                    owner: { login: 'ever-works-cloud' },
                }),
                { status: 201 },
            ),
        );
        await new EverWorksGitProvider().createRepository({
            work: { id: 'w-1', slug: 'tools', userId: 'u-1', userSlug: 'acme', description },
            fetchImpl,
        });
        return JSON.parse(fetchImpl.mock.calls[0][1].body).description;
    }

    it('is plain text', async () => {
        await expect(sentDescription('# AI tools\n\n- **Editors**\n- Agents')).resolves.toBe(
            'AI tools. Editors. Agents.',
        );
    });

    it('is empty when the Work has none', async () => {
        await expect(sentDescription(undefined)).resolves.toBe('');
    });
});
