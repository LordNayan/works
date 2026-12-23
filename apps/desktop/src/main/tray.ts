import { Menu, Tray, nativeImage } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';

// Tiny generated 16x16 indigo square — placeholder until branded icons land
// with the packaging/signing milestone.
const TRAY_ICON_DATA_URL =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIElEQVR4nGPwd3vaQwlmgDL+k4lHDRg1YNQAahtANgYAJXBeK1To2JkAAAAASUVORK5CYII=';

export interface TrayHandlers {
	onShow(): void;
	onStartServices(): void;
	onStopServices(): void;
	onInstallUpdate(): void;
	onQuit(): void;
}

export interface TrayController {
	tray: Tray;
	/** Puts "Restart to update to vX" at the top of the menu once an update has downloaded. */
	showUpdateReady(version: string): void;
}

function buildMenu(handlers: TrayHandlers, updateVersion?: string): Menu {
	const updateItems: MenuItemConstructorOptions[] = updateVersion
		? [
				{
					label: `Restart to update to v${updateVersion}`,
					click: () => {
						handlers.onInstallUpdate();
					}
				},
				{ type: 'separator' }
			]
		: [];
	return Menu.buildFromTemplate([
		...updateItems,
		{ label: 'Open Ever Works', click: () => handlers.onShow() },
		{ type: 'separator' },
		{ label: 'Start services', click: () => handlers.onStartServices() },
		{ label: 'Stop services', click: () => handlers.onStopServices() },
		{ type: 'separator' },
		{ label: 'Quit', click: () => handlers.onQuit() }
	]);
}

export function createTray(handlers: TrayHandlers): TrayController {
	const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
	const tray = new Tray(icon);
	tray.setToolTip('Ever Works Desktop');
	tray.setContextMenu(buildMenu(handlers));
	tray.on('click', () => handlers.onShow());
	return {
		tray,
		showUpdateReady: (version) => tray.setContextMenu(buildMenu(handlers, version))
	};
}
