import { compareFleetNodeVersions } from './fleet-node.types.js';

/**
 * Capability tag a node advertises when its owner allows node-run shell
 * commands (`ever-works-node policy --allow-shell-commands on`, control 18):
 * the setup phase, command steps and acceptance checks of an `agent-task`.
 * It comes from the machine's own policy, so a hand-edited tag set can
 * neither add nor remove it.
 */
export const FLEET_SHELL_COMMANDS_CAPABILITY = 'shell-commands';

/**
 * The first daemon release that reports {@link FLEET_SHELL_COMMANDS_CAPABILITY}.
 * Below it the platform cannot tell what the machine decided: a daemon
 * before 0.2.6 has no policy and runs every command, one from 0.2.6 refuses
 * them unless its owner allowed them, and neither says which.
 */
export const FLEET_SHELL_COMMANDS_CAPABILITY_MIN_NODE_VERSION = '0.2.17';

/** How an owner allows shell commands on one machine, quoted wherever a job waits or relocates for want of them. */
export const FLEET_SHELL_COMMANDS_POLICY_HINT =
	'The machine owner can allow them with `ever-works-node policy --allow-shell-commands on`, then restart the node.';

/**
 * True when this daemon reports its shell-command policy as a tag, so the
 * tag's absence means "refused". An absent or unparseable version counts as
 * an older daemon, the same fail-open reading the version floor applies.
 */
export function fleetNodeReportsShellCommandsPolicy(version: unknown): boolean {
	const order = compareFleetNodeVersions(version, FLEET_SHELL_COMMANDS_CAPABILITY_MIN_NODE_VERSION);
	return order === 0 || order === 1;
}

/**
 * The tags a node is matched against a job's requirements by: what it
 * advertises, plus {@link FLEET_SHELL_COMMANDS_CAPABILITY} for a daemon too
 * old to report it. Such a node keeps the routing it had before the tag
 * existed; the node itself still refuses what its policy refuses.
 */
export function fleetNodeMatchingCapabilities(
	capabilities: readonly string[] | null | undefined,
	version: unknown
): string[] {
	const tags = Array.isArray(capabilities) ? [...capabilities] : [];
	if (tags.includes(FLEET_SHELL_COMMANDS_CAPABILITY)) return tags;
	if (!fleetNodeReportsShellCommandsPolicy(version)) tags.push(FLEET_SHELL_COMMANDS_CAPABILITY);
	return tags;
}
