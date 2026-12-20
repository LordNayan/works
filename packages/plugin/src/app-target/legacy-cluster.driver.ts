/**
 * App Works — the targets of today and the driver of a plugin that declares none
 * (APW-15 T4, plan §4.1; FR-4, FR-6).
 *
 * The two descriptors below are the own cluster (the `k8s` plugin) and the
 * managed tier (the plugin that declares {@link MANAGED_TIER_CAPABILITY}). A
 * plugin that passes `isAppDeploymentPlugin` and has no `appDriver` serves one
 * of them through {@link legacyClusterDriver}, chosen by today's rule
 * ({@link legacyClusterTarget}), so the answer for every plugin of today is the
 * one it has now. Its plan lists today's render input, made by
 * `toAppRenderInput`; deploying stays `deployApp` of the plugin, unchanged.
 */

import type { AppDeployTarget } from '@ever-works/contracts';

import type {
	AppDeployInput,
	AppPlanPart,
	AppTargetContext,
	AppTargetDescriptor,
	IAppTargetDriver
} from '../contracts/capabilities/index.js';
import { isKubernetesDeployInput, toAppRenderInput } from './app-render-input.adapter.js';

/** A descriptor of a target of today: its choice is a value of `APP_DEPLOY_TARGET_CHOICES`. */
export interface BuiltInAppTargetDescriptor extends AppTargetDescriptor {
	readonly choice: AppDeployTarget;
}

/** The customer's own cluster, reached with the kubeconfig the member gave. */
export const OWN_CLUSTER_APP_TARGET: BuiltInAppTargetDescriptor = Object.freeze({
	choice: 'your-cluster',
	kind: 'kubernetes',
	operatedBy: 'customer',
	access: 'cluster-credential',
	takes: Object.freeze(['render-input'] as const)
});

/** The managed tier: the platform's own cluster, one restricted namespace per App. */
export const MANAGED_TIER_APP_TARGET: BuiltInAppTargetDescriptor = Object.freeze({
	choice: 'ever-works-apps',
	kind: 'kubernetes',
	operatedBy: 'platform',
	access: 'platform-tier',
	takes: Object.freeze(['render-input'] as const)
});

/** The targets of today, in the order of `APP_DEPLOY_TARGET_CHOICES`. */
export const BUILT_IN_APP_TARGETS: readonly BuiltInAppTargetDescriptor[] = Object.freeze([
	OWN_CLUSTER_APP_TARGET,
	MANAGED_TIER_APP_TARGET
]);

/** The capability a managed-tier plugin declares besides `deployment`. */
export const MANAGED_TIER_CAPABILITY = 'apps-tier';

/**
 * The target a plugin of today serves, from the capabilities it declares (its
 * own and its manifest's): the managed tier when one is the tier capability,
 * else the own cluster.
 */
export function legacyClusterTarget(capabilities: readonly string[]): BuiltInAppTargetDescriptor {
	return capabilities.includes(MANAGED_TIER_CAPABILITY) ? MANAGED_TIER_APP_TARGET : OWN_CLUSTER_APP_TARGET;
}

/** The driver of a plugin that knows only today's render input. */
export function legacyClusterDriver(target: AppTargetDescriptor): IAppTargetDriver {
	if (target.kind !== 'kubernetes' || !target.takes.includes('render-input')) {
		throw new Error(
			`A legacy cluster driver serves a Kubernetes target that takes render input, not '${target.choice}'.`
		);
	}
	return Object.freeze({
		targets: Object.freeze([target]),
		async plan(input: AppDeployInput, ctx: AppTargetContext): Promise<AppPlanPart> {
			if (ctx.choice !== target.choice || input.target.choice !== target.choice) {
				throw new Error(`This driver serves '${target.choice}' only.`);
			}
			if (!isKubernetesDeployInput(input)) {
				throw new Error(`'${target.choice}' takes a deploy input with a Kubernetes part.`);
			}
			return { choice: target.choice, renderInput: toAppRenderInput(input) };
		}
	});
}
