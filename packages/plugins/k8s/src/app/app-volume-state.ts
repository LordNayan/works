/**
 * The live volume claims of an App's namespace, read once before a Deployment renders (APW-15).
 *
 * §4.6 refuses a volume that would shrink "before apply", and a claim's `storageClassName` cannot
 * change once the claim exists. Both need what the cluster holds, which the render input does not
 * carry, so the deployer lists the namespace's claims and hands the renderer two maps:
 * `existingVolumes` (claim name → requested size) and `existingVolumeClasses` (claim name → class).
 *
 * The read never fails a Deployment. A list the credential may not make, one that times out or one
 * that fails otherwise is `unknown`: the render goes ahead as it did before this read existed (no
 * live claim, no shrink check) and the run carries the warning `volume_state_unknown`, naming why.
 *
 * Nothing is read when nothing would use it: a verification renders no claim (§4.12), and an input
 * that declares no volume renders none either.
 */
import type { AppRenderInput } from '@ever-works/plugin';

import { scrubError } from '../errors.js';
import { pvcName } from './app-names.js';
import type { AppRenderOptions } from './app-manifest.renderer.js';

/** The warning a run carries when the claims could not be read (`APP_DEPLOY_WARNING_CODES`). */
export const APP_VOLUME_STATE_UNKNOWN = 'volume_state_unknown';

/** How long the claim list may take before the run goes on without it. */
export const APP_VOLUME_STATE_TIMEOUT_MS = 10_000;

/** Why the claims could not be read — the `{reason}` of the warning's sentence. */
export type AppVolumeStateReason = 'forbidden' | 'timeout' | 'other';

/** What the read found. */
export type AppVolumeState =
	/** Nothing was read, because nothing would use it. */
	| { kind: 'not-needed' }
	/** The namespace's claims, by name. An empty map is a namespace with no claim yet. */
	| {
			kind: 'listed';
			sizes: Record<string, string | null>;
			classes: Record<string, string | null>;
	  }
	| { kind: 'unknown'; reason: AppVolumeStateReason; detail: string };

/** The one call this module makes, as `AppDeployerApi` declares it. */
export interface AppVolumeStateApi {
	listObjects<T = Record<string, unknown>>(
		kubeconfigYaml: string,
		apiVersion: string,
		kind: string,
		namespace: string,
		labelSelector?: string,
		contextOverride?: string
	): Promise<T[]>;
}

export interface AppVolumeStateRequest {
	input: AppRenderInput;
	kubeconfig: string;
	namespace: string;
	context?: string;
	/** Defaults to {@link APP_VOLUME_STATE_TIMEOUT_MS}. */
	timeoutMs?: number;
	/** The HTTP status a failure carries (the deployer's `httpStatusOf`), to tell a refusal apart. */
	statusOf: (err: unknown) => number | null;
}

/** The claim names an input renders: one per declared volume, none for a verification. */
export function claimNamesOf(input: AppRenderInput): string[] {
	if (input?.purpose === 'verification') {
		return [];
	}
	const names: string[] = [];
	for (const component of Array.isArray(input?.components) ? input.components : []) {
		for (const volume of Array.isArray(component?.volumes) ? component.volumes : []) {
			names.push(pvcName(component.name, volume.name));
		}
	}
	return names;
}

/**
 * Lists the namespace's claims once. Every claim is read, labelled or not: a claim's name is what
 * the renderer draws, and a claim written before a label changed is still the same claim.
 *
 * The timeout is a real timer, not the deployer's injected `sleep`: the spec's virtual clock would
 * move by the whole timeout on every run, and its answer would race the list's own.
 */
export async function readAppVolumeState(
	api: AppVolumeStateApi,
	request: AppVolumeStateRequest
): Promise<AppVolumeState> {
	if (claimNamesOf(request.input).length === 0) {
		return { kind: 'not-needed' };
	}

	const timeoutMs =
		typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
			? request.timeoutMs
			: APP_VOLUME_STATE_TIMEOUT_MS;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<'timeout'>((resolve) => {
		timer = setTimeout(() => resolve('timeout'), timeoutMs);
		(timer as { unref?: () => void }).unref?.();
	});

	try {
		const answer = await Promise.race([
			api.listObjects<ClaimObject>(
				request.kubeconfig,
				'v1',
				'PersistentVolumeClaim',
				request.namespace,
				undefined,
				request.context
			),
			timedOut
		]);
		if (answer === 'timeout') {
			return {
				kind: 'unknown',
				reason: 'timeout',
				detail: `no answer within ${Math.round(timeoutMs / 1_000)} s`
			};
		}
		return listed(Array.isArray(answer) ? answer : []);
	} catch (err) {
		const status = request.statusOf(err);
		return {
			kind: 'unknown',
			reason: status === 401 || status === 403 ? 'forbidden' : 'other',
			detail: scrubError(err).message
		};
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The render options with what the read found. `listed` fills both maps (empty when the namespace
 * has no claim); `not-needed` and `unknown` leave the options as they were, so the render is the one
 * this read did not exist for.
 */
export function withVolumeState(options: AppRenderOptions, state: AppVolumeState): AppRenderOptions {
	if (state.kind !== 'listed') {
		return options;
	}
	return { ...options, existingVolumes: { ...state.sizes }, existingVolumeClasses: { ...state.classes } };
}

/** How each reason opens a sentence about the failed claim list. */
const UNKNOWN_OPENINGS: Record<AppVolumeStateReason, string> = {
	forbidden: "The cluster credential may not list this app's volume claims",
	timeout: "Listing this app's volume claims timed out",
	other: "This app's volume claims could not be listed"
};

/** The English sentence of `volume_state_unknown`, the one a screen falls back to. */
export function volumeStateUnknownMessage(reason: AppVolumeStateReason, detail: string): string {
	const opening = UNKNOWN_OPENINGS[reason] ?? UNKNOWN_OPENINGS.other;
	const sentence = `${opening}, so volume sizes were not checked before this Deployment and no storage class was set on a volume.`;
	return detail ? `${sentence} (${detail})` : sentence;
}

/** The parts of a claim this module reads. */
interface ClaimObject {
	metadata?: { name?: unknown };
	spec?: { storageClassName?: unknown; resources?: { requests?: { storage?: unknown } } };
}

function listed(claims: readonly ClaimObject[]): AppVolumeState {
	const sizes: Record<string, string | null> = {};
	const classes: Record<string, string | null> = {};
	for (const claim of claims) {
		const name = claim?.metadata?.name;
		if (typeof name !== 'string' || name === '') {
			continue;
		}
		// The requested size, not `status.capacity`: the API server refuses a lower request than the
		// one it holds, which is what §4.6's shrink check has to see first.
		const size = claim.spec?.resources?.requests?.storage;
		sizes[name] = typeof size === 'string' ? size : null;
		// `""` is a class choice of its own (no class, no dynamic provisioning) and is kept as it is.
		const className = claim.spec?.storageClassName;
		classes[name] = typeof className === 'string' ? className : null;
	}
	return { kind: 'listed', sizes, classes };
}

/**
 * The failure a Deployment ends with when its claims could not be read while the target names a
 * storage class (APW-15, plan §4.6).
 *
 * The deployer applies with server-side apply under its own field manager. Once a claim was created
 * with the target's class, that manager owns the claim's `storageClassName`; a later apply that
 * leaves the field out asks the API server to remove it, and the field is immutable, so the apply is
 * refused — possibly after other objects were written. Rendering the target's class blindly would
 * not help either: a claim made earlier with another class would be refused the same way. So without
 * the read there is no safe render, and the Deployment stops in `prepare`, before the first write,
 * under the existing code of the reason: `apply_forbidden` for a refused list, `cluster_unreachable`
 * otherwise. Nothing was changed, so a retry is safe.
 */
export function storageClassNeedsClaimsFailure(
	reason: AppVolumeStateReason,
	detail: string
): { code: 'apply_forbidden' | 'cluster_unreachable'; message: string } {
	const opening = UNKNOWN_OPENINGS[reason] ?? UNKNOWN_OPENINGS.other;
	const suffix = detail ? ` (${detail})` : '';
	return {
		code: reason === 'forbidden' ? 'apply_forbidden' : 'cluster_unreachable',
		message: `${opening}${suffix}. The target names a storage class, so the claims must be read before a Deployment: a claim that already exists keeps the class it was created with. Nothing was changed, and a retry is safe.`
	};
}
