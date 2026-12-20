/**
 * App Works — the neutral part of a deploy input (APW-15 T3, plan §4.2; FR-1, FR-2).
 *
 * A deploy input is this neutral part, {@link AppDeployCore}, and exactly one
 * target part whose content belongs to the kind of target (`AppDeployInput` in
 * `@ever-works/plugin`). Nothing here names an object of one kind of target
 * (FR-2): the parts of a target — a namespace, an ingress class, a network
 * policy, a quota — live in its target part.
 *
 * The component, job, schedule, smoke, image and env types below are the render
 * input's own (`@ever-works/plugin` `app-deployment.types.ts`, APW-06 T2). They
 * moved here unchanged, and the plugin re-exports them by name, so every
 * importer keeps compiling and every render input keeps its shape (FR-6). The
 * references to `plan.md` in their comments are APW-06's plan.
 *
 * This module imports nothing from another workspace package.
 */

import type { AppDeployPurpose } from './app-runtime.js';

/**
 * Probe object (APW-03 `schema.md` §10), defaults resolved: exactly one of
 * `http` / `tcp` is set, and the renderer applies the declared periods.
 */
interface AppComponentProbeInput {
	/** `httpGet` path. */
	readonly http?: string;
	/** `tcpSocket` probe. */
	readonly tcp?: true;
	readonly periodSeconds: number;
	readonly timeoutSeconds: number;
	readonly initialDelaySeconds: number;
	readonly failureThreshold: number;
}

/** Component resources (APW-03 `schema.md` §10), defaults resolved. */
interface AppComponentResourcesInput {
	/** Request. */
	readonly cpu: string;
	/** Request. */
	readonly memory: string;
	/** Absent means no CPU limit (the renderer derives one on `ever-works-apps`). */
	readonly cpuLimit?: string;
	/** Limit. */
	readonly memoryLimit: string;
}

/** Persistent volume (APW-03 `schema.md` §10), default `backup: true` resolved. */
interface AppComponentVolumeInput {
	readonly name: string;
	readonly path: string;
	readonly size: string;
	readonly backup: boolean;
}

/**
 * An App component with its spec defaults resolved (`plan.md` §3.1), plus the
 * three values the renderer derives before rendering: `primary`,
 * `deadlineSeconds` and `internalUrl`.
 */
export interface AppComponentInput {
	readonly name: string;
	readonly role: 'web' | 'worker';
	/** Image entrypoint when absent. */
	readonly command?: readonly string[];
	/** Image cmd when absent. */
	readonly args?: readonly string[];
	/** Dockerfile stage override; `build.target` when absent. */
	readonly target?: string;
	/**
	 * The image this component runs instead of the App's `image.reference`
	 * (`schema.md` §10 `components[].image`, added 2026-11-26): set only for a
	 * published-image App (`build.strategy: image`) whose spec names one, as the
	 * spec wrote it. Absent = `image.reference`, so a spec without one renders as
	 * before. A command Job runs on its component's image.
	 */
	readonly image?: string;
	/** Required for `web`, forbidden for `worker`. */
	readonly port?: number;
	readonly replicas: number;
	readonly writableRootFilesystem: boolean;
	/**
	 * The numeric uid the container must run as, when the App spec declares one
	 * (`schema.md` §10, added 2026-09-17 by APW06-G26).
	 *
	 * **Why this field exists.** An image whose `USER` is a **name** — Umami's is
	 * `nextjs` — cannot satisfy `runAsNonRoot`: the kubelet refuses it with
	 * "image has non-numeric user", which the rollout classifier maps to
	 * `image_user_unverifiable` (`plan.md` §4.4, §5.4). Before this field the App
	 * was undeployable on **both** targets with nothing the author could set, which
	 * is why the App spec gained `components[].runAsUser` and why the renderer
	 * needs to receive it.
	 *
	 * **Optional, and never derived.** Absent means the image's own user, exactly
	 * as before, so every existing App spec renders byte-identically. The renderer
	 * passes a supplied value through **verbatim** and must never invent one
	 * (`app-security.ts`'s `runAsUser` seam; validator rule R27 pins the range).
	 */
	readonly runAsUser?: number;
	readonly probes: {
		readonly startup?: AppComponentProbeInput;
		readonly readiness?: AppComponentProbeInput;
		readonly liveness?: AppComponentProbeInput;
	};
	readonly resources: AppComponentResourcesInput;
	readonly volumes: readonly AppComponentVolumeInput[];
	/** Whether this is the component `domains.primaryComponent` names — the only one with an `Ingress`. */
	readonly primary: boolean;
	/** Rollout deadline in seconds (`progressDeadlineSeconds`, `plan.md` §5.3). */
	readonly deadlineSeconds: number;
	/** `http://<name>.<namespace>.svc.cluster.local` (`plan.md` §4.3, CONTRACTS §1). */
	readonly internalUrl: string;
}

/**
 * An `http` job, cron or smoke request (APW-03 `schema.md` §13/§14). The runner
 * reads paths, bodies and expectations as data and never follows redirects, so
 * `expect.status` judges the first response. Any field left optional here keeps
 * the schema default and is resolved by the renderer.
 */
interface AppHttpRequestInput {
	/** `POST` when absent. */
	readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	readonly path: string;
	/** JSON body, `≤ 16 KiB` serialized; string leaves may hold `{{env.NAME}}` placeholders. */
	readonly body?: unknown;
	/** Names a `secret: true` env entry; sent as the `Authorization` header. */
	readonly authEnv?: string;
	/** `bearer` (default) sends `Authorization: Bearer <value>`; `raw` sends `Authorization: <value>`. */
	readonly authScheme?: 'bearer' | 'raw';
	/** `[200, 201, 204]` when absent. */
	readonly expect?: { readonly status?: readonly number[] };
}

/**
 * An App job with `component` resolved (`plan.md` §3.1). Exactly one of
 * `command` / `http` is set.
 */
export interface AppJobInput {
	readonly name: string;
	/** `first-deploy` jobs run before the app is exposed publicly. */
	readonly when: 'pre-deploy' | 'first-deploy' | 'post-deploy';
	/** Resolved from `domains.primaryComponent` when the spec is silent. */
	readonly component: string;
	readonly command?: readonly string[];
	readonly http?: AppHttpRequestInput;
	/** `600` when absent. */
	readonly timeoutSeconds?: number;
	/** `0` when absent. */
	readonly retries?: number;
	/**
	 * APW-03 `jobs[].expectsWork` (additive, default off). When `true` the job must report the work
	 * it did by writing a non-empty line to its termination message (`/dev/termination-log`, also
	 * named by the `EVER_WORKS_JOB_REPORT_PATH` env var): a Job that exits 0 having written nothing
	 * is failed as `job_failed` with a "did no work" reason instead of passing as a success.
	 */
	readonly expectsWork?: boolean;
}

/**
 * An App cron entry (APW-03 `schema.md` §14). §3.1 does **not** mark this block
 * as resolved, so `component`, `timeoutSeconds` and `concurrency` keep the
 * schema's optionality and the renderer applies the defaults (`plan.md` §4.9).
 */
export interface AppCronInput {
	readonly name: string;
	readonly schedule: string;
	/** `domains.primaryComponent` when absent. */
	readonly component?: string;
	readonly command?: readonly string[];
	readonly http?: AppHttpRequestInput;
	/** `300` when absent. */
	readonly timeoutSeconds?: number;
	/** `forbid` when absent. */
	readonly concurrency?: 'forbid' | 'allow';
}

/** A smoke request's `http` block (APW-03 `schema.md` §16). */
interface AppSmokeHttpInput {
	/** `GET` when absent. */
	readonly method?: 'GET' | 'HEAD' | 'POST';
	readonly path: string;
	/** JSON body, `≤ 16 KiB`, `POST` only. */
	readonly body?: unknown;
}

/**
 * An App smoke check with `name` and `component` resolved (`plan.md` §3.1). The
 * remaining `expect` / `when` defaults are resolved by the renderer.
 */
export interface AppSmokeInput {
	readonly name: string;
	/** Resolved; must name a `web` component. */
	readonly component: string;
	readonly http: AppSmokeHttpInput;
	readonly expect?: {
		/** `[200]` when absent. */
		readonly status?: readonly number[];
		readonly bodyContains?: readonly string[];
		readonly bodyNotContains?: readonly string[];
		/** `10000` when absent. */
		readonly maxLatencyMs?: number;
	};
	/** `always` when absent. */
	readonly when?: 'always' | 'first-deploy';
}

/** Pull credential for a private image registry. */
interface AppImagePullInput {
	readonly server: string;
	readonly username: string;
	readonly password: string;
}

/** The image a Deployment runs, digest-pinned (`…@sha256:<64 hex>`), with its pull credential when private. */
export interface AppImageInput {
	readonly reference: string;
	readonly pull?: AppImagePullInput;
}

/** The values of an App's settings. Values come from `AppRuntimeEnvSource`; `secretNames` exist for redaction only. */
export interface AppEnvInput {
	readonly values: Record<string, string>;
	readonly checksum: string;
	readonly secretNames: readonly string[];
}

/** The addresses of an App: its primary host, the extra ones, and the ones it had before. */
export interface AppHostsInput {
	readonly primary: string | null;
	readonly extra: readonly string[];
	readonly previous: readonly string[];
}

/** The pull request a preview Deployment is for. */
export interface AppPreviewInput {
	readonly prNumber: number;
}

/** The App a deploy input is for. */
export interface AppDeployApp {
	/** App Work id. */
	readonly workId: string;
	readonly slug: string;
}

/** The release a deploy input brings. */
export interface AppDeployRelease {
	readonly deploymentId: string;
	/** 8 hex. */
	readonly deploymentShort: string;
	readonly specCommitSha: string;
	/** Whether no Deployment of this App ran on the target before. */
	readonly firstOnTarget: boolean;
	readonly skipPreDeployJobs: boolean;
}

/**
 * The neutral part of a deploy input (FR-1): the App, the release, the form's
 * components, its jobs, schedules and tests, its values and its addresses.
 * Pure data, built once per Deployment; a target part says where it runs.
 */
export interface AppDeployCore {
	readonly app: AppDeployApp;
	/** `deploy` when absent; `verification` is a per-attempt run of APW-04. */
	readonly purpose?: AppDeployPurpose;
	/** Required when `purpose` is `verification`: the minutes after which the attempt's resources expire (1–240). */
	readonly ttlMinutes?: number;
	readonly release: AppDeployRelease;
	readonly image: AppImageInput;
	readonly components: readonly AppComponentInput[];
	readonly jobs: readonly AppJobInput[];
	readonly schedules: readonly AppCronInput[];
	readonly tests: readonly AppSmokeInput[];
	readonly env: AppEnvInput;
	readonly addresses: AppHostsInput;
	readonly preview?: AppPreviewInput;
}
