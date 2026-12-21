import { useEffect, useState } from 'react';
import type {
	DesktopExecutionPolicyOutcome,
	DesktopExecutionPolicySwitch,
	DesktopExecutionPolicyView,
	DesktopNodeBridge
} from '../shared/ipc-contract';
import {
	EXECUTION_POLICY_CHOICES,
	executionPolicyAfterOutcome,
	executionPolicyToggle
} from './execution-policy-choices';

const SAVE_FAILED = 'The execution policy could not be saved, so nothing changed. Try again.';

/** Control 18 — what jobs may make this machine do, changed here and nowhere else. */
export function ExecutionPolicyPanel({ bridge }: { bridge: DesktopNodeBridge }) {
	const [policy, setPolicy] = useState<DesktopExecutionPolicyView | undefined>();
	const [loadFailed, setLoadFailed] = useState(false);
	const [saving, setSaving] = useState(false);
	const [outcome, setOutcome] = useState<DesktopExecutionPolicyOutcome | undefined>();

	useEffect(() => {
		void bridge.getExecutionPolicy().then(setPolicy, () => setLoadFailed(true));
	}, [bridge]);

	const toggle = async (current: DesktopExecutionPolicyView, key: DesktopExecutionPolicySwitch) => {
		setSaving(true);
		try {
			const result = await bridge.setExecutionPolicy(executionPolicyToggle(current, key));
			setPolicy(executionPolicyAfterOutcome(current, result));
			setOutcome(result);
		} catch {
			setOutcome({ ok: false, policy: current, notices: [], error: SAVE_FAILED });
		} finally {
			setSaving(false);
		}
	};

	const loading = !policy && !loadFailed;

	return (
		<div className="panel" data-testid="execution-policy">
			<h2>Local execution policy</h2>
			<p className="muted">
				What jobs may make this machine do. It is decided here only: the platform cannot change it. A change
				reconnects the node, so running work picks it up.
			</p>
			{loadFailed && (
				<div className="error-note">The execution policy could not be read. Reopen this window.</div>
			)}
			{loading && <p className="muted">Loading the execution policy…</p>}
			{policy &&
				EXECUTION_POLICY_CHOICES.map((choice) => (
					<label className="field" key={choice.key}>
						<span>
							<input
								type="checkbox"
								checked={policy[choice.key]}
								disabled={saving}
								onChange={() => void toggle(policy, choice.key)}
							/>{' '}
							{choice.label} <span className="muted">({choice.hint})</span>
						</span>
					</label>
				))}
			{outcome?.notices.map((notice) => (
				<p className="warn-note" key={notice}>
					{notice}
				</p>
			))}
			{outcome?.error && <div className="error-note">{outcome.error}</div>}
		</div>
	);
}
