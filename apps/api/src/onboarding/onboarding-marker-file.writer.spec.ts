import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OnboardingMarkerFileWriter } from './onboarding-marker-file.writer';

jest.mock('@ever-works/agent/database', () => ({}));
jest.mock('@ever-works/agent/entities', () => ({
    OnboardingRequest: class OnboardingRequest {},
    WebhookSubscription: class WebhookSubscription {},
}));

const MARKER_PATH = '.works/state.json';

describe('OnboardingMarkerFileWriter', () => {
    let root: string;
    let checkout: string;
    let outside: string;

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'onboarding-marker-'));
        checkout = join(root, 'checkout');
        outside = join(root, 'outside');
        mkdirSync(checkout);
        mkdirSync(outside);
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    const create = (changes: Array<{ path: string; status: string }>) => {
        const gitFacade = {
            cloneOrPull: jest.fn().mockResolvedValue(checkout),
            removeLocalDir: jest.fn().mockResolvedValue(undefined),
            add: jest.fn().mockResolvedValue(undefined),
            getStatus: jest.fn().mockResolvedValue(changes),
            commit: jest.fn().mockResolvedValue('c0ffee'),
            push: jest.fn().mockResolvedValue(undefined),
        };
        const writer = new OnboardingMarkerFileWriter(gitFacade as any);
        return { writer, gitFacade };
    };

    const write = (writer: OnboardingMarkerFileWriter, path = MARKER_PATH) =>
        writer.writeFile({
            repoUrl: 'https://github.com/octocat/awesome-mcp',
            token: 'registrant-token',
            path,
            contents: '{"status":"deployed"}\n',
            commitMessage: 'chore(state): deployed',
        });

    it('commits the marker to the registered repository and pushes it with the given credential', async () => {
        const { writer, gitFacade } = create([{ path: MARKER_PATH, status: 'added' }]);

        await write(writer);

        expect(gitFacade.cloneOrPull).toHaveBeenCalledWith(
            expect.objectContaining({
                owner: 'octocat',
                repo: 'awesome-mcp',
                expectExisting: true,
                checkoutKey: expect.stringMatching(/^onboarding:state-marker:/),
            }),
            { providerId: 'github', token: 'registrant-token' },
        );
        expect(readFileSync(join(checkout, MARKER_PATH), 'utf8')).toBe('{"status":"deployed"}\n');
        expect(gitFacade.add).toHaveBeenCalledWith('github', checkout, MARKER_PATH);
        expect(gitFacade.commit).toHaveBeenCalledWith('github', checkout, 'chore(state): deployed');
        expect(gitFacade.push).toHaveBeenCalledWith(
            { dir: checkout, owner: 'octocat', repo: 'awesome-mcp' },
            { providerId: 'github', token: 'registrant-token' },
        );
        expect(gitFacade.removeLocalDir).toHaveBeenCalledTimes(1);
    });

    it('makes no commit when the marker already holds the same bytes', async () => {
        const { writer, gitFacade } = create([]);

        await write(writer);

        expect(gitFacade.commit).not.toHaveBeenCalled();
        expect(gitFacade.push).not.toHaveBeenCalled();
    });

    it('refuses to write through a link committed in the repository', async () => {
        symlinkSync(outside, join(checkout, '.works'), 'junction');
        const { writer, gitFacade } = create([{ path: MARKER_PATH, status: 'added' }]);

        await expect(write(writer)).rejects.toThrow(/symbolic link/);

        expect(existsSync(join(outside, 'state.json'))).toBe(false);
        expect(gitFacade.commit).not.toHaveBeenCalled();
        expect(gitFacade.removeLocalDir).toHaveBeenCalledTimes(1);
    });

    it('refuses a path that climbs out of the checkout', async () => {
        const { writer, gitFacade } = create([]);

        await expect(write(writer, '.works/../../outside/state.json')).rejects.toThrow(
            /not a plain path/,
        );

        expect(gitFacade.cloneOrPull).not.toHaveBeenCalled();
        expect(existsSync(join(outside, 'state.json'))).toBe(false);
    });

    it('refuses a repository that is not on GitHub', async () => {
        const { writer, gitFacade } = create([]);

        await expect(
            writer.writeFile({
                repoUrl: 'https://gitlab.com/octocat/awesome-mcp',
                token: 'registrant-token',
                path: MARKER_PATH,
                contents: '{}\n',
                commitMessage: 'chore(state): deployed',
            }),
        ).rejects.toThrow(/not a GitHub repository/);

        expect(gitFacade.cloneOrPull).not.toHaveBeenCalled();
    });
});
