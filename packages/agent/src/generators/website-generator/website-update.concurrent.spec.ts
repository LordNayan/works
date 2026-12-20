import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { GitOperations } from '@ever-works/plugin/git';
import { GitFacadeService } from '../../facades/git.facade';
import { WebsiteUpdateService } from './website-update.service';

/**
 * Two website updates at the same time, for two Works on one template (2026-12-19, production).
 *
 * Every update used to work in one folder per template: it deleted the folder, cloned the template
 * into it, pointed its `origin` at the Work's website repository and force-pushed. A second update
 * deleted the folder under the first one ("Branch main doesn't exist"), or changed `origin` before
 * the first one's push, which then went to the other Work's repository and still answered success.
 *
 * The real `GitFacadeService` and `GitOperations` run against bare repositories served by
 * `git http-backend`; only the provider's REST answers are stubbed. The branch sync is a stub on
 * purpose: it force-pushes the template once more, which would hide a push that went wrong. These
 * specs need the `git` binary and are skipped without it, like the plugin's own git specs.
 */

const hasGit = spawnSync('git', ['--version']).status === 0;

// Each update is several git requests, and each request starts a `git` process.
jest.setTimeout(120_000);

const TEMPLATE = { owner: 'ever-works', repo: 'directory-web-template' };
const MEMES = { owner: 'acme', repo: 'memes-website' };
const CHAIRS = { owner: 'globex', repo: 'chairs-website' };

const OLD_FILES = {
    'README.md': 'old\n',
    'middleware.ts': 'deleted by the template, in its root\n',
    'app/page.tsx': 'old page\n',
    'app/cached/page.tsx': 'deleted by the template, in a folder it still has\n',
};
const NEW_FILES = {
    'README.md': 'new\n',
    'proxy.ts': 'new in the template\n',
    'app/page.tsx': 'new page\n',
};

type Coordinates = { owner: string; repo: string };

let root: string;
let server: Server;
let baseUrl: string;

const bareDir = ({ owner, repo }: Coordinates) => path.join(root, 'remotes', owner, `${repo}.git`);

function runGit(args: string[], cwd: string, input?: string): string {
    const result = spawnSync('git', args, { cwd, input, encoding: 'utf8' });
    if (result.status !== 0) {
        throw new Error(`git ${args.join(' ')} exited ${result.status}: ${result.stderr}`);
    }
    return result.stdout.trim();
}

/** One commit on `branch` whose tree is exactly `files`, on top of `from` when given. */
function commitFiles(
    repository: Coordinates,
    branch: string,
    files: Record<string, string>,
    from?: string,
): string {
    const message = `${branch} of ${repository.repo}\n`;
    const stream = [
        `commit refs/heads/${branch}\ncommitter Spec <spec@example.invalid> 1700000000 +0000\n`,
        `data ${Buffer.byteLength(message)}\n${message}`,
        from ? `from ${from}\n` : '',
        'deleteall\n',
        ...Object.entries(files).map(
            ([file, content]) =>
                `M 644 inline ${file}\ndata ${Buffer.byteLength(content)}\n${content}\n`,
        ),
    ].join('');
    runGit(['fast-import', '--quiet', '--force'], bareDir(repository), stream);
    return tip(repository, branch);
}

const tip = (repository: Coordinates, branch: string) =>
    runGit(['rev-parse', `refs/heads/${branch}`], bareDir(repository));

const branches = (repository: Coordinates) =>
    runGit(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], bareDir(repository)).split(
        '\n',
    );

const tree = (repository: Coordinates, branch: string) =>
    runGit(['rev-parse', `refs/heads/${branch}^{tree}`], bareDir(repository));

function serveGitHttpBackend(gitRoot: string): Promise<Server> {
    const instance = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const child = spawn('git', ['http-backend'], {
            env: {
                ...process.env,
                GIT_PROJECT_ROOT: gitRoot,
                GIT_HTTP_EXPORT_ALL: '1',
                PATH_INFO: url.pathname,
                REQUEST_METHOD: req.method ?? 'GET',
                QUERY_STRING: url.search.replace(/^\?/, ''),
                CONTENT_TYPE: req.headers['content-type'] ?? '',
                CONTENT_LENGTH: req.headers['content-length'] ?? '',
                REMOTE_USER: 'spec',
                REMOTE_ADDR: '127.0.0.1',
                SERVER_PROTOCOL: 'HTTP/1.1',
                SERVER_NAME: '127.0.0.1',
            },
        });
        const chunks: Buffer[] = [];
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.on('close', () => {
            // A CGI answer: headers, an empty line, the body. The status is a header.
            const answer = Buffer.concat(chunks);
            const end = answer.indexOf('\r\n\r\n');
            let status = 200;
            for (const line of answer.subarray(0, end).toString('utf8').split('\r\n')) {
                const [name, value] = line.split(/:\s*/, 2);
                if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10);
                else res.setHeader(name, value);
            }
            // A new connection per request: Node's server announces `Keep-Alive: timeout=5`, and the
            // client then gives a request on a reused connection 4 seconds. On a busy machine git
            // takes longer, and an update that timed out falls back to the template method.
            res.setHeader('connection', 'close');
            res.writeHead(status);
            res.end(answer.subarray(end + 4));
        });
        req.pipe(child.stdin);
    });
    return new Promise((resolve) => instance.listen(0, '127.0.0.1', () => resolve(instance)));
}

/** A gate that opens once `parties` callers have arrived; later callers pass. */
function meetingPoint(parties: number): () => Promise<void> {
    let arrived = 0;
    let open: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return () => {
        arrived += 1;
        if (arrived >= parties) open();
        return opened;
    };
}

function makeWork(id: string, website: Coordinates) {
    return {
        id,
        user: { id: `user-of-${id}` },
        gitProvider: 'github',
        getRepoOwner: () => website.owner,
        getWebsiteRepo: () => website.repo,
        resolveCommitter: () => ({ name: id, email: `${id}@example.invalid` }),
    } as any;
}

(hasGit ? describe : describe.skip)('WebsiteUpdateService, two updates at the same time', () => {
    const memes = makeWork('work-memes', MEMES);
    const chairs = makeWork('work-chairs', CHAIRS);
    const user = { id: 'caller' } as any;

    let facade: GitFacadeService;
    let provider: GitOperations;
    let service: WebsiteUpdateService;

    beforeEach(async () => {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'ew-website-update-'));
        for (const repository of [TEMPLATE, MEMES, CHAIRS]) {
            await fs.mkdir(bareDir(repository), { recursive: true });
            runGit(['init', '--quiet', '--bare', '--initial-branch=main'], bareDir(repository));
            runGit(['config', 'http.receivepack', 'true'], bareDir(repository));
            commitFiles(repository, 'main', OLD_FILES);
        }
        commitFiles(TEMPLATE, 'main', NEW_FILES, 'refs/heads/main^0');

        server = await serveGitHttpBackend(path.join(root, 'remotes'));
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

        provider = new GitOperations(
            () => ({ username: 'x-access-token', password: 'token' }),
            (owner, repo) => `${baseUrl}/${owner}/${repo}.git`,
            { baseDir: path.join(root, 'work') },
        );
        facade = new GitFacadeService(
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
        );
        Object.assign(facade, {
            resolvePluginAndToken: async () => ({ plugin: provider, token: 'token' }),
            getPlugin: async () => provider,
            repositoryExists: async () => true,
            listBranches: async () => [],
            getLatestCommit: async (owner: string, repo: string, branch: string) => ({
                sha: tip({ owner, repo }, branch),
            }),
        });

        service = new WebsiteUpdateService(
            facade,
            { syncFromTemplate: async () => null } as any,
            {
                resolveForWork: async () => ({ id: 'classic', ...TEMPLATE, branch: 'main' }),
            } as any,
        );
        jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
        jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        await new Promise((resolve) => server.close(resolve));
        await fs.rm(root, { recursive: true, force: true });
    });

    /** Both updates stand right before their push, each with its `origin` set, before either goes. */
    function holdPushesUntilBothAreReady() {
        const bothReady = meetingPoint(2);
        const push = provider.push.bind(provider);
        jest.spyOn(provider, 'push').mockImplementation(async (options) => {
            await bothReady();
            return push(options);
        });
    }

    async function checkoutsLeft(): Promise<string[]> {
        const entries = await fs
            .readdir(path.join(root, 'work'), { recursive: true, withFileTypes: true })
            .catch(() => []);
        return entries.filter((entry) => entry.name === '.git').map((entry) => entry.parentPath);
    }

    it('pushes the template to each Work’s own repository', async () => {
        const template = tip(TEMPLATE, 'main');
        holdPushesUntilBothAreReady();

        const results = await Promise.all([
            service.updateRepository(memes, user),
            service.updateRepository(chairs, user),
        ]);

        expect(results.map((result) => result.method)).toEqual(['duplicate', 'duplicate']);
        expect(tip(MEMES, 'main')).toBe(template);
        expect(tip(CHAIRS, 'main')).toBe(template);
        expect(tip(TEMPLATE, 'main')).toBe(template);
        expect(await checkoutsLeft()).toEqual([]);
    });

    it('pushes to each Work only the template branch it asked for', async () => {
        const beta = commitFiles(TEMPLATE, 'beta', { ...NEW_FILES, 'beta.ts': 'beta\n' });
        holdPushesUntilBothAreReady();

        await Promise.all([
            service.updateRepository(memes, user),
            service.updateRepository(chairs, user, { branch: 'beta' }),
        ]);

        expect(branches(MEMES)).toEqual(['main']);
        expect(tip(MEMES, 'main')).toBe(tip(TEMPLATE, 'main'));
        expect(branches(CHAIRS)).toEqual(['beta', 'main']);
        expect(tip(CHAIRS, 'beta')).toBe(beta);
        expect(tip(CHAIRS, 'main')).not.toBe(tip(TEMPLATE, 'main'));
    });

    it('gives each Work exactly the template’s files with the template method too', async () => {
        const before = { memes: tip(MEMES, 'main'), chairs: tip(CHAIRS, 'main') };
        jest.spyOn(provider, 'switchBranch').mockRejectedValue(new Error('no duplicate today'));
        holdPushesUntilBothAreReady();

        const results = await Promise.all([
            service.updateRepository(memes, user),
            service.updateRepository(chairs, user),
        ]);

        expect(results.map((result) => result.method)).toEqual([
            'create-using-template',
            'create-using-template',
        ]);
        // The same tree: files the template deleted are gone, from its root and from its folders.
        expect(tree(MEMES, 'main')).toBe(tree(TEMPLATE, 'main'));
        expect(tree(CHAIRS, 'main')).toBe(tree(TEMPLATE, 'main'));
        // One commit of this Work's own, on top of what its website already had.
        for (const [website, parent, author] of [
            [MEMES, before.memes, 'work-memes'],
            [CHAIRS, before.chairs, 'work-chairs'],
        ] as const) {
            expect(runGit(['log', '-1', '--format=%P %an', 'main'], bareDir(website))).toBe(
                `${parent} ${author}`,
            );
        }
        expect(await checkoutsLeft()).toEqual([]);
    });
});
