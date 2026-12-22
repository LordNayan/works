import { describe, expect, it } from 'vitest';
import { UPDATE_CHECK_INTERVAL_MS, shouldRunUpdater } from './update-policy';

describe('shouldRunUpdater', () => {
	it('runs in an installed Windows app', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'win32' })).toBe(true);
	});

	it('runs in an installed macOS app', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'darwin' })).toBe(true);
	});

	it('runs in a Linux AppImage', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'linux', appImagePath: '/tmp/x.AppImage' })).toBe(true);
	});

	it('stays off for a Linux install that is not an AppImage (deb, unpacked)', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'linux' })).toBe(false);
	});

	it('stays off when APPIMAGE is set but empty', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'linux', appImagePath: '' })).toBe(false);
	});

	it('stays off in a developer run', () => {
		expect(shouldRunUpdater({ isPackaged: false, platform: 'win32' })).toBe(false);
	});

	it('stays off when the app runs the platform from a source checkout', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'win32', repoRootOverride: '/src/works' })).toBe(false);
	});

	it('stays off on a platform without installers', () => {
		expect(shouldRunUpdater({ isPackaged: true, platform: 'freebsd' })).toBe(false);
	});

	it('checks every four hours', () => {
		expect(UPDATE_CHECK_INTERVAL_MS).toBe(14_400_000);
	});
});
