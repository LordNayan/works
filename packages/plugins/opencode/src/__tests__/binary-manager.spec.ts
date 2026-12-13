import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs/promises';
import * as crypto from 'crypto';

// Mock fs, crypto, and platform before importing
vi.mock('fs/promises');
vi.mock('crypto');

vi.mock('../utils/platform', () => ({
	detectPlatform: vi.fn().mockResolvedValue({
		os: 'linux',
		arch: 'x64',
		platformString: 'linux-x64',
		isMusl: false
	}),
	getBinaryPath: vi.fn().mockReturnValue('/tmp/opencode-generator/bin/opencode-v2.5.1-linux-x64')
}));

// Mock https module for downloads
const { mockHttpsGet } = vi.hoisted(() => ({
	mockHttpsGet: vi.fn()
}));

vi.mock('https', () => ({
	get: mockHttpsGet
}));

import { ensureBinary, getArchiveName } from '../utils/binary-manager';
import { detectPlatform, getBinaryPath } from '../utils/platform';
import { DEFAULT_CLI_VERSION, OPENCODE_GITHUB_REPO } from '../types';

describe('binary-manager', () => {
	const mockLogger = {
		log: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn()
	};

	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('ensureBinary', () => {
		it('should return cached binary path if already executable', async () => {
			vi.mocked(fs.access).mockResolvedValueOnce(undefined);

			const result = await ensureBinary('2.1.37', mockLogger);

			expect(result).toBe('/tmp/opencode-generator/bin/opencode-v2.5.1-linux-x64');
			expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('already cached'));
		});

		it('should call detectPlatform', async () => {
			vi.mocked(fs.access).mockResolvedValueOnce(undefined);

			await ensureBinary('2.1.37', mockLogger);

			expect(detectPlatform).toHaveBeenCalled();
		});

		it('should use getBinaryPath with version and platform', async () => {
			vi.mocked(fs.access).mockResolvedValueOnce(undefined);

			await ensureBinary('2.1.37', mockLogger);

			expect(getBinaryPath).toHaveBeenCalledWith('2.1.37', 'linux-x64');
		});

		it('should use default version when none specified', async () => {
			vi.mocked(fs.access).mockResolvedValueOnce(undefined);

			await ensureBinary(undefined as unknown as string, mockLogger);

			expect(detectPlatform).toHaveBeenCalled();
		});

		// sst/opencode moved to anomalyco/opencode (the old paths only answer with 301 redirects).
		// Resolve releases from the new home, pinned to its GitHub "Latest" release (v2.5.1 on
		// 2026-12-13; was v1.19.5 from 2026-11-05, v1.0.223 before).
		it('resolves the pinned release from anomalyco/opencode', async () => {
			expect(OPENCODE_GITHUB_REPO).toBe('anomalyco/opencode');
			expect(DEFAULT_CLI_VERSION).toBe('v2.5.1');

			vi.mocked(fs.access).mockRejectedValueOnce(new Error('not cached'));
			mockHttpsGet.mockImplementationOnce(
				(_url: string, _options: unknown, onResponse: (res: unknown) => void) => {
					onResponse({ statusCode: 404, headers: {}, resume: vi.fn() });
					return { setTimeout: vi.fn(), on: vi.fn(), destroy: vi.fn() };
				}
			);

			await expect(ensureBinary(DEFAULT_CLI_VERSION, mockLogger)).rejects.toThrow(/HTTP 404/);

			expect(mockHttpsGet.mock.calls[0][0]).toBe(
				'https://api.github.com/repos/anomalyco/opencode/releases/tags/v2.5.1'
			);
		});
	});

	describe('getArchiveName', () => {
		// The CLI archives of https://github.com/anomalyco/opencode/releases/tag/v2.5.1, copied from
		// `gh api repos/anomalyco/opencode/releases/tags/v2.5.1 --jq '.assets[].name'` on 2026-12-13 (desktop
		// installers and the `-baseline` builds left out). Each asset carries a `sha256:` digest. The names
		// match v1.0.223 and v1.19.5, so the binary manager needed no rename for the v2 pin.
		const V2_5_1_CLI_ASSETS = [
			'opencode-darwin-arm64.zip',
			'opencode-darwin-x64.zip',
			'opencode-linux-arm64-musl.tar.gz',
			'opencode-linux-arm64.tar.gz',
			'opencode-linux-x64-musl.tar.gz',
			'opencode-linux-x64.tar.gz',
			'opencode-windows-arm64.zip',
			'opencode-windows-x64.zip',
			'SHA256SUMS'
		];

		it.each([
			['darwin-arm64', 'opencode-darwin-arm64.zip'],
			['darwin-x64', 'opencode-darwin-x64.zip'],
			['linux-arm64', 'opencode-linux-arm64.tar.gz'],
			['linux-arm64-musl', 'opencode-linux-arm64-musl.tar.gz'],
			['linux-x64', 'opencode-linux-x64.tar.gz'],
			['linux-x64-musl', 'opencode-linux-x64-musl.tar.gz']
		])('picks an asset the pinned release publishes for %s', (platform, asset) => {
			expect(getArchiveName(platform)).toBe(asset);
			expect(V2_5_1_CLI_ASSETS).toContain(getArchiveName(platform));
		});

		it('rejects a platform the plugin does not support', () => {
			expect(() => getArchiveName('freebsd-x64')).toThrow(/Unsupported OpenCode binary platform/);
		});

		// Windows is refused earlier, by detectPlatform (see platform.spec.ts), and the Windows zips hold
		// `opencode.exe` (packages/cli/script/pack.ts:116 at v2.5.1), not the bare `opencode` the install
		// expects, so neither Windows asset is mapped even though the release publishes both.
		it.each(['windows-x64', 'windows-arm64'])('maps no asset for %s', (platform) => {
			expect(V2_5_1_CLI_ASSETS).toContain(`opencode-${platform}.zip`);
			expect(() => getArchiveName(platform)).toThrow(/Unsupported OpenCode binary platform/);
		});
	});
});
