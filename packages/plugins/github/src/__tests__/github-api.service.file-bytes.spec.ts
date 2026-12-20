/**
 * APW-18 — `getFileBytes`: the file's bytes as GitHub sent them, base64 undone and nothing decoded, so a byte that is
 * not UTF-8 reaches the App spec readers unchanged (`getFileContent` turns it into U+FFFD). Stubbed Octokit, the same
 * harness as `github-api.service.commit-for-ref.spec.ts`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('libsodium-wrappers', () => ({
	default: {
		ready: Promise.resolve(),
		from_base64: vi.fn(),
		crypto_box_seal: vi.fn(),
		to_base64: vi.fn()
	}
}));

const getContentMock = vi.fn();
const getBlobMock = vi.fn();

vi.mock('octokit', () => {
	class FakeOctokit {
		rest = {
			repos: { getContent: getContentMock },
			git: { getBlob: getBlobMock }
		};
		constructor(public opts: unknown) {}
	}
	class FakeRequestError extends Error {
		readonly status: number;
		constructor(message: string, status: number) {
			super(message);
			this.status = status;
		}
	}
	return { Octokit: FakeOctokit, RequestError: FakeRequestError };
});

const { GitHubApiService } = await import('../github-api.service.js');
const { GitHubPlugin } = await import('../github.plugin.js');
const { RequestError } = await import('octokit');

const OWNER = 'member';
const REPO = 'widgets';
const PATH = '.works/works.yml';
const TOKEN = 'gh-token';
/** `name: caf` with a Latin-1 `é` (0xE9), then 0xFF 0xFE: none of the three is UTF-8. */
const LATIN1 = Uint8Array.from([0x6e, 0x61, 0x6d, 0x65, 0x3a, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a, 0xff, 0xfe]);

/** GitHub's answer for a file: its bytes in base64, wrapped at 60 characters as the contents API sends them. */
function fileOf(bytes: Uint8Array) {
	const base64 = Buffer.from(bytes).toString('base64');
	return {
		data: {
			type: 'file',
			encoding: 'base64',
			content: base64.replace(/(.{60})/g, '$1\n'),
			size: bytes.length,
			sha: 'blob-sha'
		}
	};
}

/** The contents API's answer over 1 MB: no content, `encoding: "none"`, but the size and the blob sha. */
function largeFileOf(size: number) {
	return { data: { type: 'file', encoding: 'none', content: '', size, sha: 'blob-sha' } };
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GitHubApiService — getFileBytes (APW-18)', () => {
	it('answers a file that is not UTF-8 byte for byte, at the ref asked', async () => {
		getContentMock.mockResolvedValue(fileOf(LATIN1));

		const read = await new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN, 'sha-1');

		expect(read?.size).toBe(LATIN1.length);
		expect(read?.bytes).toBeInstanceOf(Uint8Array);
		expect(Array.from(read?.bytes ?? [])).toEqual(Array.from(LATIN1));
		expect(getContentMock).toHaveBeenCalledWith({ owner: OWNER, repo: REPO, path: PATH, ref: 'sha-1' });
	});

	it('gives what the text read cannot: the text read has U+FFFD where the bytes are kept', async () => {
		getContentMock.mockResolvedValue(fileOf(LATIN1));
		const service = new GitHubApiService();

		const text = await service.getFileContent(OWNER, REPO, PATH, TOKEN, 'sha-1');
		const read = await service.getFileBytes(OWNER, REPO, PATH, TOKEN, 'sha-1');

		expect(text?.content).toContain('\uFFFD');
		expect(Buffer.from(text?.content ?? '', 'utf8').equals(Buffer.from(LATIN1))).toBe(false);
		expect(Buffer.from(read?.bytes ?? []).equals(Buffer.from(LATIN1))).toBe(true);
	});

	it('answers a file larger than maxBytes with its size only: no blob read, nothing downloaded', async () => {
		getContentMock.mockResolvedValue(largeFileOf(90_000_000));

		const read = await new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN, 'sha-1', undefined, 262_144);

		expect(read).toEqual({ size: 90_000_000, bytes: null });
		expect(getBlobMock).not.toHaveBeenCalled();
	});

	it('answers a small file larger than maxBytes with its size only too', async () => {
		getContentMock.mockResolvedValue(fileOf(LATIN1));

		const read = await new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN, 'sha-1', undefined, 12);

		expect(read).toEqual({ size: LATIN1.length, bytes: null });
	});

	it('reads a file of exactly maxBytes', async () => {
		getContentMock.mockResolvedValue(fileOf(LATIN1));

		const read = await new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN, 'sha-1', undefined, 13);

		expect(Buffer.from(read?.bytes ?? []).equals(Buffer.from(LATIN1))).toBe(true);
	});

	it('reads a file over 1 MB within maxBytes (or with none) through the blob API, never as an empty file', async () => {
		const large = new Uint8Array(1_500_000).fill(0x61);
		getContentMock.mockResolvedValue(largeFileOf(large.length));
		getBlobMock.mockResolvedValue({
			data: { encoding: 'base64', content: Buffer.from(large).toString('base64'), size: large.length }
		});
		const service = new GitHubApiService();

		for (const maxBytes of [undefined, 2_000_000]) {
			const read = await service.getFileBytes(OWNER, REPO, PATH, TOKEN, 'sha-1', undefined, maxBytes);
			expect(read?.size).toBe(1_500_000);
			expect(Buffer.from(read?.bytes ?? []).equals(Buffer.from(large))).toBe(true);
		}
		expect(getBlobMock).toHaveBeenCalledTimes(2);
		expect(getBlobMock).toHaveBeenCalledWith({ owner: OWNER, repo: REPO, file_sha: 'blob-sha' });
	});

	it('answers an empty file as 0 bytes, without the blob API', async () => {
		getContentMock.mockResolvedValue({
			data: { type: 'file', encoding: 'base64', content: '', size: 0, sha: 'e69de29' }
		});

		const read = await new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN, undefined, undefined, 262_144);

		expect(read?.size).toBe(0);
		expect(read?.bytes).toBeInstanceOf(Uint8Array);
		expect(read?.bytes?.length).toBe(0);
		expect(getBlobMock).not.toHaveBeenCalled();
	});

	it('answers null for a path that is not a file', async () => {
		getContentMock.mockResolvedValue({ data: [{ type: 'file', name: 'works.yml' }] });
		await expect(new GitHubApiService().getFileBytes(OWNER, REPO, '.works', TOKEN)).resolves.toBeNull();
	});

	it('answers null for no such file (404)', async () => {
		getContentMock.mockRejectedValue(new RequestError('Not Found', 404, {} as never));
		await expect(new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN)).resolves.toBeNull();
	});

	it('throws on any other failure — a broken read is never "no such file"', async () => {
		getContentMock.mockRejectedValue(new RequestError('Server Error', 500, {} as never));
		await expect(new GitHubApiService().getFileBytes(OWNER, REPO, PATH, TOKEN)).rejects.toThrow('Server Error');
	});

	it('is delegated by the plugin class, so the lazy proxy sees it', () => {
		expect(typeof (GitHubPlugin.prototype as { getFileBytes?: unknown }).getFileBytes).toBe('function');
	});

	it('passes the ref, the token and maxBytes through the plugin class', async () => {
		const plugin = Object.create(GitHubPlugin.prototype) as InstanceType<typeof GitHubPlugin>;
		const getFileBytes = vi.fn().mockResolvedValue({ size: 3, bytes: null });
		Object.assign(plugin, {
			getSettings: vi.fn().mockResolvedValue({ apiBaseUrl: 'https://ghe.example/api/v3' }),
			apiService: { getFileBytes }
		});

		await expect(plugin.getFileBytes(OWNER, REPO, PATH, 'sha-1', TOKEN, 2)).resolves.toEqual({
			size: 3,
			bytes: null
		});
		expect(getFileBytes).toHaveBeenCalledWith(OWNER, REPO, PATH, TOKEN, 'sha-1', 'https://ghe.example/api/v3', 2);
	});
});
