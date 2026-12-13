/**
 * APW-03 — `getCommitShaForRef`: the commit a tag (or branch, or sha) names, through
 * `repos.getCommit`, so an App Blueprint release is applied AT the commit its
 * `v<version>` tag points to (`catalog.md` §1.3). Stubbed Octokit, the same harness as
 * `github-api.service.ancestry.spec.ts`.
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

const getCommitMock = vi.fn();

vi.mock('octokit', () => {
	class FakeOctokit {
		rest = {
			repos: { getCommit: getCommitMock }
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

const OWNER = 'ever-works';
const REPO = 'ever-gauzy-template';
const TOKEN = 'gh-token';
const TAG_SHA = '128208915eceedb0fe66b95750a2e339cb0b759c';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GitHubApiService — getCommitShaForRef (APW-03)', () => {
	it('answers the commit a tag names, reading one commit and no file list', async () => {
		getCommitMock.mockResolvedValue({ data: { sha: TAG_SHA, files: [] } });
		const sha = await new GitHubApiService().getCommitShaForRef(OWNER, REPO, 'v0.1.0', TOKEN);
		expect(sha).toBe(TAG_SHA);
		expect(getCommitMock).toHaveBeenCalledWith({ owner: OWNER, repo: REPO, ref: 'v0.1.0', per_page: 1 });
	});

	it('lower-cases the sha and refuses anything that is not 40 hex characters', async () => {
		getCommitMock.mockResolvedValueOnce({ data: { sha: TAG_SHA.toUpperCase() } });
		await expect(new GitHubApiService().getCommitShaForRef(OWNER, REPO, 'v0.1.0', TOKEN)).resolves.toBe(TAG_SHA);
		getCommitMock.mockResolvedValueOnce({ data: { sha: 'abc' } });
		await expect(new GitHubApiService().getCommitShaForRef(OWNER, REPO, 'v0.1.0', TOKEN)).resolves.toBeNull();
	});

	it.each([404, 422])('answers null for a ref GitHub cannot resolve (%s)', async (status) => {
		getCommitMock.mockRejectedValue(new RequestError('No commit found', status, {} as never));
		await expect(new GitHubApiService().getCommitShaForRef(OWNER, REPO, 'v9.9.9', TOKEN)).resolves.toBeNull();
	});

	it('throws on any other failure — a broken read is never "no such tag"', async () => {
		getCommitMock.mockRejectedValue(new RequestError('Server Error', 500, {} as never));
		await expect(new GitHubApiService().getCommitShaForRef(OWNER, REPO, 'v0.1.0', TOKEN)).rejects.toThrow(
			'Server Error'
		);
	});

	it('is delegated by the plugin class, so the lazy proxy sees it', () => {
		expect(typeof (GitHubPlugin.prototype as { getCommitShaForRef?: unknown }).getCommitShaForRef).toBe('function');
	});
});
