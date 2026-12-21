import type {
	DesktopExecutionPolicyOutcome,
	DesktopExecutionPolicySwitch,
	DesktopExecutionPolicyView
} from '../shared/ipc-contract';

/** Control 18 — the local execution policy switches in the order the status window shows them. */
export const EXECUTION_POLICY_CHOICES: ReadonlyArray<{
	key: DesktopExecutionPolicySwitch;
	label: string;
	hint: string;
}> = [
	{
		key: 'allowShellCommands',
		label: 'Run shell commands from jobs',
		hint: 'setup, command steps and acceptance checks; off by default'
	},
	{
		key: 'allowSkipPermissions',
		label: 'Let jobs turn off the model CLI permission checks',
		hint: 'skip-permissions; off by default'
	},
	{
		key: 'restrictedMode',
		label: 'Start Claude Code in restricted mode',
		hint: 'no shell tools, no settings files; on by default'
	}
];

/** The change that flips one switch. Only that switch is sent, so the others stay as stored. */
export function executionPolicyToggle(
	policy: DesktopExecutionPolicyView,
	key: DesktopExecutionPolicySwitch
): Partial<DesktopExecutionPolicyView> {
	const change: Partial<DesktopExecutionPolicyView> = {};
	change[key] = !policy[key];
	return change;
}

/**
 * The switches to show after an answer. A refused change saved nothing, so the window keeps what it
 * showed; a config that could not be read must not turn into the defaults on screen.
 */
export function executionPolicyAfterOutcome(
	shown: DesktopExecutionPolicyView,
	outcome: DesktopExecutionPolicyOutcome
): DesktopExecutionPolicyView {
	if (!outcome.ok) {
		return shown;
	}
	return outcome.policy;
}
