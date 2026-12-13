import { afterEach, describe, expect, it, vi } from 'vitest';

const { mockPlatform, mockArch } = vi.hoisted(() => ({
	mockPlatform: vi.fn<() => string>(),
	mockArch: vi.fn<() => string>()
}));

vi.mock('os', async (importOriginal) => {
	const actual = await importOriginal<typeof import('os')>();
	return { ...actual, platform: mockPlatform, arch: mockArch };
});

import { detectPlatform } from '../utils/platform';

describe('detectPlatform', () => {
	afterEach(() => {
		mockPlatform.mockReset();
		mockArch.mockReset();
	});

	it.each(['x64', 'arm64'])('refuses Windows on %s before any release asset is picked', async (arch) => {
		mockPlatform.mockReturnValue('win32');
		mockArch.mockReturnValue(arch);

		await expect(detectPlatform()).rejects.toThrow('OpenCode CLI is not supported on Windows');
	});

	it('names the macOS platform the binary manager maps to a release asset', async () => {
		mockPlatform.mockReturnValue('darwin');
		mockArch.mockReturnValue('arm64');

		await expect(detectPlatform()).resolves.toMatchObject({ platformString: 'darwin-arm64', isMusl: false });
	});
});
