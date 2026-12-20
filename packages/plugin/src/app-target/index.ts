export { isKubernetesDeployInput, toAppDeployInput, toAppRenderInput } from './app-render-input.adapter.js';
export {
	BUILT_IN_APP_TARGETS,
	type BuiltInAppTargetDescriptor,
	legacyClusterDriver,
	legacyClusterTarget,
	MANAGED_TIER_APP_TARGET,
	MANAGED_TIER_CAPABILITY,
	OWN_CLUSTER_APP_TARGET
} from './legacy-cluster.driver.js';
