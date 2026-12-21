import type { PrereqCheckResult } from '../shared/ipc-contract';

/** Minimal command abstraction so prerequisite checks are unit-testable. */
export interface CommandRunner {
	run(command: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }>;
}

/** Node.js major version the platform supports (root package.json engines). */
export const SUPPORTED_NODE_MAJOR = 26;

/**
 * The oldest Node.js major the wizard lets through. A source checkout passed
 * on it before the platform moved to 26, so it still passes, with a warning.
 */
export const MIN_NODE_MAJOR = 22;

/** Extract the first semver-looking token from tool output (`v22.11.0`, `Docker version 27.4.0, build ...`). */
export function parseVersion(raw: string): string | undefined {
	const match = raw.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
	return match ? match[0] : undefined;
}

export function nodeVersionSatisfies(version: string | undefined, minMajor: number = MIN_NODE_MAJOR): boolean {
	if (!version) {
		return false;
	}
	const major = Number.parseInt(version.split('.')[0] ?? '', 10);
	return Number.isFinite(major) && major >= minMajor;
}

async function probe(
	runner: CommandRunner,
	command: string,
	args: string[]
): Promise<{ found: boolean; version?: string }> {
	try {
		const result = await runner.run(command, args);
		if (result.code !== 0) {
			return { found: false };
		}
		return { found: true, version: parseVersion(`${result.stdout} ${result.stderr}`) };
	} catch {
		return { found: false };
	}
}

export interface PrereqCheckOptions {
	/**
	 * Whether the local stack will be run from a monorepo checkout, which needs
	 * Node.js + pnpm on PATH. Installs that ship a bundled runtime payload run
	 * the services on the app's own embedded Node.js, so both tools become
	 * informational rather than blocking. Defaults to `true` (repo layout).
	 */
	requireHostToolchain?: boolean;
}

function nodeMessage(
	node: { found: boolean; version?: string },
	nodeFound: boolean,
	requireHostToolchain: boolean,
	bundledNote: string
): string | undefined {
	if (!requireHostToolchain) {
		return bundledNote;
	}
	if (!node.found) {
		return 'Node.js was not found on PATH';
	}
	if (!nodeFound) {
		return `Node.js ${node.version ?? '?'} found but >= ${MIN_NODE_MAJOR} is required (the platform supports ${SUPPORTED_NODE_MAJOR} or later)`;
	}
	return undefined;
}

function nodeWarning(node: { found: boolean; version?: string }, requireHostToolchain: boolean): string | undefined {
	const supported = nodeVersionSatisfies(node.version, SUPPORTED_NODE_MAJOR);
	if (!requireHostToolchain) {
		return undefined;
	}
	if (!node.found) {
		return undefined;
	}
	if (supported) {
		return undefined;
	}
	if (!nodeVersionSatisfies(node.version)) {
		return undefined;
	}
	return `The platform supports Node.js ${SUPPORTED_NODE_MAJOR} or later: ${node.version} may fail to start it.`;
}

/**
 * Check the wizard prerequisites: Node.js (26 or later, 22 to 25 with a warning) and pnpm are required to run
 * the platform from a source checkout; Docker is optional and only gates the
 * docker-compose infra choice. With a bundled runtime payload the toolchain
 * checks are reported but not required — see {@link PrereqCheckOptions}.
 */
export async function checkPrerequisites(
	runner: CommandRunner,
	options: PrereqCheckOptions = {}
): Promise<PrereqCheckResult[]> {
	const requireHostToolchain = options.requireHostToolchain ?? true;
	const [node, pnpm, docker] = await Promise.all([
		probe(runner, 'node', ['--version']),
		probe(runner, 'pnpm', ['--version']),
		probe(runner, 'docker', ['--version'])
	]);

	const nodeFound = node.found && nodeVersionSatisfies(node.version);
	// With a bundled runtime the app supplies its own Node.js, so the host
	// toolchain never blocks: report it, mark it satisfied, explain why.
	const nodeOk = requireHostToolchain ? nodeFound : true;
	const pnpmOk = requireHostToolchain ? pnpm.found : true;
	const bundledNote = 'not needed — this install runs the bundled platform runtime';
	let nodeLabel = `Node.js >= ${SUPPORTED_NODE_MAJOR}`;
	if (!requireHostToolchain) {
		nodeLabel = `${nodeLabel} (optional)`;
	}

	return [
		{
			id: 'node',
			label: nodeLabel,
			required: requireHostToolchain,
			found: node.found,
			version: node.version,
			ok: nodeOk,
			message: nodeMessage(node, nodeFound, requireHostToolchain, bundledNote),
			warning: nodeWarning(node, requireHostToolchain)
		},
		{
			id: 'pnpm',
			label: requireHostToolchain ? 'pnpm' : 'pnpm (optional)',
			required: requireHostToolchain,
			found: pnpm.found,
			version: pnpm.version,
			ok: pnpmOk,
			message: !requireHostToolchain
				? bundledNote
				: pnpm.found
					? undefined
					: 'pnpm was not found on PATH (npm install -g pnpm)'
		},
		{
			id: 'docker',
			label: 'Docker (optional)',
			required: false,
			found: docker.found,
			version: docker.version,
			ok: docker.found,
			message: docker.found ? undefined : 'Docker not found — docker-compose infra will be unavailable'
		}
	];
}

/** True when every required prerequisite passed. */
export function requiredPrereqsOk(results: PrereqCheckResult[] | undefined): boolean {
	if (!results || results.length === 0) {
		return false;
	}
	return results.filter((result) => result.required).every((result) => result.ok);
}
