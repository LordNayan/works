import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import type { MessageBoxOptions } from 'electron';
import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { withDefaultPackagesDir } from './packages-dir';
import type { AutoUpdates } from './updater';
import { startAutoUpdates } from './updater';
import type {
	DesktopConfig,
	DesktopMode,
	RemoteConnectionInput,
	RuntimeSelection,
	ServiceId
} from '../shared/ipc-contract';
import { IpcChannels } from '../shared/ipc-contract';
import { JOB_RUNTIMES } from '../shared/runtimes';
import { waitForHealthy } from '../services/health';
import type { LocalPorts } from '../services/local-ports';
import {
	apiHealthUrl,
	apiUrl,
	configuredLocalPorts,
	ephemeralLoopbackPort,
	localOrigins,
	localStackEnvEntries,
	pickLocalPorts,
	probeLoopbackPort,
	webAppUrl
} from '../services/local-ports';
import { ProcessManager } from '../services/process-manager';
import type { CommandRunner } from '../services/prereq-check';
import { checkPrerequisites } from '../services/prereq-check';
import { shouldRunUpdater } from '../services/update-policy';
import { allowedOriginsFor, probeRemote, resolveRemoteConnection } from '../services/remote-connection';
import type { LayoutIo, LayoutProbeInput, RuntimeLayout } from '../services/runtime-layout';
import { resolveRuntimeLayout, resolveServiceLaunch, toLayoutSummary } from '../services/runtime-layout';
import type { RuntimeSetupIo } from '../services/runtime-setup';
import {
	applyRuntimeSelection,
	detectDocker,
	missingSecretEntries,
	parseEnvFile,
	setEnvFileEntries
} from '../services/runtime-setup';
import { loadConfig, saveConfig } from './config-store';
import { createTray } from './tray';

// ---------------------------------------------------------------------------
// Paths & state
// ---------------------------------------------------------------------------

const layoutIo: LayoutIo = {
	exists: (candidate) => fs.existsSync(candidate),
	readFile: (candidate) => {
		try {
			return fs.readFileSync(candidate, 'utf8');
		} catch {
			return undefined;
		}
	},
	join: (...segments) => path.resolve(path.join(...segments))
};

/**
 * Where the supervised services come from for THIS install.
 *
 * Packaged installers ship a self-contained runtime payload under
 * `resources/app-bundle`, so an installed app needs neither a monorepo
 * checkout nor Node.js/pnpm on the host. Developer runs and installs that
 * explicitly point `EVER_WORKS_REPO_ROOT` at a checkout keep the old
 * run-from-source behavior.
 */
function resolveLayout(): RuntimeLayout {
	const input: LayoutProbeInput = { appPath: app.getAppPath() };
	if (app.isPackaged && process.resourcesPath) {
		input.resourcesPath = process.resourcesPath;
	}
	if (process.env.EVER_WORKS_REPO_ROOT) {
		input.envRepoRoot = path.resolve(process.env.EVER_WORKS_REPO_ROOT);
	}
	return resolveRuntimeLayout(layoutIo, input);
}

const runCommand: CommandRunner['run'] = (command, args) =>
	new Promise((resolve) => {
		execFile(command, args, { shell: process.platform === 'win32', windowsHide: true }, (error, stdout, stderr) => {
			const code = error ? ((error as NodeJS.ErrnoException & { code?: number | string }).code ?? 1) : 0;
			resolve({ code: typeof code === 'number' ? code : 1, stdout: String(stdout), stderr: String(stderr) });
		});
	});

const commandRunner: CommandRunner = { run: runCommand };

/**
 * Write a file only its owner may read: the env file holds the install's secrets (AUTH_SECRET,
 * PLATFORM_ENCRYPTION_KEY). `mode` applies only when the file is created, so an existing file is narrowed too
 * (on Windows, Node maps modes to the read-only flag alone; the file sits in the user's own profile).
 */
function writeOwnerOnly(filePath: string, content: string): void {
	fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
	fs.chmodSync(filePath, 0o600);
}

const runtimeSetupIo: RuntimeSetupIo = {
	run: (command, args, options) =>
		new Promise((resolve) => {
			execFile(
				command,
				args,
				{ cwd: options?.cwd, shell: process.platform === 'win32', windowsHide: true },
				(error, stdout, stderr) => {
					const code = error ? ((error as NodeJS.ErrnoException & { code?: number | string }).code ?? 1) : 0;
					resolve({
						code: typeof code === 'number' ? code : 1,
						stdout: String(stdout),
						stderr: String(stderr)
					});
				}
			);
		}),
	readFile: async (filePath) => {
		try {
			return fs.readFileSync(filePath, 'utf8');
		} catch {
			return undefined;
		}
	},
	writeFile: async (filePath, content) => {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		writeOwnerOnly(filePath, content);
	}
};

let mainWindow: BrowserWindow | undefined;
let quitting = false;

// ---------------------------------------------------------------------------
// Single instance lock
// ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on('second-instance', () => {
		if (mainWindow) {
			if (mainWindow.isMinimized()) {
				mainWindow.restore();
			}
			mainWindow.show();
			mainWindow.focus();
		}
	});

	void app.whenReady().then(() => bootstrap());
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

function bootstrap(): void {
	const layout = resolveLayout();
	const userData = app.getPath('userData');
	const configPath = path.join(userData, 'desktop-config.json');
	const envFilePath = path.join(userData, 'ever-works-desktop.env');
	const sqliteDbPath = path.join(userData, 'ever-works.db');

	let config: DesktopConfig = loadConfig(configPath);

	// Agent Plugins package directory, created at BOOTSTRAP rather than only
	// when the local stack starts. `envEntries()` runs inside `ensureServices`,
	// so a user in client mode — or one who has not started the stack yet —
	// would follow the docs to "put packages here" and find no such folder.
	// Non-fatal: the scanner treats a missing directory as an empty registry.
	withDefaultPackagesDir({}, userData, (dir) => {
		fs.mkdirSync(dir, { recursive: true });
	});

	if (layout.kind === 'unavailable') {
		// Loud, actionable degradation: local-stack mode cannot start anything.
		// Client mode still works, which is exactly what the wizard offers next.
		console.error(
			`[ever-works-desktop] No platform runtime available (${layout.reason ?? 'unknown reason'}). ` +
				'Local-stack mode is disabled for this install — either reinstall a build that bundles the runtime, ' +
				'set EVER_WORKS_REPO_ROOT to a monorepo checkout, or use client mode to connect to a remote instance.'
		);
	}

	const manager = new ProcessManager({
		spawnFn: (command, args, options) =>
			spawn(command, args, {
				cwd: options.cwd,
				env: options.env as NodeJS.ProcessEnv | undefined,
				shell: options.shell,
				windowsHide: true
			}),
		scheduler: {
			setTimeout: (callback, ms) => setTimeout(callback, ms),
			clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout)
		}
	});

	const envEntries = (): Record<string, string> => {
		const content = fs.existsSync(envFilePath) ? fs.readFileSync(envFilePath, 'utf8') : '';
		// The same parser that wrote it (`setEnvFileEntries` / `serializeEnvFile`) reads it back.
		return withDefaultPackagesDir(parseEnvFile(content), userData, (dir) => {
			fs.mkdirSync(dir, { recursive: true });
		});
	};

	// Set the given entries in the env file, leaving the rest of the operator's file as written. Only a value that
	// differs is written, so an unchanged start never touches the file.
	const persistEnvEntries = (
		entries: Record<string, string>,
		updates: Record<string, string>
	): Record<string, string> => {
		const changed = Object.fromEntries(Object.entries(updates).filter(([key, value]) => entries[key] !== value));
		if (Object.keys(changed).length === 0) {
			return entries;
		}
		const content = fs.existsSync(envFilePath) ? fs.readFileSync(envFilePath, 'utf8') : '';
		fs.mkdirSync(path.dirname(envFilePath), { recursive: true });
		writeOwnerOnly(envFilePath, setEnvFileEntries(content, changed));
		return { ...entries, ...changed };
	};

	// The ports of the local stack: the env file's until a start checks them, then the ones that start picked.
	let localPorts: LocalPorts = configuredLocalPorts(envEntries());

	const createServices = async (): Promise<boolean> => {
		// Nothing to check ports for when this install cannot run the services at all.
		if (!resolveServiceLaunch('api', layout, layoutIo, { nodeExecPath: process.execPath, ports: localPorts })) {
			console.error(
				'[ever-works-desktop] Cannot start the local stack: no runtime payload and no monorepo checkout.'
			);
			return false;
		}
		// The wizard writes the generated secrets; an env file from an older version (or written by hand) may lack
		// them, and both services refuse to start without them. Add the missing ones, never replace present ones.
		let env = envEntries();
		env = persistEnvEntries(env, missingSecretEntries(env));

		// A configured port somebody else holds (a developer's own dev server on 3000) moves to the next free one,
		// and every consumer gets the result: the env file, both processes, the window URL and its allow-list.
		const configured = configuredLocalPorts(env);
		const picked = await pickLocalPorts(configured, {
			probe: (port) => probeLoopbackPort(port),
			ephemeralPort: ephemeralLoopbackPort
		});
		localPorts = picked.ports;
		env = persistEnvEntries(env, localStackEnvEntries(localPorts, env));
		refreshAllowedOrigins();

		const launchOptions = { nodeExecPath: process.execPath, ports: localPorts };
		const api = resolveServiceLaunch('api', layout, layoutIo, launchOptions);
		const web = resolveServiceLaunch('web', layout, layoutIo, launchOptions);
		if (!api || !web) {
			return false;
		}
		manager.create({
			id: 'api',
			command: api.command,
			args: api.args,
			cwd: api.cwd,
			// The embedded API reports its anonymous usage statistics as a desktop
			// installation (the operator's own env file can still say otherwise).
			env: { EVER_INSTALL_SOURCE: 'desktop', ...env, ...api.env },
			url: apiUrl(localPorts),
			shell: api.shell,
			readyPattern: /Nest application successfully started|listening/i
		});
		manager.create({
			id: 'web',
			command: web.command,
			args: web.args,
			cwd: web.cwd,
			env: { ...env, ...web.env },
			url: webAppUrl(localPorts),
			shell: web.shell,
			readyPattern: /ready|started server|compiled/i
		});
		for (const service of manager.all()) {
			service.onStatusChange(() => {
				mainWindow?.webContents.send(IpcChannels.statusEvent, manager.statuses());
			});
			service.onLog((entry) => {
				mainWindow?.webContents.send(IpcChannels.logEvent, entry);
			});
		}
		for (const move of picked.moved) {
			const line = `port ${move.from} is in use on this machine; listening on ${move.to} instead`;
			console.warn(`[ever-works-desktop] ${move.service}: ${line}`);
			manager.get(move.service)?.logSystem(line);
		}
		return true;
	};

	// Services that run keep their ports. Once all are stopped (or failed), the next start checks the ports again
	// and replaces them: somebody may hold a port now, or have let go of the configured one. One creation at a
	// time: a second start while the ports are being checked waits for the first.
	let creating: Promise<boolean> | undefined;
	const ensureServices = (): Promise<boolean> => {
		const idle = (state: string): boolean => state === 'stopped' || state === 'failed';
		if (manager.statuses().some((status) => !idle(status.state))) {
			return Promise.resolve(true);
		}
		creating ??= createServices().finally(() => {
			creating = undefined;
		});
		return creating;
	};

	const startServices = async (): Promise<void> => {
		if (config.mode === 'remote-client') {
			// Client mode supervises nothing — the platform runs elsewhere.
			return;
		}
		let ready: boolean;
		try {
			ready = await ensureServices();
		} catch (error) {
			console.error(`[ever-works-desktop] Cannot start the local stack: ${(error as Error).message}`);
			return;
		}
		if (!ready) {
			return;
		}
		manager.startAll();
		// Flip per-service health flags as the local endpoints come up.
		void waitForHealthy(apiHealthUrl(localPorts), { fetchFn: (url) => fetch(url) }).then((healthy) => {
			manager.get('api')?.setHealthy(healthy);
		});
		void waitForHealthy(webAppUrl(localPorts), { fetchFn: (url) => fetch(url) }).then((healthy) => {
			manager.get('web')?.setHealthy(healthy);
		});
	};

	const stopServices = async (): Promise<void> => {
		await manager.stopAll();
	};

	/** The URL the main window shows once setup is done. */
	const appUrl = (): string =>
		config.mode === 'remote-client' && config.remote ? config.remote.webUrl : webAppUrl(localPorts);

	// Keep navigation inside the app: the local wizard bundle plus whichever
	// instance this install targets — the two local service origins in
	// local-stack mode (on the ports the last start picked), or the remote
	// instance's origins in client mode. Everything else opens in the OS browser.
	let allowedOrigins = new Set<string>();

	function refreshAllowedOrigins(): void {
		allowedOrigins = new Set(
			allowedOriginsFor(config.mode === 'remote-client' ? config.remote : undefined, localOrigins(localPorts))
		);
	}

	refreshAllowedOrigins();

	// -----------------------------------------------------------------------
	// IPC surface (the wizard/status renderer talks to this via the preload)
	// -----------------------------------------------------------------------

	ipcMain.handle(IpcChannels.checkPrereqs, () =>
		checkPrerequisites(commandRunner, { requireHostToolchain: layout.requiresHostToolchain })
	);
	ipcMain.handle(IpcChannels.listRuntimes, () => JOB_RUNTIMES);
	ipcMain.handle(IpcChannels.detectDocker, () => detectDocker(runtimeSetupIo));
	ipcMain.handle(IpcChannels.getRuntimeLayout, () => toLayoutSummary(layout));
	ipcMain.handle(IpcChannels.applyRuntime, async (_event, selection: RuntimeSelection) => {
		const result = await applyRuntimeSelection(runtimeSetupIo, {
			selection,
			envFilePath,
			// Only used as the cwd for `docker compose -f docker-compose.infra.yml`,
			// which is a repo-checkout affordance; bundled installs default to the
			// embedded SQLite database and never take that path.
			repoRoot: layout.repoRoot ?? layout.bundleRoot ?? app.getAppPath(),
			sqliteDbPath
		});
		config = { ...config, selection, envFilePath };
		saveConfig(configPath, config);
		return { envFilePath: result.envFilePath, keys: Object.keys(result.entries) };
	});
	ipcMain.handle(IpcChannels.setMode, (_event, mode: DesktopMode) => {
		config = { ...config, mode };
		saveConfig(configPath, config);
		refreshAllowedOrigins();
		return config;
	});
	ipcMain.handle(IpcChannels.testRemote, async (_event, input: RemoteConnectionInput) => {
		const resolution = resolveRemoteConnection(input);
		if (!resolution.ok) {
			return { ok: false, message: resolution.errors.join(' ') };
		}
		return probeRemote(resolution.connection, (url) => fetch(url));
	});
	ipcMain.handle(IpcChannels.saveRemote, (_event, input: RemoteConnectionInput) => {
		const resolution = resolveRemoteConnection(input);
		if (!resolution.ok) {
			throw new Error(resolution.errors.join(' '));
		}
		config = { ...config, mode: 'remote-client', remote: resolution.connection };
		saveConfig(configPath, config);
		refreshAllowedOrigins();
		return resolution.connection;
	});
	ipcMain.handle(IpcChannels.completeWizard, () => {
		config = { ...config, wizardCompleted: true };
		saveConfig(configPath, config);
	});
	ipcMain.handle(IpcChannels.getConfig, () => config);
	ipcMain.handle(IpcChannels.startServices, () => startServices());
	ipcMain.handle(IpcChannels.stopServices, () => stopServices());
	ipcMain.handle(IpcChannels.restartService, (_event, id: ServiceId) => manager.get(id)?.restart());
	ipcMain.handle(IpcChannels.getStatus, () => manager.statuses());
	ipcMain.handle(IpcChannels.getLogs, (_event, id: ServiceId) => manager.get(id)?.logs.toArray() ?? []);
	ipcMain.handle(IpcChannels.openWebApp, () => {
		void mainWindow?.loadURL(appUrl());
	});

	// -----------------------------------------------------------------------
	// Window & tray
	// -----------------------------------------------------------------------

	const window = new BrowserWindow({
		width: 1280,
		height: 840,
		show: false,
		autoHideMenuBar: true,
		webPreferences: {
			// Secure defaults: isolated world, no Node in the renderer,
			// sandboxed preload exposing only the minimal typed bridge.
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			preload: path.join(__dirname, 'preload.js')
		}
	});
	mainWindow = window;

	window.webContents.setWindowOpenHandler(({ url }) => {
		void shell.openExternal(url);
		return { action: 'deny' };
	});
	window.webContents.on('will-navigate', (event, url) => {
		if (url.startsWith('file:')) {
			return;
		}
		try {
			if (!allowedOrigins.has(new URL(url).origin)) {
				event.preventDefault();
				void shell.openExternal(url);
			}
		} catch {
			event.preventDefault();
		}
	});

	const devServerUrl = process.env.VITE_DEV_SERVER_URL;
	if (devServerUrl) {
		void window.loadURL(devServerUrl);
	} else {
		void window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
	}
	window.once('ready-to-show', () => window.show());
	window.on('close', (event) => {
		// Minimize-to-tray behavior: closing the window keeps services alive.
		if (!quitting) {
			event.preventDefault();
			window.hide();
		}
	});

	let updates: AutoUpdates | undefined;
	// electron-updater starts the installer (or, for an AppImage, the new app) BEFORE it quits this one, so `before-quit`
	// would stop the services too late: the Windows installer kills whatever still runs from the install directory, and a
	// new AppImage loses the single-instance lock to this one. So the services stop first. `quitting` is set so the
	// window's close handler lets the app quit instead of hiding it to the tray.
	const installUpdate = async (): Promise<void> => {
		quitting = true;
		await stopServices().catch((error: unknown) => {
			console.error('[ever-works-desktop] updater: stopping services:', error);
		});
		updates?.installNow();
	};

	const trayController = createTray({
		onShow: () => {
			window.show();
			window.focus();
		},
		onStartServices: () => void startServices(),
		onStopServices: () => void stopServices(),
		onInstallUpdate: () => void installUpdate(),
		onQuit: () => {
			quitting = true;
			app.quit();
		}
	});

	if (
		shouldRunUpdater({
			isPackaged: app.isPackaged,
			platform: process.platform,
			repoRootOverride: process.env.EVER_WORKS_REPO_ROOT,
			appImagePath: process.env.APPIMAGE
		})
	) {
		updates = startAutoUpdates({
			onUpdateReady: (version) => {
				trayController.showUpdateReady(version);
				const options: MessageBoxOptions = {
					// Without a title, Windows shows the package name (`ever-works-desktop`) in the dialog's title bar.
					title: 'Ever Works Desktop',
					type: 'info',
					buttons: ['Restart now', 'Later'],
					defaultId: 0,
					cancelId: 1,
					message: `Ever Works Desktop ${version} is ready`,
					detail: 'Restart now to install it, or it installs the next time you quit the app.'
				};
				// A window hidden to the tray would hide its dialog with it (an invisible sheet on macOS).
				const shown = window.isVisible()
					? dialog.showMessageBox(window, options)
					: dialog.showMessageBox(options);
				void shown.then(({ response }) => {
					if (response === 0) void installUpdate();
				});
			}
		});
	}

	app.on('before-quit', (event) => {
		quitting = true;
		if (manager.statuses().some((status) => status.state !== 'stopped' && status.state !== 'failed')) {
			event.preventDefault();
			void stopServices().then(() => app.quit());
		}
	});
}
