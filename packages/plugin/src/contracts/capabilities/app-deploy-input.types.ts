/**
 * App Works — a deploy input (APW-15 T3, plan §4.2; FR-1, FR-2, FR-6).
 *
 * A deploy input is a neutral part, `AppDeployCore` of `@ever-works/contracts`,
 * and exactly one target part, whose content belongs to the kind of target. A
 * field that only one kind of target understands lives in that kind's part
 * (FR-2). `toAppRenderInput` (`../../app-target/`) is the one place that knows
 * both this shape and today's `AppRenderInput`, so a plugin that only knows the
 * render input keeps working (FR-6).
 *
 * Additive only: nothing of `app-deployment.types.ts` changes.
 */

import type { AppDeployCore, AppDeployTarget } from '@ever-works/contracts';

import type { AppIngressInput, AppNetworkInput, AppPolicyInput } from './app-deployment.types.js';

/** The kinds of target a deploy input has a part for. `node` and `local` come later (FR-1). */
export type AppDeployTargetKind = 'kubernetes' | 'edge-cloud';

/** The part of a deploy input that only a Kubernetes target understands: today's cluster fields. */
export interface KubernetesTargetPart {
	readonly kind: 'kubernetes';
	/** The chosen deploy target. A plugin only ever receives `your-cluster` or `ever-works-apps`. */
	readonly choice: AppDeployTarget;
	/** The Work's app namespace (`ew-<slug ≤ 30>-<first 8 hex of workId>`, or a verification namespace). */
	readonly namespace: string;
	/** Kube context selected together with the effective kubeconfig; `null` = current context. */
	readonly kubeContext?: string | null;
	/** Fingerprint of the cluster the Deployment was written against. */
	readonly clusterFingerprint?: string;
	readonly ingress: AppIngressInput;
	readonly network: AppNetworkInput;
	readonly policy: AppPolicyInput;
	/** The `StorageClass` the target setting names; absent = the cluster's default class. */
	readonly storageClass?: string;
}

/**
 * The part of a deploy input for an edge cloud. Its fields come with the epic
 * that deploys there; until then it only says which target was chosen, and no
 * render input is made from it.
 */
export interface EdgeCloudTargetPart {
	readonly kind: 'edge-cloud';
	/**
	 * The chosen deploy target. A string for now: `APP_DEPLOY_TARGETS` has no edge-cloud choice
	 * yet, and it joins that one list with the epic that deploys there.
	 */
	readonly choice: string;
}

/** The input of one Deployment: the neutral part and exactly one target part (FR-1). */
export interface AppDeployInput {
	readonly core: AppDeployCore;
	readonly target: KubernetesTargetPart | EdgeCloudTargetPart;
}

/** A deploy input for a Kubernetes target: the one a render input can be made from. */
export interface KubernetesDeployInput extends AppDeployInput {
	readonly target: KubernetesTargetPart;
}
