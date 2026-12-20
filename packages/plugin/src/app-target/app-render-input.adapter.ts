/**
 * App Works — the adapter between a deploy input and today's render input
 * (APW-15 T3, plan §4.2; FR-6).
 *
 * The one place that knows both shapes: {@link toAppRenderInput} makes the
 * `AppRenderInput` a Deployment plugin of today reads from a deploy input whose
 * target part is `kubernetes`, and {@link toAppDeployInput} splits a render input
 * into the neutral part and the Kubernetes part. Both are pure: no clock, no I/O,
 * no copy of a value they do not move, and the input is never changed.
 *
 * The render input they make is the builder's, key for key and in the builder's
 * order, so its JSON text is byte-equal to the recorded one of every case of
 * plan §10.1 (ACC-15-01).
 */

import type {
	AppDeployInput,
	AppRenderInput,
	AppTargetRef,
	KubernetesDeployInput
} from '../contracts/capabilities/index.js';

/** Whether a render input can be made from this deploy input: only from one for a Kubernetes target. */
export function isKubernetesDeployInput(input: AppDeployInput): input is KubernetesDeployInput {
	return input.target.kind === 'kubernetes';
}

/**
 * Today's render input of a deploy input for a Kubernetes target.
 *
 * A verification input gets its expiry and its one-time values last, where the
 * verification path of today writes them (`withEphemeralEnv`); any other input
 * has them in the order of `AppRenderInput`.
 */
export function toAppRenderInput(input: KubernetesDeployInput): AppRenderInput {
	const { core, target } = input;
	const ref: AppTargetRef = {
		workId: core.app.workId,
		namespace: target.namespace,
		target: target.choice,
		...(target.kubeContext === undefined ? {} : { kubeContext: target.kubeContext }),
		...(target.clusterFingerprint === undefined ? {} : { clusterFingerprint: target.clusterFingerprint })
	};
	const head = {
		ref,
		...(core.purpose === undefined ? {} : { purpose: core.purpose }),
		workSlug: core.app.slug,
		deploymentId: core.release.deploymentId,
		deploymentShort: core.release.deploymentShort,
		specCommitSha: core.release.specCommitSha,
		isFirstDeploymentOnCluster: core.release.firstOnTarget,
		skipPreDeployJobs: core.release.skipPreDeployJobs,
		image: core.image,
		components: core.components,
		jobs: core.jobs,
		cron: core.schedules,
		smoke: core.tests
	};
	const placed = {
		hosts: core.addresses,
		ingress: target.ingress,
		network: target.network,
		policy: target.policy,
		...(target.storageClass === undefined ? {} : { storageClass: target.storageClass })
	};
	const ttl = core.ttlMinutes === undefined ? {} : { ttlMinutes: core.ttlMinutes };
	const preview = core.preview === undefined ? {} : { preview: core.preview };
	if (core.purpose === 'verification') {
		return { ...head, ...placed, ...ttl, env: core.env, ...preview };
	}
	return { ...head, ...ttl, env: core.env, ...placed, ...preview };
}

/** The deploy input of a render input of today: its neutral part and its Kubernetes part. */
export function toAppDeployInput(input: AppRenderInput): KubernetesDeployInput {
	const { ref } = input;
	return {
		core: {
			app: { workId: ref.workId, slug: input.workSlug },
			...(input.purpose === undefined ? {} : { purpose: input.purpose }),
			...(input.ttlMinutes === undefined ? {} : { ttlMinutes: input.ttlMinutes }),
			release: {
				deploymentId: input.deploymentId,
				deploymentShort: input.deploymentShort,
				specCommitSha: input.specCommitSha,
				firstOnTarget: input.isFirstDeploymentOnCluster,
				skipPreDeployJobs: input.skipPreDeployJobs
			},
			image: input.image,
			components: input.components,
			jobs: input.jobs,
			schedules: input.cron,
			tests: input.smoke,
			env: input.env,
			addresses: input.hosts,
			...(input.preview === undefined ? {} : { preview: input.preview })
		},
		target: {
			kind: 'kubernetes',
			choice: ref.target,
			namespace: ref.namespace,
			...(ref.kubeContext === undefined ? {} : { kubeContext: ref.kubeContext }),
			...(ref.clusterFingerprint === undefined ? {} : { clusterFingerprint: ref.clusterFingerprint }),
			ingress: input.ingress,
			network: input.network,
			policy: input.policy,
			...(input.storageClass === undefined ? {} : { storageClass: input.storageClass })
		}
	};
}
