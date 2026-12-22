/**
 * Whether this run of the app checks ever-co/works-desktop releases for updates.
 *
 * Only an installed app updates itself:
 * - a developer run (`electron .`) is not packaged and has nothing to replace;
 * - an app pointed at a monorepo checkout (`EVER_WORKS_REPO_ROOT`) runs the platform from source, so a new installer
 *   would not change what it runs;
 * - on Linux only an AppImage can be replaced in place (electron-updater sets nothing up for a `.deb` install, which
 *   the system package manager owns); the AppImage runtime sets `APPIMAGE` to the file's path.
 */
export interface UpdatePolicyInput {
	isPackaged: boolean;
	platform: NodeJS.Platform;
	/** `EVER_WORKS_REPO_ROOT`, when set. */
	repoRootOverride?: string;
	/** `APPIMAGE`, when set. */
	appImagePath?: string;
}

/** Launch, then every four hours. */
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

export function shouldRunUpdater(input: UpdatePolicyInput): boolean {
	if (!input.isPackaged || input.repoRootOverride) {
		return false;
	}
	switch (input.platform) {
		case 'win32':
		case 'darwin':
			return true;
		case 'linux':
			return Boolean(input.appImagePath);
		default:
			return false;
	}
}
