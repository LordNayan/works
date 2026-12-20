/**
 * App Works — what a target is and the driver that serves it (APW-15 T4, plan §4.1; FR-3).
 *
 * A target is described by its plugin: the choice it is stored under, its kind,
 * who operates it, the access it needs and the input it takes. A plugin says so
 * with `IDeploymentPlugin.appDriver`; a plugin of today without one is wrapped
 * by `legacyClusterDriver` (`../../app-target/`), so nothing it does changes.
 *
 * Additive only. The driver members of plan §4.1 that are not here (`report`,
 * `apply`, `readBack`, `serve`, `remove`, export and import) come as optional
 * members with the tasks that use them.
 */

import type { AppDeployInput } from './app-deploy-input.types.js';
import type { AppRenderInput } from './app-deployment.types.js';

/** The kinds of target. `node` and `local` come with later epics. */
export const APP_TARGET_KINDS = ['kubernetes', 'edge-cloud', 'node', 'local'] as const;
export type AppTargetKind = (typeof APP_TARGET_KINDS)[number];

/** Who runs the target: the customer (their cluster, their account) or the platform. */
export const APP_TARGET_OPERATORS = ['customer', 'platform'] as const;
export type AppTargetOperator = (typeof APP_TARGET_OPERATORS)[number];

/** What a target needs to be used. The last three come with later epics. */
export const APP_TARGET_ACCESS = [
	'cluster-credential',
	'cloud-account',
	'platform-tier',
	'fleet-node',
	'platform-token',
	'local-shell'
] as const;
export type AppTargetAccess = (typeof APP_TARGET_ACCESS)[number];

/** What a target deploys from: today's render input, or a package. */
export const APP_TARGET_INPUTS = ['render-input', 'package'] as const;
export type AppTargetInput = (typeof APP_TARGET_INPUTS)[number];

/** One target a driver serves. */
export interface AppTargetDescriptor {
	/** The value stored for this target: one of `APP_DEPLOY_TARGET_CHOICES`, or the plugin's own. */
	readonly choice: string;
	readonly kind: AppTargetKind;
	/** The cloud of a connected account this target runs in. */
	readonly cloudId?: string;
	readonly operatedBy: AppTargetOperator;
	readonly access: AppTargetAccess;
	readonly takes: readonly AppTargetInput[];
}

/** What a driver is told about a call. Later tasks add the account and the environment. */
export interface AppTargetContext {
	/** The target the call is for: the choice of one of the driver's `targets`. */
	readonly choice: string;
}

/** A driver's part of a plan. The plan service (APW-15 T13) adds its steps and losses. */
export interface AppPlanPart {
	readonly choice: string;
	/** The render input a target that takes `render-input` would deploy. */
	readonly renderInput?: AppRenderInput;
}

/** The driver of one or more App targets (plan §4.1). */
export interface IAppTargetDriver {
	/** The targets this driver serves; at least one. */
	readonly targets: readonly AppTargetDescriptor[];
	/** What a deploy of `input` would do. Reads only. */
	plan?(input: AppDeployInput, ctx: AppTargetContext): Promise<AppPlanPart>;
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
	return typeof value === 'string' && (list as readonly string[]).includes(value);
}

function isName(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

/** Whether `value` is a complete descriptor: a plugin's declaration is checked before it is used. */
export function isAppTargetDescriptor(value: unknown): value is AppTargetDescriptor {
	if (typeof value !== 'object' || value === null) return false;
	const d = value as Partial<Record<keyof AppTargetDescriptor, unknown>>;
	return (
		isName(d.choice) &&
		isOneOf(APP_TARGET_KINDS, d.kind) &&
		(d.cloudId === undefined || isName(d.cloudId)) &&
		isOneOf(APP_TARGET_OPERATORS, d.operatedBy) &&
		isOneOf(APP_TARGET_ACCESS, d.access) &&
		Array.isArray(d.takes) &&
		d.takes.length > 0 &&
		d.takes.every((input) => isOneOf(APP_TARGET_INPUTS, input))
	);
}

/** Whether `value` has the shape of a driver: a list of targets, each of them complete. */
export function isAppTargetDriver(value: unknown): value is IAppTargetDriver {
	if (typeof value !== 'object' || value === null) return false;
	const { targets, plan } = value as { targets?: unknown; plan?: unknown };
	return (
		Array.isArray(targets) &&
		targets.length > 0 &&
		targets.every(isAppTargetDescriptor) &&
		(plan === undefined || typeof plan === 'function')
	);
}
