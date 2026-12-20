import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import git from 'isomorphic-git';
import { ADD_ALL_BATCH_SIZE, GitOperations } from '../git-operations.js';

/**
 * `addAll` stages a whole sync: new and modified files are added, deleted ones removed.
 *
 * Every isomorphic-git index call reads, parses and rewrites the whole `.git/index`; one
 * `git.add` per changed file cost one full index round trip per file and blocked the API's event
 * loop on large checkouts. These tests run against a REAL repository and pin both halves: what
 * ends up staged is what it always was, and it gets there with one `git.add` per batch of paths,
 * all sharing one cache.
 */

const AUTHOR = { name: 'Test', email: 'test@example.com', timestamp: 1_700_000_000, timezoneOffset: 0 };

let baseDir: string;
let repoDir: string;

function makeOps(): GitOperations {
	return new GitOperations(
		() => ({ username: 'x-access-token', password: 'token' }),
		(owner, repo) => `https://github.example/${owner}/${repo}.git`,
		{ baseDir }
	);
}

async function write(filepath: string, content: string): Promise<void> {
	const file = path.join(repoDir, filepath);
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	await fs.promises.writeFile(file, content);
}

/** Paths whose HEAD, working tree and index do not all agree. */
async function unstaged(): Promise<string[]> {
	const matrix = await git.statusMatrix({ fs, dir: repoDir });
	return matrix.filter(([, , workdir, stage]) => workdir !== stage).map(([filepath]) => filepath);
}

async function changedFromHead(): Promise<Record<string, [number, number, number]>> {
	const matrix = await git.statusMatrix({ fs, dir: repoDir });
	return Object.fromEntries(
		matrix
			.filter(([, head, workdir, stage]) => head !== workdir || workdir !== stage)
			.map(([filepath, head, workdir, stage]) => [filepath, [head, workdir, stage]])
	);
}

beforeEach(async () => {
	baseDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ew-add-all-'));
	repoDir = path.join(baseDir, 'work');
	await fs.promises.mkdir(repoDir, { recursive: true });
	await git.init({ fs, dir: repoDir, defaultBranch: 'main' });
	await write('.gitignore', 'ignored.md\n');
	await write('README.md', '# One\n');
	await write('details/kept.md', 'kept\n');
	await write('details/edited.md', 'before\n');
	await write('details/gone.md', 'gone\n');
	await git.add({ fs, dir: repoDir, filepath: '.' });
	await git.commit({ fs, dir: repoDir, message: 'initial', author: AUTHOR, committer: AUTHOR });
});

afterEach(async () => {
	vi.restoreAllMocks();
	await fs.promises.rm(baseDir, { recursive: true, force: true }).catch(() => undefined);
});

describe('GitOperations.addAll', () => {
	it('stages new and modified files, removes deleted ones, and leaves ignored files alone', async () => {
		await write('README.md', '# Two\n');
		await write('details/edited.md', 'after\n');
		await write('details/new.md', 'new\n');
		await write('ignored.md', 'never staged\n');
		await fs.promises.rm(path.join(repoDir, 'details/gone.md'));

		await makeOps().addAll(repoDir);

		expect(await unstaged()).toEqual([]);
		expect(await changedFromHead()).toEqual({
			'README.md': [1, 2, 2],
			'details/edited.md': [1, 2, 2],
			'details/gone.md': [1, 0, 0],
			'details/new.md': [0, 2, 2]
		});
		const index = await git.listFiles({ fs, dir: repoDir });
		expect(index).not.toContain('ignored.md');
		expect(index).not.toContain('details/gone.md');
	});

	it('stages every changed path with one git.add call, sharing one cache with statusMatrix and remove', async () => {
		const statusMatrix = vi.spyOn(git, 'statusMatrix');
		const add = vi.spyOn(git, 'add');
		const remove = vi.spyOn(git, 'remove');
		await write('README.md', '# Two\n');
		await write('details/edited.md', 'after\n');
		await write('details/new.md', 'new\n');
		await fs.promises.rm(path.join(repoDir, 'details/gone.md'));

		await makeOps().addAll(repoDir);

		expect(add).toHaveBeenCalledTimes(1);
		expect([...(add.mock.calls[0][0].filepath as string[])].sort()).toEqual([
			'README.md',
			'details/edited.md',
			'details/new.md'
		]);
		expect(remove).toHaveBeenCalledTimes(1);
		expect(remove.mock.calls[0][0].filepath).toBe('details/gone.md');
		const cache = statusMatrix.mock.calls[0][0].cache;
		expect(cache).toBeTypeOf('object');
		expect(add.mock.calls[0][0].cache).toBe(cache);
		expect(remove.mock.calls[0][0].cache).toBe(cache);
	});

	it('re-reads a replaced checkout even when the index reports unchanged file statistics', async () => {
		await write('README.md', '# Two\n');
		await write('details/edited.md', 'second\n');
		await write('details/new.md', 'new\n');
		await write('ignored.md', 'never staged\n');
		await fs.promises.rm(path.join(repoDir, 'details/gone.md'));

		// Model identical cached size and timestamps on any filesystem. Only the initial
		// scan is simulated. The index, blob reads, staging and final Git tree are real.
		const rows = await git.statusMatrix({ fs, dir: repoDir });
		for (const row of rows) {
			if (row[0] === 'README.md' || row[0] === 'details/edited.md') row[2] = 1;
		}
		vi.spyOn(git, 'statusMatrix').mockResolvedValueOnce(rows);
		await makeOps().addAll(repoDir, { rereadTrackedFiles: true });

		const oid = await git.commit({ fs, dir: repoDir, message: 'replace', author: AUTHOR, committer: AUTHOR });
		const read = async (filepath: string) =>
			Buffer.from((await git.readBlob({ fs, dir: repoDir, oid, filepath })).blob).toString('utf8');
		expect(await read('README.md')).toBe('# Two\n');
		expect(await read('details/edited.md')).toBe('second\n');
		expect(await git.listFiles({ fs, dir: repoDir, ref: oid })).toEqual([
			'.gitignore',
			'README.md',
			'details/edited.md',
			'details/kept.md',
			'details/new.md'
		]);
	});

	it('does not call git.add or git.remove when nothing changed', async () => {
		const add = vi.spyOn(git, 'add');
		const remove = vi.spyOn(git, 'remove');

		await makeOps().addAll(repoDir);

		expect(add).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();
		expect(await changedFromHead()).toEqual({});
	});

	it('does not re-add a file whose content is unchanged after a rewrite', async () => {
		const add = vi.spyOn(git, 'add');
		await write('details/kept.md', 'kept\n');
		await write('details/edited.md', 'after\n');

		await makeOps().addAll(repoDir);

		expect(add).toHaveBeenCalledTimes(1);
		expect(add.mock.calls[0][0].filepath).toEqual(['details/edited.md']);
	});

	it(`splits more than ${ADD_ALL_BATCH_SIZE} changed paths into batches of at most ${ADD_ALL_BATCH_SIZE}`, async () => {
		// A whole new checkout's worth of files, without writing them: the batching is the point.
		const paths = Array.from({ length: ADD_ALL_BATCH_SIZE + 3 }, (_, i) => `details/bulk-${i}.md`);
		vi.spyOn(git, 'statusMatrix').mockResolvedValue(paths.map((filepath) => [filepath, 0, 2, 0]));
		const add = vi.spyOn(git, 'add').mockResolvedValue(undefined);

		await makeOps().addAll(repoDir);

		expect(add.mock.calls.map(([options]) => (options.filepath as string[]).length)).toEqual([
			ADD_ALL_BATCH_SIZE,
			3
		]);
		expect(add.mock.calls.flatMap(([options]) => options.filepath as string[])).toEqual(paths);
	});

	it('rejects, like before, when a changed file cannot be staged', async () => {
		await write('details/new.md', 'new\n');
		vi.spyOn(git, 'add').mockRejectedValueOnce(new Error('disk full'));

		await expect(makeOps().addAll(repoDir)).rejects.toThrow('disk full');
	});
});
