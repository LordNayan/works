import { describe, expect, it } from 'vitest';
import { applyExecutionPolicyChange, describeExecutionPolicy, executionPolicyChangeNotices } from './execution-policy';
import { DEFAULT_NODE_EXECUTION_POLICY } from './types';

/**
 * Control 18 — the words and the merge every shell uses when the machine
 * owner looks at or changes the local execution policy: the CLI's `policy`
 * command and the desktop app's settings show the same summary and the same
 * warnings.
 */
describe('execution policy summary and change', () => {
	it('describes the defaults the way `ever-works-node policy` always printed them', () => {
		expect(describeExecutionPolicy(DEFAULT_NODE_EXECUTION_POLICY)).toBe(
			'skip-permissions refused, node-run shell commands refused, Claude Code restricted mode on, ' +
				'platform MCP bridge allowed'
		);
		expect(executionPolicyChangeNotices(DEFAULT_NODE_EXECUTION_POLICY)).toEqual([]);
	});

	it('changes only the switches named, and keeps the others', () => {
		const next = applyExecutionPolicyChange(
			{ ...DEFAULT_NODE_EXECUTION_POLICY, allowMcpBridge: false },
			{ allowShellCommands: true, restrictedMode: undefined }
		);
		expect(next).toEqual({
			allowSkipPermissions: false,
			allowShellCommands: true,
			restrictedMode: true,
			allowMcpBridge: false
		});
	});

	it('warns for each escalation and notes each protection turned off, in a fixed order', () => {
		const notices = executionPolicyChangeNotices({
			allowSkipPermissions: true,
			allowShellCommands: true,
			restrictedMode: false,
			allowMcpBridge: false
		});
		expect(notices).toHaveLength(4);
		expect(notices[0]).toMatch(/^WARNING: jobs may now run the model CLI with its permission checks OFF/);
		expect(notices[1]).toMatch(/^WARNING: jobs may now make this node run shell commands/);
		expect(notices[2]).toMatch(/^Note: Claude Code restricted mode is OFF/);
		expect(notices[3]).toMatch(/^Note: the platform MCP bridge is OFF/);
	});
});
