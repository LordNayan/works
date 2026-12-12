import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import git from 'isomorphic-git';
import { GitOperations, http } from '../git-operations.js';

/**
 * `cloneOrPull({ depth })` — the shallow working copy the data sync clones its data repository into
 * (prod 2026-12-12: a full in-process clone of a 233 MB repository climbed to ~3 GB and the API pod was
 * OOMKilled every half hour).
 *
 * These specs run the real protocol against `git http-backend` and weigh what each checkout's object
 * store holds. They need the `git` binary (as the e2e fake GitHub does) and are skipped without it.
 */

const hasGit = spawnSync('git', ['--version']).status === 0;

const COMMITS = 40;
const SIDE_COMMITS = 30;
const FILE_BYTES = 20_000;
const SPEC_ENV = {
	GIT_AUTHOR_NAME: 'Spec',
	GIT_AUTHOR_EMAIL: 'spec@example.invalid',
	GIT_COMMITTER_NAME: 'Spec',
	GIT_COMMITTER_EMAIL: 'spec@example.invalid'
};

let root: string;
let server: Server;
let baseUrl: string;
let clock = 1_700_000_000;

function runGit(args: string[], options: { cwd?: string; input?: Buffer } = {}): string {
	const result = spawnSync('git', args, {
		cwd: options.cwd,
		input: options.input,
		encoding: 'buffer',
		env: { ...process.env, ...SPEC_ENV },
		maxBuffer: 64 * 1024 * 1024
	});
	if (result.status !== 0) {
		throw new Error(`git ${args.join(' ')} exited ${result.status}: ${result.stderr.toString('utf8')}`);
	}
	return result.stdout.toString('utf8').trim();
}

/**
 * A `git fast-import` stream of `count` commits on `ref`, each rewriting one incompressible file. The first
 * commit's parents are `parents` (none: a root commit).
 */
function commits(ref: string, count: number, parents: string[] = []): Buffer {
	const parts: Buffer[] = [];
	for (let i = 1; i <= count; i++) {
		const content = crypto.randomBytes(FILE_BYTES);
		const message = `${ref} commit ${i}\n`;
		clock += 60;
		const links =
			i === 1
				? parents.map((sha, index) => `${index === 0 ? 'from' : 'merge'} ${sha}\n`).join('')
				: `from :${i - 1}\n`;
		parts.push(
			Buffer.from(
				`commit ${ref}\nmark :${i}\ncommitter Spec <spec@example.invalid> ${clock} +0000\n` +
					`data ${Buffer.byteLength(message)}\n${message}${links}` +
					`M 644 inline file.bin\ndata ${content.length}\n`
			),
			content,
			Buffer.from('\n')
		);
	}
	return Buffer.concat(parts);
}

/** A bare repository served at `<base>/o/<name>.git`, its `main` holding {@link COMMITS} commits. */
function makeRemote(name: string): string {
	const bare = path.join(root, 'o', `${name}.git`);
	runGit(['init', '--quiet', '--bare', '--initial-branch=main', bare]);
	runGit(['fast-import', '--quiet'], { cwd: bare, input: commits('refs/heads/main', COMMITS) });
	return bare;
}

/**
 * Land a merge on `main` whose other side forked from `main`'s first commit and carries
 * {@link SIDE_COMMITS} commits of its own — history a shallow checkout of the old tip does not hold.
 */
function landMergeOfOldBranch(bare: string): string {
	const first = runGit(['rev-list', '--max-parents=0', 'main'], { cwd: bare });
	runGit(['fast-import', '--quiet'], { cwd: bare, input: commits('refs/heads/side', SIDE_COMMITS, [first]) });
	const main = runGit(['rev-parse', 'main'], { cwd: bare });
	const side = runGit(['rev-parse', 'side'], { cwd: bare });
	runGit(['fast-import', '--quiet', '--force'], { cwd: bare, input: commits('refs/heads/main', 1, [main, side]) });
	runGit(['update-ref', '-d', 'refs/heads/side'], { cwd: bare });
	return runGit(['rev-parse', 'main'], { cwd: bare });
}

function serveGitHttpBackend(gitRoot: string): Promise<Server> {
	const instance = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => {
			const body = Buffer.concat(chunks);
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
					HTTP_CONTENT_ENCODING: String(req.headers['content-encoding'] ?? ''),
					CONTENT_LENGTH: String(body.length),
					REMOTE_USER: 'spec',
					REMOTE_ADDR: '127.0.0.1',
					SERVER_PROTOCOL: 'HTTP/1.1',
					SERVER_NAME: '127.0.0.1'
				}
			});
			const out: Buffer[] = [];
			child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
			child.on('close', () => {
				const buffer = Buffer.concat(out);
				const crlf = buffer.indexOf('\r\n\r\n');
				const at = crlf !== -1 ? crlf : buffer.indexOf('\n\n');
				let status = 200;
				const headers: Record<string, string> = {};
				for (const line of buffer.subarray(0, at).toString('utf8').split(/\r?\n/)) {
					const colon = line.indexOf(':');
					if (colon === -1) continue;
					const key = line.slice(0, colon).trim().toLowerCase();
					const value = line.slice(colon + 1).trim();
					if (key === 'status') status = Number.parseInt(value, 10);
					else headers[key] = value;
				}
				res.writeHead(status, headers);
				res.end(buffer.subarray(at + (crlf !== -1 ? 4 : 2)));
			});
			child.stdin.end(body);
		});
	});
	return new Promise((resolve) => instance.listen(0, '127.0.0.1', () => resolve(instance)));
}

/** A `GitOperations` whose checkouts live under `<root>/<name>`. */
function makeOps(name: string): GitOperations {
	return new GitOperations(
		() => ({ username: 'x-access-token', password: 'token' }),
		(owner, repo) => `${baseUrl}/${owner}/${repo}.git`,
		{ baseDir: path.join(root, name) }
	);
}

/** Bytes under `<dir>/.git/objects`: what the checkout downloaded and kept. */
async function objectBytes(dir: string): Promise<number> {
	let total = 0;
	const walk = async (current: string): Promise<void> => {
		for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
			const full = path.join(current, entry.name);
			if (entry.isDirectory()) await walk(full);
			else total += (await fs.promises.stat(full)).size;
		}
	};
	await walk(path.join(dir, '.git', 'objects'));
	return total;
}

const isShallow = (dir: string) => fs.existsSync(path.join(dir, '.git', 'shallow'));
const head = (dir: string) => git.resolveRef({ fs, dir, ref: 'HEAD' });
const fileOf = (dir: string) => fs.promises.readFile(path.join(dir, 'file.bin'));
const remoteFile = (bare: string) => spawnSync('git', ['show', 'main:file.bin'], { cwd: bare }).stdout as Buffer;

describe.skipIf(!hasGit)('GitOperations.cloneOrPull — shallow working copy (depth)', () => {
	beforeAll(async () => {
		root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ew-shallow-clone-'));
		server = await serveGitHttpBackend(root);
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}, 120_000);

	afterAll(async () => {
		await new Promise<void>((resolve) => server?.close(() => resolve()));
		await fs.promises.rm(root, { recursive: true, force: true }).catch(() => undefined);
	});

	it('depth 1 downloads the tip only; without depth, the whole history as before', async () => {
		const bare = makeRemote('tip-only');
		const tip = runGit(['rev-parse', 'main'], { cwd: bare });

		const shallowDir = await makeOps('shallow-a').cloneOrPull({
			owner: 'o',
			repo: 'tip-only',
			token: 't',
			depth: 1
		});
		const fullDir = await makeOps('full-a').cloneOrPull({ owner: 'o', repo: 'tip-only', token: 't' });

		expect(await head(shallowDir)).toBe(tip);
		expect(isShallow(shallowDir)).toBe(true);
		expect(await git.log({ fs, dir: shallowDir })).toHaveLength(1);
		expect(await fileOf(shallowDir)).toEqual(remoteFile(bare));
		expect(await objectBytes(shallowDir)).toBeLessThan(3 * FILE_BYTES);

		expect(await head(fullDir)).toBe(tip);
		expect(isShallow(fullDir)).toBe(false);
		expect(await git.log({ fs, dir: fullDir })).toHaveLength(COMMITS);
		expect(await objectBytes(fullDir)).toBeGreaterThan(COMMITS * FILE_BYTES * 0.9);
	}, 120_000);

	it('a later depth call moves a shallow checkout to the new tip and fetches only what changed', async () => {
		const bare = makeRemote('refresh');
		const ops = makeOps('shallow-b');
		const dir = await ops.cloneOrPull({ owner: 'o', repo: 'refresh', token: 't', depth: 1 });
		const before = await objectBytes(dir);

		// A merged branch that forked before the shallow cut: a plain pull would ask for its history.
		const tip = landMergeOfOldBranch(bare);
		expect(await ops.cloneOrPull({ owner: 'o', repo: 'refresh', token: 't', depth: 1 })).toBe(dir);

		expect(await head(dir)).toBe(tip);
		expect(await git.currentBranch({ fs, dir })).toBe('main');
		expect(await fileOf(dir)).toEqual(remoteFile(bare));
		expect(isShallow(dir)).toBe(true);
		expect(await git.log({ fs, dir })).toHaveLength(1);
		expect(await objectBytes(dir)).toBeLessThan(before + 3 * FILE_BYTES);
		// The working tree is clean against the new tip.
		const status = await git.statusMatrix({ fs, dir });
		expect(status.filter(([, h, w, s]) => !(h === 1 && w === 1 && s === 1))).toEqual([]);
	}, 120_000);

	it('a later depth call follows a remote branch that was rewritten (force-pushed)', async () => {
		const bare = makeRemote('rewritten');
		const ops = makeOps('shallow-c');
		const dir = await ops.cloneOrPull({ owner: 'o', repo: 'rewritten', token: 't', depth: 1 });

		runGit(['fast-import', '--quiet', '--force'], { cwd: bare, input: commits('refs/heads/main', 3) });
		const rewritten = runGit(['rev-parse', 'main'], { cwd: bare });
		await ops.cloneOrPull({ owner: 'o', repo: 'rewritten', token: 't', depth: 1 });

		expect(await head(dir)).toBe(rewritten);
		expect(await fileOf(dir)).toEqual(remoteFile(bare));
	}, 120_000);

	it('a shallow checkout that cannot be refreshed is cloned again (its branch is gone from the remote)', async () => {
		const bare = makeRemote('renamed');
		const ops = makeOps('shallow-f');
		const dir = await ops.cloneOrPull({ owner: 'o', repo: 'renamed', token: 't', depth: 1 });

		runGit(['branch', '-m', 'main', 'trunk'], { cwd: bare });
		runGit(['symbolic-ref', 'HEAD', 'refs/heads/trunk'], { cwd: bare });
		expect(await ops.cloneOrPull({ owner: 'o', repo: 'renamed', token: 't', depth: 1 })).toBe(dir);

		expect(await git.currentBranch({ fs, dir })).toBe('trunk');
		expect(await head(dir)).toBe(runGit(['rev-parse', 'trunk'], { cwd: bare }));
		expect(isShallow(dir)).toBe(true);
	}, 120_000);

	it('a call without depth replaces a shallow checkout with a full clone', async () => {
		const bare = makeRemote('replace');
		const ops = makeOps('shallow-d');
		const dir = await ops.cloneOrPull({ owner: 'o', repo: 'replace', token: 't', depth: 1 });
		expect(isShallow(dir)).toBe(true);

		expect(await ops.cloneOrPull({ owner: 'o', repo: 'replace', token: 't' })).toBe(dir);

		expect(isShallow(dir)).toBe(false);
		expect(await git.log({ fs, dir })).toHaveLength(COMMITS);
		expect(await head(dir)).toBe(runGit(['rev-parse', 'main'], { cwd: bare }));
	}, 120_000);

	it('a depth call on a full checkout pulls it as before and keeps its history', async () => {
		const bare = makeRemote('full-stays');
		const ops = makeOps('full-e');
		const dir = await ops.cloneOrPull({ owner: 'o', repo: 'full-stays', token: 't' });

		runGit(['fast-import', '--quiet'], {
			cwd: bare,
			input: commits('refs/heads/main', 1, [runGit(['rev-parse', 'main'], { cwd: bare })])
		});
		expect(await ops.cloneOrPull({ owner: 'o', repo: 'full-stays', token: 't', depth: 1 })).toBe(dir);

		expect(isShallow(dir)).toBe(false);
		expect(await git.log({ fs, dir })).toHaveLength(COMMITS + 1);
		expect(await head(dir)).toBe(runGit(['rev-parse', 'main'], { cwd: bare }));
	}, 120_000);
});

describe('GitOperations.cloneOrPull — depth validation', () => {
	it.each([0, -1, 1.5, Number.NaN])('rejects depth %s before touching anything', async (depth) => {
		const baseDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ew-shallow-depth-'));
		try {
			const ops = new GitOperations(
				() => ({ username: 'x-access-token', password: 'token' }),
				(owner, repo) => `https://git.example/${owner}/${repo}.git`,
				{ baseDir }
			);
			await expect(ops.cloneOrPull({ owner: 'o', repo: 'r', token: 't', depth })).rejects.toThrow(
				'Invalid clone depth'
			);
			expect(await fs.promises.readdir(baseDir)).toEqual([]);
		} finally {
			await fs.promises.rm(baseDir, { recursive: true, force: true });
		}
	});
});
