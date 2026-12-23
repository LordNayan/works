import { autoUpdater } from 'electron-updater';
import { UPDATE_CHECK_INTERVAL_MS } from '../services/update-policy';

/**
 * Updates from the GitHub releases of ever-co/works-desktop (the `publish:` block of electron-builder.yml, which
 * packaging writes into the app as `app-update.yml`). Stable releases only; a download runs in the background and
 * installs when the app quits, or at once through `installNow()`.
 *
 * Nothing here is shown to the user except through `onUpdateReady`: an offline machine, a release without its update
 * manifest yet, or macOS refusing an unsigned build only leave a log line, and the next check tries again.
 */
export interface AutoUpdates {
	installNow(): void;
}

const log = (level: 'info' | 'warn' | 'error', message: unknown): void => {
	console[level](`[ever-works-desktop] updater: ${message instanceof Error ? message.message : String(message)}`);
};

export function startAutoUpdates(options: { onUpdateReady(version: string): void }): AutoUpdates {
	autoUpdater.autoDownload = true;
	autoUpdater.autoInstallOnAppQuit = true;
	autoUpdater.allowPrerelease = false;
	autoUpdater.logger = {
		info: (message) => {
			log('info', message);
		},
		warn: (message) => {
			log('warn', message);
		},
		error: (message) => {
			log('error', message);
		},
		debug: () => undefined
	};

	// A later check finds the same downloaded version again: tell the user once.
	let announced: string | undefined;
	autoUpdater.on('update-downloaded', (info) => {
		if (info.version === announced) {
			return;
		}
		announced = info.version;
		options.onUpdateReady(info.version);
	});
	// electron-updater writes every error to the logger above before it emits `error` and rejects the check, so these
	// two only keep an unhandled event or rejection from reaching the process; they do not log it again.
	autoUpdater.on('error', () => undefined);

	// With autoDownload the download runs as a separate promise (`downloadPromise`); a failed download (network,
	// checksum, macOS refusing an unsigned app) rejects it, so it needs its own handler too.
	const check = (): void => {
		autoUpdater
			.checkForUpdates()
			.then((result) => result?.downloadPromise?.catch(() => undefined))
			.catch(() => undefined);
	};
	check();
	setInterval(check, UPDATE_CHECK_INTERVAL_MS);

	return {
		// Silent, then start the new version: the Windows installer is the assisted one (oneClick: false), and its wizard
		// should not reappear for an update.
		installNow: () => autoUpdater.quitAndInstall(true, true)
	};
}
