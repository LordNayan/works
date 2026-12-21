import {
	applyExecutionPolicyChange,
	describeExecutionPolicy,
	executionPolicyChangeNotices,
	resolveNodeExecutionPolicy,
	type NodeConfig
} from 'ever-works-node';
import {
	IpcChannels,
	type DesktopExecutionPolicyOutcome,
	type DesktopExecutionPolicySwitch,
	type DesktopExecutionPolicyView
} from '../shared/ipc-contract';

/**
 * Control 18 — the desktop app's side of `ever-works-node policy`. The policy lives in
 * `node-config.json` like the command line's, is read and written through the node's own config
 * store, keeps the command line's defaults and logs the same summary and warnings. The node reads
 * it when its runtime starts, so the caller reconnects after a saved change.
 */

/** The switches the status window may change; the platform MCP bridge stays with the command line. */
export const DESKTOP_EXECUTION_POLICY_SWITCHES: readonly DesktopExecutionPolicySwitch[] = [
	'allowSkipPermissions',
	'allowShellCommands',
	'restrictedMode'
];

/** The window's view of the stored policy, with the command line's defaults when none is stored. */
export function toExecutionPolicyView(config: Pick<NodeConfig, 'executionPolicy'> | null): DesktopExecutionPolicyView {
	const policy = resolveNodeExecutionPolicy(config?.executionPolicy);
	return {
		allowSkipPermissions: policy.allowSkipPermissions,
		allowShellCommands: policy.allowShellCommands,
		restrictedMode: policy.restrictedMode
	};
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null) {
		return false;
	}
	return !Array.isArray(value);
}

/** The renderer is not a trust boundary: only a literal boolean for a switch the window offers is kept. */
export function normalizeExecutionPolicyChange(value: unknown): Partial<DesktopExecutionPolicyView> {
	if (!isPlainRecord(value)) {
		return {};
	}
	const change: Partial<DesktopExecutionPolicyView> = {};
	for (const key of DESKTOP_EXECUTION_POLICY_SWITCHES) {
		const requested = value[key];
		if (typeof requested === 'boolean') {
			change[key] = requested;
		}
	}
	return change;
}

/** Where the policy is read and saved: the node config file, through the node's config store. */
export interface ExecutionPolicyStore {
	/** The config as it is on disk now; null when this machine is not enrolled. */
	load(): Promise<NodeConfig | null>;
	save(config: NodeConfig): Promise<void>;
	logger: { info(message: string): void; warn(message: string): void };
}

export interface ExecutionPolicyChangeResult {
	outcome: DesktopExecutionPolicyOutcome;
	/** The config that was saved, or null when nothing was written. */
	saved: NodeConfig | null;
}

function refused(config: NodeConfig | null, error: string): ExecutionPolicyChangeResult {
	return { outcome: { ok: false, policy: toExecutionPolicyView(config), notices: [], error }, saved: null };
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}
	return String(error);
}

/**
 * Apply a change asked for by the status window. The config is read again first, so a change made
 * meanwhile from the command line is kept, then only the switches named are replaced.
 */
export async function changeExecutionPolicy(
	store: ExecutionPolicyStore,
	request: unknown
): Promise<ExecutionPolicyChangeResult> {
	const change = normalizeExecutionPolicyChange(request);
	let current: NodeConfig | null;
	try {
		current = await store.load();
	} catch (error) {
		store.logger.warn(`Could not read the execution policy: ${errorMessage(error)}`);
		return refused(
			null,
			'The node configuration could not be read, so nothing changed. The log below says why; try again.'
		);
	}
	if (!current) {
		return refused(null, 'Enroll this machine before changing its execution policy.');
	}
	const stored = resolveNodeExecutionPolicy(current.executionPolicy);
	if (Object.keys(change).length === 0) {
		return { outcome: { ok: true, policy: toExecutionPolicyView(current), notices: [] }, saved: null };
	}
	const next = applyExecutionPolicyChange(stored, change);
	const updated: NodeConfig = { ...current, executionPolicy: next };
	try {
		await store.save(updated);
	} catch (error) {
		store.logger.warn(`Could not save the execution policy: ${errorMessage(error)}`);
		return refused(
			current,
			'The execution policy could not be saved, so nothing changed. The log below says why; try again.'
		);
	}
	const notices = executionPolicyChangeNotices(next);
	store.logger.info(`Execution policy: ${describeExecutionPolicy(next)}`);
	for (const notice of notices) {
		store.logger.warn(notice);
	}
	return { outcome: { ok: true, policy: toExecutionPolicyView(updated), notices }, saved: updated };
}

/** What the main process does with a saved change: keep the config and restart a running node. */
export interface ExecutionPolicyRuntime {
	/** Keep the saved config as the one the next start uses. */
	keep(config: NodeConfig): void;
	/** Whether the node runs now, so the change only applies after a restart. */
	isRunning(): boolean;
	/** Stop the running node, letting work in flight report, then start it again. */
	restart(): Promise<void>;
}

/** Added to the outcome when the change is saved but the running node did not restart. */
export const EXECUTION_POLICY_RESTART_FAILED_NOTICE =
	'The change is saved, but the node could not restart to apply it. Use Disconnect, then Connect.';

async function applyExecutionPolicyChangeRequest(
	store: ExecutionPolicyStore,
	runtime: ExecutionPolicyRuntime,
	request: unknown
): Promise<DesktopExecutionPolicyOutcome> {
	const result = await changeExecutionPolicy(store, request);
	if (!result.saved) {
		return result.outcome;
	}
	runtime.keep(result.saved);
	if (!runtime.isRunning()) {
		return result.outcome;
	}
	try {
		await runtime.restart();
	} catch (error) {
		store.logger.warn(`The node could not restart to apply the execution policy: ${errorMessage(error)}`);
		return { ...result.outcome, notices: [...result.outcome.notices, EXECUTION_POLICY_RESTART_FAILED_NOTICE] };
	}
	return result.outcome;
}

/**
 * The handler for the window's change requests. They run one after another, so two requests
 * never read the same config and save over each other, and never restart the node together.
 */
export function createExecutionPolicyChanger(
	store: ExecutionPolicyStore,
	runtime: ExecutionPolicyRuntime
): (request: unknown) => Promise<DesktopExecutionPolicyOutcome> {
	let previous: Promise<unknown> = Promise.resolve();
	return (request) => {
		const next = previous.then(() => applyExecutionPolicyChangeRequest(store, runtime, request));
		previous = next.catch(() => undefined);
		return next;
	};
}

/** The part of Electron's `ipcMain` this module needs, so the wiring is testable without Electron. */
export interface IpcHandleRegistry {
	handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
}

/** Answer the two policy channels; the payload of a change reaches `set` as sent and is checked there. */
export function registerExecutionPolicyIpc(
	ipc: IpcHandleRegistry,
	handlers: {
		get(): DesktopExecutionPolicyView;
		set(request: unknown): Promise<DesktopExecutionPolicyOutcome>;
	}
): void {
	ipc.handle(IpcChannels.getExecutionPolicy, () => handlers.get());
	ipc.handle(IpcChannels.setExecutionPolicy, (_event, request) => handlers.set(request));
}
