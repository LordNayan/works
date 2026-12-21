import { describe, expect, it } from 'vitest';

import * as fleet from '../index.js';
import { nodeSatisfiesCapabilities } from '../fleet-jobs.types.js';
import {
	FLEET_SHELL_COMMANDS_CAPABILITY,
	FLEET_SHELL_COMMANDS_CAPABILITY_MIN_NODE_VERSION,
	FLEET_SHELL_COMMANDS_POLICY_HINT,
	fleetNodeMatchingCapabilities,
	fleetNodeReportsShellCommandsPolicy
} from '../fleet-shell-commands.types.js';

const COMMAND_JOB = ['git-push', FLEET_SHELL_COMMANDS_CAPABILITY];

describe('shell-commands capability tag', () => {
	it('is reached through the fleet barrel', () => {
		expect(fleet.FLEET_SHELL_COMMANDS_CAPABILITY).toBe('shell-commands');
		expect(fleet.fleetNodeMatchingCapabilities).toBe(fleetNodeMatchingCapabilities);
		expect(fleet.fleetNodeReportsShellCommandsPolicy).toBe(fleetNodeReportsShellCommandsPolicy);
		expect(fleet.FLEET_SHELL_COMMANDS_POLICY_HINT).toBe(FLEET_SHELL_COMMANDS_POLICY_HINT);
	});

	it('names the policy switch the owner turns on', () => {
		expect(FLEET_SHELL_COMMANDS_POLICY_HINT).toContain('ever-works-node policy --allow-shell-commands on');
	});

	it('is reported from the first release that carries it on', () => {
		expect(fleetNodeReportsShellCommandsPolicy(FLEET_SHELL_COMMANDS_CAPABILITY_MIN_NODE_VERSION)).toBe(true);
		expect(fleetNodeReportsShellCommandsPolicy('0.3.0')).toBe(true);
		expect(fleetNodeReportsShellCommandsPolicy('v1.0.0')).toBe(true);
		expect(fleetNodeReportsShellCommandsPolicy('0.2.16')).toBe(false);
		expect(fleetNodeReportsShellCommandsPolicy('0.2.5')).toBe(false);
		expect(fleetNodeReportsShellCommandsPolicy('0.2.17-rc.1')).toBe(false);
	});

	it('reads an absent or unparseable version as an older daemon', () => {
		expect(fleetNodeReportsShellCommandsPolicy(null)).toBe(false);
		expect(fleetNodeReportsShellCommandsPolicy(undefined)).toBe(false);
		expect(fleetNodeReportsShellCommandsPolicy('dev')).toBe(false);
	});

	it('keeps a refusing node that reports the policy away from a command job', () => {
		const tags = fleetNodeMatchingCapabilities(['git', 'git-push'], '0.2.17');
		expect(tags).toEqual(['git', 'git-push']);
		expect(nodeSatisfiesCapabilities(tags, COMMAND_JOB)).toBe(false);
		expect(nodeSatisfiesCapabilities(tags, ['git-push'])).toBe(true);
	});

	it('matches a node that allows shell commands', () => {
		const tags = fleetNodeMatchingCapabilities(['git-push', FLEET_SHELL_COMMANDS_CAPABILITY], '0.2.17');
		expect(tags).toEqual(['git-push', FLEET_SHELL_COMMANDS_CAPABILITY]);
		expect(nodeSatisfiesCapabilities(tags, COMMAND_JOB)).toBe(true);
	});

	it('keeps the routing a daemon too old to report the tag had before it existed', () => {
		for (const version of ['0.2.5', '0.2.16', null, 'not-a-version']) {
			const tags = fleetNodeMatchingCapabilities(['git-push'], version);
			expect(nodeSatisfiesCapabilities(tags, COMMAND_JOB)).toBe(true);
		}
	});

	it('never adds the tag twice and copies the input', () => {
		const advertised = ['git-push', FLEET_SHELL_COMMANDS_CAPABILITY];
		const tags = fleetNodeMatchingCapabilities(advertised, '0.2.5');
		expect(tags).toEqual(advertised);
		expect(tags).not.toBe(advertised);
		expect(fleetNodeMatchingCapabilities(null, '0.2.17')).toEqual([]);
	});
});
