import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import {
	DEFAULT_NODE_EXECUTION_POLICY,
	clampResourceLimits,
	loadConfig,
	saveConfig,
	type ConfigFileSystem,
	type NodeConfig
} from 'ever-works-node';
import { IpcChannels } from '../shared/ipc-contract';
import {
	EXECUTION_POLICY_RESTART_FAILED_NOTICE,
	changeExecutionPolicy,
	createExecutionPolicyChanger,
	normalizeExecutionPolicyChange,
	registerExecutionPolicyIpc,
	toExecutionPolicyView,
	type ExecutionPolicyStore
} from './execution-policy';

/**
 * Control 18 — the desktop app's execution policy settings: the command line's defaults, the
 * command line's config file handling and warnings, and a main process that keeps only what the
 * window may change.
 */

const CONFIG_PATH = '/u/node-config.json';

function enrolledConfig(overrides: Partial<NodeConfig> = {}): NodeConfig {
	return {
		apiUrl: 'https://api.example.com',
		nodeId: '11111111-2222-4333-8444-555555555555',
		secret: 'test-node-credential',
		kind: 'desktop-node',
		capabilities: ['os:linux'],
		name: 'desk-01',
		heartbeatIntervalMs: 60_000,
		enrolledAt: '2026-12-01T10:00:00.000Z',
		paused: false,
		secretStorage: 'file',
		limits: clampResourceLimits(undefined),
		...overrides
	};
}

/** The node's own config store over an in-memory file, exactly as `main.ts` binds it. */
function configStore(initial: NodeConfig | null) {
	const files = new Map<string, string>();
	const fs: ConfigFileSystem = {
		readFile: async (filePath) => files.get(filePath) ?? null,
		writeFile: async (filePath, content) => {
			files.set(filePath, content);
		},
		mkdir: async () => undefined,
		chmod: async () => undefined,
		dirname: (filePath) => filePath.replace(/[\\/][^\\/]*$/, '')
	};
	const logger = { info: vi.fn(), warn: vi.fn() };
	const store: ExecutionPolicyStore = {
		load: () => loadConfig(fs, CONFIG_PATH),
		save: (next) => saveConfig(fs, CONFIG_PATH, next, { platform: 'linux' }),
		logger
	};
	const seed = initial ? saveConfig(fs, CONFIG_PATH, initial, { platform: 'linux' }) : Promise.resolve();
	const stored = () => JSON.parse(files.get(CONFIG_PATH) ?? '{}') as NodeConfig;
	return { fs, store, logger, seed, stored };
}

describe('desktop execution policy', () => {
	it('shows the command line defaults for a config that never set a policy', () => {
		expect(toExecutionPolicyView(null)).toEqual({
			allowSkipPermissions: DEFAULT_NODE_EXECUTION_POLICY.allowSkipPermissions,
			allowShellCommands: DEFAULT_NODE_EXECUTION_POLICY.allowShellCommands,
			restrictedMode: DEFAULT_NODE_EXECUTION_POLICY.restrictedMode
		});
		expect(toExecutionPolicyView(enrolledConfig())).toEqual({
			allowSkipPermissions: false,
			allowShellCommands: false,
			restrictedMode: true
		});
	});

	it('keeps only a literal boolean for a switch the window offers', () => {
		expect(
			normalizeExecutionPolicyChange({
				allowShellCommands: 'true',
				allowSkipPermissions: 1,
				restrictedMode: false,
				allowMcpBridge: false,
				secret: 'x'
			})
		).toEqual({ restrictedMode: false });
		expect(normalizeExecutionPolicyChange(null)).toEqual({});
		expect(normalizeExecutionPolicyChange([true])).toEqual({});
		expect(normalizeExecutionPolicyChange('allowShellCommands')).toEqual({});
	});

	it('saves a change in the config file the way `ever-works-node policy` does, and logs its warning', async () => {
		const { store, logger, seed, stored } = configStore(enrolledConfig());
		await seed;

		const result = await changeExecutionPolicy(store, { allowShellCommands: true });

		expect(result.outcome).toEqual({
			ok: true,
			policy: { allowSkipPermissions: false, allowShellCommands: true, restrictedMode: true },
			notices: [expect.stringMatching(/^WARNING: jobs may now make this node run shell commands/)]
		});
		expect(stored().executionPolicy).toEqual({
			allowSkipPermissions: false,
			allowShellCommands: true,
			restrictedMode: true,
			allowMcpBridge: true
		});
		expect(stored().nodeId).toBe('11111111-2222-4333-8444-555555555555');
		expect(result.saved?.executionPolicy?.allowShellCommands).toBe(true);
		expect(logger.info).toHaveBeenCalledWith(
			'Execution policy: skip-permissions refused, node-run shell commands ALLOWED, Claude Code restricted mode on, ' +
				'platform MCP bridge allowed'
		);
		expect(logger.warn).toHaveBeenCalledWith(result.outcome.notices[0]);
	});

	it('keeps what the command line changed meanwhile, the MCP bridge included', async () => {
		const { store, seed, stored } = configStore(
			enrolledConfig({
				executionPolicy: {
					allowSkipPermissions: true,
					allowShellCommands: false,
					restrictedMode: true,
					allowMcpBridge: false
				}
			})
		);
		await seed;

		const result = await changeExecutionPolicy(store, { restrictedMode: false, allowMcpBridge: true });

		expect(stored().executionPolicy).toEqual({
			allowSkipPermissions: true,
			allowShellCommands: false,
			restrictedMode: false,
			allowMcpBridge: false
		});
		expect(result.outcome.notices).toHaveLength(3);
	});

	it('writes nothing for a request that names no switch it may change', async () => {
		const { store, seed } = configStore(enrolledConfig());
		await seed;
		const save = vi.spyOn(store, 'save');

		const result = await changeExecutionPolicy(store, { allowMcpBridge: false });

		expect(result.saved).toBeNull();
		expect(result.outcome.ok).toBe(true);
		expect(save).not.toHaveBeenCalled();
	});

	it('refuses on a machine that is not enrolled, and says what to do', async () => {
		const { store } = configStore(null);

		const result = await changeExecutionPolicy(store, { allowShellCommands: true });

		expect(result.saved).toBeNull();
		expect(result.outcome).toMatchObject({ ok: false, error: expect.stringContaining('Enroll this machine') });
	});

	it('leaves the stored policy as it was when the save fails', async () => {
		const { store, seed, stored } = configStore(enrolledConfig());
		await seed;
		store.save = async () => {
			throw new Error('EACCES: permission denied');
		};

		const result = await changeExecutionPolicy(store, { allowShellCommands: true });

		expect(result.saved).toBeNull();
		expect(result.outcome).toMatchObject({
			ok: false,
			policy: { allowShellCommands: false },
			error: expect.stringMatching(/could not be saved, so nothing changed\. The log below says why; try again\./)
		});
		expect(stored().executionPolicy).toBeUndefined();
		expect(store.logger.warn).toHaveBeenCalledWith(
			'Could not save the execution policy: EACCES: permission denied'
		);
	});

	it('writes nothing and says what to do when the config cannot be read', async () => {
		const { store } = configStore(enrolledConfig());
		store.load = async () => {
			throw new Error('EBUSY: resource busy');
		};
		const save = vi.spyOn(store, 'save');

		const result = await changeExecutionPolicy(store, { allowShellCommands: true });

		expect(result.saved).toBeNull();
		expect(result.outcome.error).toMatch(
			/could not be read, so nothing changed\. The log below says why; try again\./
		);
		expect(save).not.toHaveBeenCalled();
		expect(store.logger.warn).toHaveBeenCalledWith('Could not read the execution policy: EBUSY: resource busy');
	});
});

describe('desktop execution policy changes from the window', () => {
	function runningNode(restart: () => Promise<void> = async () => undefined) {
		const kept: NodeConfig[] = [];
		let running = true;
		return {
			kept,
			stop: () => {
				running = false;
			},
			runtime: {
				keep: (config: NodeConfig) => kept.push(config),
				isRunning: () => running,
				restart: vi.fn(restart)
			}
		};
	}

	it('saves two changes sent together one after the other, so neither is lost', async () => {
		const { store, seed, stored } = configStore(enrolledConfig());
		await seed;
		const node = runningNode();
		const change = createExecutionPolicyChanger(store, node.runtime);

		const [first, second] = await Promise.all([
			change({ allowShellCommands: true }),
			change({ restrictedMode: false })
		]);

		expect(first.ok).toBe(true);
		expect(second.policy).toEqual({ allowSkipPermissions: false, allowShellCommands: true, restrictedMode: false });
		expect(stored().executionPolicy).toMatchObject({ allowShellCommands: true, restrictedMode: false });
		expect(node.runtime.restart).toHaveBeenCalledTimes(2);
		expect(node.kept.at(-1)?.executionPolicy).toMatchObject({ allowShellCommands: true, restrictedMode: false });
	});

	it('restarts a running node only after the change is saved, and not a stopped one', async () => {
		const { store, seed } = configStore(enrolledConfig());
		await seed;
		const node = runningNode();
		node.stop();
		const change = createExecutionPolicyChanger(store, node.runtime);

		const outcome = await change({ allowShellCommands: true });

		expect(outcome.ok).toBe(true);
		expect(node.kept).toHaveLength(1);
		expect(node.runtime.restart).not.toHaveBeenCalled();
	});

	it('reports a saved change as saved when the restart fails, and says how to apply it', async () => {
		const { store, seed, stored } = configStore(enrolledConfig());
		await seed;
		const node = runningNode(async () => {
			throw new Error('a lane did not stop');
		});
		const change = createExecutionPolicyChanger(store, node.runtime);

		const outcome = await change({ allowShellCommands: true });

		expect(outcome.ok).toBe(true);
		expect(outcome.notices.at(-1)).toBe(EXECUTION_POLICY_RESTART_FAILED_NOTICE);
		expect(stored().executionPolicy?.allowShellCommands).toBe(true);
		expect(store.logger.warn).toHaveBeenCalledWith(
			'The node could not restart to apply the execution policy: a lane did not stop'
		);
		const next = await change({ restrictedMode: false });
		expect(next.ok).toBe(true);
	});

	it('neither keeps nor restarts anything for a refused change', async () => {
		const { store } = configStore(null);
		const node = runningNode();
		const change = createExecutionPolicyChanger(store, node.runtime);

		const outcome = await change({ allowShellCommands: true });

		expect(outcome.ok).toBe(false);
		expect(node.kept).toHaveLength(0);
		expect(node.runtime.restart).not.toHaveBeenCalled();
	});
});

describe('desktop execution policy IPC', () => {
	it('answers the two channels and hands the raw request to the main-side check', async () => {
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
		const set = vi.fn(async () => ({
			ok: true,
			policy: { allowSkipPermissions: false, allowShellCommands: false, restrictedMode: true },
			notices: []
		}));
		registerExecutionPolicyIpc(
			{ handle: (channel, listener) => handlers.set(channel, listener) },
			{ get: () => toExecutionPolicyView(null), set }
		);

		expect([...handlers.keys()]).toEqual([IpcChannels.getExecutionPolicy, IpcChannels.setExecutionPolicy]);
		expect(handlers.get('policy:get')?.({})).toEqual({
			allowSkipPermissions: false,
			allowShellCommands: false,
			restrictedMode: true
		});
		const forged = { allowShellCommands: 'yes', allowMcpBridge: false };
		await handlers.get('policy:set')?.({}, forged);
		expect(set).toHaveBeenCalledWith(forged);
	});

	it('is bridged by the preload under the same channel names', async () => {
		const preload = await readFile(new URL('./preload.ts', import.meta.url), 'utf8');
		for (const channel of Object.values(IpcChannels)) {
			expect(preload).toContain(`'${channel}'`);
		}
	});
});
