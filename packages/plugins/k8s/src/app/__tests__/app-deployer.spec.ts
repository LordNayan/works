/**
 * T12 — `app-deployer.ts` (plan §5.5; spec FR-26, FR-29, FR-31, FR-32, FR-33, FR-35; ACC-06-09 …
 * ACC-06-24).
 *
 * Every clause of T12's `**Test**` line (tasks.md:205-213) has an `it` below whose title names the
 * clause, and `describe('FR-26 — the phase table')` walks the nine rows of spec.md:372-382 one row
 * per `it`, which is the task's Done-when.
 *
 * **No network, ever.** `FakeCluster` is the five-method `AppDeployerApi` port implemented over an
 * in-memory object list: it records every call, synthesises the observed `status` of whatever the
 * deployer applies, and serves the runner's JSON report from a map. `TestClock` is a virtual clock —
 * `sleep` moves time forward instead of waiting — so a 750 s component deadline or the 2 h cap costs
 * one test loop, and every run is replayable byte for byte.
 *
 * The fixture is the committed golden input (`fixtures/render-input.single-web.json`): RFC 2606
 * hosts, RFC 5737 addresses and synthetic digests only. Its one first-deploy job is an `http` job,
 * and T7 refuses an `http` job whose `authEnv` has no value — so the harness gives it the fixture's
 * own `ADMIN_PASSWORD`, exactly as a real App spec would.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import type { AppDeployHooks, AppRenderInput, AppSmokeRun } from '@ever-works/plugin';

import { K8sPluginError } from '../../errors';
import {
	APP_DEPLOY_DEADLINE_MS,
	APP_HAIRPIN_UNREACHABLE,
	APP_ISOLATION_PROBE_INCONCLUSIVE,
	APP_LIMITRANGE_FORBIDDEN,
	APP_PREPARE_DEADLINE_MS,
	APP_PUBLIC_SMOKE_WINDOW_LATER_S,
	APP_PUBLIC_SMOKE_WINDOW_S,
	APP_PUBLISH_DEADLINE_MS,
	APP_CRON_DEADLINE_MS,
	AppDeployer,
	httpStatusOf,
	type AppDeployerApi,
	type AppDeployerOptions
} from '../app-deployer';
import { APP_ROLLOUT_IMAGE_PULL_S } from '../app-rollout';
import { APP_VOLUME_STATE_UNKNOWN } from '../app-volume-state';
import {
	APP_LABEL_COMPONENT,
	APP_LABEL_JOB,
	APP_LABEL_WORK_ID,
	envSecretName,
	platformConfigMapName,
	verificationNamespaceName
} from '../app-names';

/* ------------------------------------------------------------------------- *
 * Fixture plumbing
 * ------------------------------------------------------------------------- */

type Json = Record<string, any>;
const asJson = (value: unknown): Json => value as Json;

interface Call {
	op: 'apply' | 'read' | 'list' | 'delete' | 'log';
	apiVersion?: string;
	kind?: string;
	name?: string;
	labelSelector?: string;
	object?: Json;
}

const FIXTURE = 'render-input.single-web.json';
const TWO_WEB_FIXTURE = 'render-input.two-web-components.json';
const WORK_ID = '0f8e2c1a-1111-4a2b-9c3d-4e5f60718293';
const NAMESPACE = 'ew-analytics-0f8e2c1a';
const DEPLOYMENT_SHORT = '3f2b1c4d';

/** The fixture's own checksum → both immutable object names. */
function fixtureChecksum(): string {
	return String(fixture()[1].env.checksum);
}

function fixture(name: string = FIXTURE): [AppRenderInput, Json] {
	const parsed = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Json;
	return [parsed as unknown as AppRenderInput, parsed];
}

function baseInput(): AppRenderInput {
	return fixture()[0];
}

function draftOf(change: (draft: Json) => void, name: string = FIXTURE): AppRenderInput {
	const draft = JSON.parse(JSON.stringify(fixture(name)[1])) as Json;
	withRunnableFirstDeploy(draft);
	change(draft);
	return draft as unknown as AppRenderInput;
}

/** T7 refuses an `http` job with no `authEnv`, so the golden job gets a real env name. */
function withRunnableFirstDeploy(draft: Json): void {
	const job = (draft.jobs as Json[]).find((entry) => entry.when === 'first-deploy');
	if (job?.http) {
		job.http.authEnv = 'ADMIN_PASSWORD';
	}
}

const FIRST_DEPLOY_JOB = `job-set-admin-password-${DEPLOYMENT_SHORT}`;
const SMOKE_JOB = `job-smoke-${DEPLOYMENT_SHORT}`;
const HAIRPIN_JOB = `job-hairpin-${DEPLOYMENT_SHORT}`;
const PROBE_JOB = `job-isolation-probe-${DEPLOYMENT_SHORT}`;

const imageOf = (manifest: Json): string => String(manifest?.spec?.template?.spec?.containers?.[0]?.image ?? '');
const envFromOf = (manifest: Json): string =>
	String(manifest?.spec?.template?.spec?.containers?.[0]?.envFrom?.[0]?.secretRef?.name ?? '');

/* ------------------------------------------------------------------------- *
 * The fake API — the port, over an in-memory object list
 * ------------------------------------------------------------------------- */

type Readiness = 'ready' | 'crash-loop' | 'never-ready';

class FakeCluster implements AppDeployerApi {
	readonly calls: Call[] = [];
	readonly logs = new Map<string, string>();
	/** A manifest this map matches throws instead of being applied, keyed `Kind` or `Kind/name`. */
	readonly applyFails = new Map<string, Error>();
	/** A Job's verdict by object name; absent means "succeeded". */
	readonly jobStatus = new Map<string, 'succeeded' | 'failed' | 'never'>();
	/** The runner's stdout by pod label: `smoke`, `hairpin`, `isolation-probe` or a job's own name. */
	readonly runnerLog = new Map<string, string>();
	/** How a Deployment behaves once it is applied — keyed on the manifest, so an old image can be healthy. */
	readiness: (manifest: Json) => Readiness = () => 'ready';
	/** A hook for the tests that need an apply to take time (the prepare budget). */
	onApply?: (manifest: Json) => void;
	/** The address the Ingress controller hands out; `null` means it never answers. */
	ingressAddress: Json | null = { ip: '203.0.113.10' };
	/** Deployment reads that happened **after** this run wrote its first Deployment. */
	deploymentReadsAfterApply = 0;

	private readonly store: Json[] = [];
	private deploymentsApplied = 0;
	private tick = 0;

	// --- assertions' helpers ------------------------------------------------

	appliedNames(): string[] {
		return this.calls.filter((call) => call.op === 'apply').map((call) => `${call.kind}/${call.name}`);
	}

	applied(kind: string): Json[] {
		return this.calls
			.filter((call) => call.op === 'apply' && call.kind === kind)
			.map((call) => call.object as Json);
	}

	appliedRunnerConfigMaps(): Json[] {
		return this.applied('ConfigMap').filter((object) => String(object.metadata?.name).startsWith('ew-runner-'));
	}

	deletedNames(): string[] {
		return this.calls.filter((call) => call.op === 'delete').map((call) => `${call.kind}/${call.name}`);
	}

	indexOfCall(predicate: (call: Call) => boolean): number {
		return this.calls.findIndex(predicate);
	}

	// --- seeding ------------------------------------------------------------

	/** Put an object in the "live cluster" before the Deployment starts. */
	seed(object: Json): void {
		this.upsert(object);
	}

	/** A live component Deployment — what §5.5's capture reads and a rollback restores. */
	seedLiveDeployment(options: { image: string; envSecret: string; replicas?: number; name?: string }): Json {
		const name = options.name ?? 'web';
		const replicas = options.replicas ?? 1;
		const deployment: Json = {
			apiVersion: 'apps/v1',
			kind: 'Deployment',
			metadata: {
				name,
				namespace: NAMESPACE,
				labels: { [APP_LABEL_COMPONENT]: name, [APP_LABEL_WORK_ID]: WORK_ID },
				annotations: { 'ever-works.io/deployment-id': '11111111-2222-4333-8444-555555555555' },
				generation: 4,
				creationTimestamp: '2026-09-01T00:00:00.000Z'
			},
			spec: {
				replicas,
				selector: { matchLabels: { [APP_LABEL_COMPONENT]: name } },
				template: {
					metadata: { labels: { [APP_LABEL_COMPONENT]: name, [APP_LABEL_WORK_ID]: WORK_ID } },
					spec: {
						containers: [
							{
								name,
								image: options.image,
								imagePullPolicy: 'IfNotPresent',
								envFrom: [{ secretRef: { name: options.envSecret, optional: false } }]
							}
						]
					}
				}
			},
			status: {
				observedGeneration: 4,
				replicas,
				updatedReplicas: replicas,
				readyReplicas: replicas,
				availableReplicas: replicas,
				unavailableReplicas: 0
			}
		};
		this.upsert(deployment);
		return deployment;
	}

	/** The Ingress a previous Deployment published — what §5.5's capture restores. */
	seedLiveIngress(hosts: string[]): Json {
		const ingress: Json = {
			apiVersion: 'networking.k8s.io/v1',
			kind: 'Ingress',
			metadata: {
				name: 'web',
				namespace: NAMESPACE,
				labels: { [APP_LABEL_COMPONENT]: 'web', [APP_LABEL_WORK_ID]: WORK_ID },
				annotations: { 'nginx.ingress.kubernetes.io/proxy-body-size': '10m' }
			},
			spec: {
				ingressClassName: 'nginx',
				rules: hosts.map((host) => ({ host, http: { paths: [{ path: '/', pathType: 'Prefix' }] } }))
			},
			status: { loadBalancer: { ingress: [{ ip: '203.0.113.10' }] } }
		};
		this.upsert(ingress);
		return ingress;
	}

	// --- the port -----------------------------------------------------------

	async applyObject(_kubeconfigYaml: string, manifest: Record<string, unknown>): Promise<void> {
		const object = manifest as Json;
		this.calls.push({ op: 'apply', kind: object.kind, name: object.metadata?.name, object });

		const failure =
			this.applyFails.get(`${String(object.kind)}/${String(object.metadata?.name)}`) ??
			this.applyFails.get(String(object.kind));
		if (failure) {
			throw failure;
		}

		this.onApply?.(object);

		if (object.kind === 'Deployment') {
			this.deploymentsApplied += 1;
			this.storeDeployment(object);
			return;
		}
		if (object.kind === 'Job') {
			this.storeJob(object);
			return;
		}
		if (object.kind === 'Ingress') {
			this.upsert({
				...object,
				status: this.ingressAddress ? { loadBalancer: { ingress: [this.ingressAddress] } } : {}
			});
			return;
		}
		this.upsert(object);
	}

	async readObject<T = Json>(
		_kubeconfigYaml: string,
		apiVersion: string,
		kind: string,
		namespace: string,
		name: string
	): Promise<T | null> {
		this.calls.push({ op: 'read', apiVersion, kind, name });
		if (kind === 'Deployment' && this.deploymentsApplied > 0) {
			this.deploymentReadsAfterApply += 1;
		}
		return (this.find(apiVersion, kind, namespace, name) ?? null) as T | null;
	}

	async listObjects<T = Json>(
		_kubeconfigYaml: string,
		apiVersion: string,
		kind: string,
		namespace: string,
		labelSelector?: string
	): Promise<T[]> {
		this.calls.push({ op: 'list', apiVersion, kind, labelSelector });
		return this.store.filter(
			(object) =>
				object.apiVersion === apiVersion &&
				object.kind === kind &&
				String(object.metadata?.namespace ?? '') === namespace &&
				matchesSelector(object, labelSelector)
		) as T[];
	}

	async deleteObject(
		_kubeconfigYaml: string,
		apiVersion: string,
		kind: string,
		namespace: string,
		name: string
	): Promise<void> {
		this.calls.push({ op: 'delete', apiVersion, kind, name });
		const index = this.store.findIndex(
			(object) =>
				object.apiVersion === apiVersion &&
				object.kind === kind &&
				String(object.metadata?.namespace ?? '') === namespace &&
				object.metadata?.name === name
		);
		if (index >= 0) {
			this.store.splice(index, 1);
		}
	}

	async readPodLog(
		_kubeconfigYaml: string,
		_namespace: string,
		pod: string,
		_container: string
	): Promise<string | null> {
		this.calls.push({ op: 'log', name: pod });
		return this.logs.get(pod) ?? '';
	}

	// --- internals ----------------------------------------------------------

	private upsert(object: Json): void {
		const index = this.store.findIndex(
			(candidate) =>
				candidate.apiVersion === object.apiVersion &&
				candidate.kind === object.kind &&
				String(candidate.metadata?.namespace ?? '') === String(object.metadata?.namespace ?? '') &&
				candidate.metadata?.name === object.metadata?.name
		);
		if (index >= 0) {
			this.store[index] = object;
		} else {
			this.store.push(object);
		}
	}

	private find(apiVersion: string, kind: string, namespace: string, name: string): Json | undefined {
		return this.store.find(
			(object) =>
				object.apiVersion === apiVersion &&
				object.kind === kind &&
				String(object.metadata?.namespace ?? '') === namespace &&
				object.metadata?.name === name
		);
	}

	private stamp(): string {
		return new Date(Date.parse('2026-09-17T09:00:00.000Z') + this.tick++ * 1_000).toISOString();
	}

	private storeDeployment(manifest: Json): void {
		const replicas = Number(manifest.spec?.replicas ?? 1);
		const mode: Readiness | 'scaled-to-zero' = replicas > 0 ? this.readiness(manifest) : 'scaled-to-zero';
		const observed = mode === 'ready';

		this.upsert({
			...manifest,
			metadata: { ...manifest.metadata, generation: 1, creationTimestamp: this.stamp() },
			status: {
				observedGeneration: 1,
				replicas,
				updatedReplicas: replicas,
				readyReplicas: observed ? replicas : 0,
				availableReplicas: observed ? replicas : 0,
				unavailableReplicas: observed ? 0 : replicas
			}
		});

		if (mode === 'scaled-to-zero') {
			// FR-32's managed-tier path: the workloads stay, scaled to nothing, and no pod exists.
			return;
		}

		const template = manifest.spec?.template ?? {};
		const labels = { ...(manifest.metadata?.labels ?? {}), ...(template.metadata?.labels ?? {}) };
		const replicaSetName = `${String(manifest.metadata?.name)}-rs${this.deploymentsApplied}`;

		// A new template scales the previous ReplicaSet down — no stale RS keeps ready pods, which is
		// the clause of §5.4's predicate a real cluster satisfies by construction.
		const component = String(labels[APP_LABEL_COMPONENT] ?? '');
		for (const object of this.store) {
			if (
				object.kind === 'ReplicaSet' &&
				String(object.metadata?.labels?.[APP_LABEL_COMPONENT] ?? '') === component &&
				object.metadata?.name !== replicaSetName
			) {
				object.status = { ...(object.status ?? {}), replicas: 0, readyReplicas: 0, availableReplicas: 0 };
			}
		}

		this.upsert({
			apiVersion: 'apps/v1',
			kind: 'ReplicaSet',
			metadata: {
				name: replicaSetName,
				namespace: manifest.metadata?.namespace,
				labels,
				creationTimestamp: this.stamp(),
				ownerReferences: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: manifest.metadata?.name }]
			},
			spec: { replicas, template },
			status: { replicas, readyReplicas: observed ? replicas : 0, observedGeneration: 1 }
		});

		for (let index = 0; index < replicas; index++) {
			this.upsert({
				apiVersion: 'v1',
				kind: 'Pod',
				metadata: {
					name: `${replicaSetName}-pod${index}`,
					namespace: manifest.metadata?.namespace,
					labels,
					creationTimestamp: this.stamp(),
					ownerReferences: [{ apiVersion: 'apps/v1', kind: 'ReplicaSet', name: replicaSetName }]
				},
				status: {
					phase: observed ? 'Running' : 'Running',
					startTime: this.stamp(),
					containerStatuses: [
						observed
							? {
									name: String(template.spec?.containers?.[0]?.name ?? 'app'),
									ready: true,
									started: true,
									restartCount: 0,
									state: { running: { startedAt: '2026-09-17T08:00:00.000Z' } }
								}
							: mode === 'crash-loop'
								? {
										name: String(template.spec?.containers?.[0]?.name ?? 'app'),
										ready: false,
										started: false,
										restartCount: 3,
										state: {
											waiting: {
												reason: 'CrashLoopBackOff',
												message: 'back-off 40s restarting failed container'
											}
										},
										lastState: {
											terminated: { reason: 'Error', exitCode: 1, finishedAt: this.stamp() }
										}
									}
								: {
										// `never-ready`: healthy-looking, but the Deployment never reaches its replicas.
										name: String(template.spec?.containers?.[0]?.name ?? 'app'),
										ready: false,
										started: true,
										restartCount: 0,
										state: { running: { startedAt: this.stamp() } }
									}
					]
				}
			});
		}
	}

	private storeJob(manifest: Json): void {
		const verdict = this.jobStatus.get(String(manifest.metadata?.name)) ?? 'succeeded';
		this.upsert({
			...manifest,
			metadata: { ...manifest.metadata, creationTimestamp: this.stamp() },
			status:
				verdict === 'succeeded'
					? { succeeded: 1, completionTime: this.stamp(), conditions: [{ type: 'Complete', status: 'True' }] }
					: verdict === 'failed'
						? {
								failed: 1,
								conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded' }]
							}
						: {}
		});

		const label = String(manifest.metadata?.labels?.[APP_LABEL_JOB] ?? '');
		if (!label || !isRunnerJob(manifest)) {
			return;
		}

		const podName = `${String(manifest.metadata?.name)}-pod`;
		const labels = manifest.spec?.template?.metadata?.labels ?? {};
		this.upsert({
			apiVersion: 'v1',
			kind: 'Pod',
			metadata: {
				name: podName,
				namespace: manifest.metadata?.namespace,
				labels,
				creationTimestamp: this.stamp(),
				ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name: manifest.metadata?.name }]
			},
			status: {
				phase: verdict === 'never' ? 'Running' : 'Succeeded',
				containerStatuses:
					verdict === 'never'
						? [
								{
									name: 'runner',
									ready: false,
									started: true,
									restartCount: 0,
									state: { running: { startedAt: this.stamp() } }
								}
							]
						: [
								{
									name: 'runner',
									ready: false,
									started: false,
									restartCount: 0,
									state: {
										terminated: {
											exitCode: verdict === 'succeeded' ? 0 : 1,
											reason: verdict === 'succeeded' ? 'Completed' : 'Error'
										}
									}
								}
							]
			}
		});
		this.logs.set(podName, this.runnerLog.get(label) ?? defaultRunnerLog(label));
	}
}

/** §4.8: a runner Job mounts its request list from an `ew-runner-<hash10>` ConfigMap. */
function isRunnerJob(manifest: Json): boolean {
	const volumes: Json[] = manifest?.spec?.template?.spec?.volumes ?? [];
	return volumes.some((volume) => String(volume?.configMap?.name ?? '').startsWith('ew-runner-'));
}

function matchesSelector(object: Json, labelSelector?: string): boolean {
	if (!labelSelector) {
		return true;
	}
	const labels: Record<string, string> = object.metadata?.labels ?? {};
	return labelSelector.split(',').every((pair) => {
		const [key, value] = pair.split('=');
		return labels[key] === value;
	});
}

const checkLine = (name: string, over: Json = {}): string =>
	JSON.stringify({ kind: 'http', name, status: 200, ok: true, latencyMs: 12, ...over });

/** The probe's one record: `connected: false` is "the policies are enforced" (§4.10). */
const probeLine = (connected: boolean): string =>
	JSON.stringify({ kind: 'isolation-probe', name: 'isolation-probe', status: 0, ok: true, connected, latencyMs: 3 });

function defaultRunnerLog(label: string): string {
	if (label === 'isolation-probe') {
		return probeLine(false);
	}
	if (label === 'smoke' || label === 'hairpin') {
		return checkLine('heartbeat');
	}
	return checkLine(label, { status: 201 });
}

/* ------------------------------------------------------------------------- *
 * The virtual clock and the hooks
 * ------------------------------------------------------------------------- */

class TestClock {
	millis = Date.parse('2026-09-17T10:00:00.000Z');
	readonly now = (): number => this.millis;
	readonly sleep = async (millis: number): Promise<void> => {
		this.millis += millis;
	};
}

interface Recorded {
	phases: string[];
	details: (Record<string, unknown> | undefined)[];
	verify: {
		urls: readonly string[];
		checks: readonly unknown[];
		windowSeconds: number;
		ingressAddress?: { ip?: string; hostname?: string } | null;
	}[];
	cancelChecks: number;
}

interface Harness {
	cluster: FakeCluster;
	clock: TestClock;
	input: AppRenderInput;
	record: Recorded;
	deploy: (overrides?: Partial<AppDeployerOptions>) => Promise<Awaited<ReturnType<AppDeployer['deployApp']>>>;
}

interface HarnessOptions {
	change?: (draft: Json) => void;
	cluster?: FakeCluster;
	cancelled?: () => boolean;
	publicRun?: AppSmokeRun;
	render?: AppDeployerOptions['render'];
	options?: Partial<AppDeployerOptions>;
	/** Which committed golden input to drive; the single-web one by default. */
	fixtureName?: string;
}

const KUBECONFIG = `apiVersion: v1
kind: Config
current-context: kind-app-runtime
clusters:
  - name: kind-app-runtime
    cluster:
      server: https://kind.example.com:6443
      certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSUNlcnQ9PQotLS0tLUVORCBDRVJUSUZJQ0FURS0tLS0tCg==
contexts:
  - name: kind-app-runtime
    context:
      cluster: kind-app-runtime
      user: kind-admin
      namespace: ${NAMESPACE}
users:
  - name: kind-admin
    user:
      token: fixture-placeholder-token
`;

/** §6.1 refuses this one before any client call — `insecure-skip-tls-verify` is never accepted. */
const UNSUPPORTED_KUBECONFIG = KUBECONFIG.replace(
	'certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSUNlcnQ9PQotLS0tLUVORCBDRVJUSUZJQ0FURS0tLS0tCg==',
	'insecure-skip-tls-verify: true'
);

const passingPublicRun = (): AppSmokeRun => ({
	checks: [{ name: 'heartbeat', status: 'passed', httpStatus: 200, latencyMs: 20 }],
	passed: true
});

function harness(options: HarnessOptions = {}): Harness {
	const cluster = options.cluster ?? new FakeCluster();
	const clock = new TestClock();
	const input = draftOf(options.change ?? (() => undefined), options.fixtureName);
	const record: Recorded = { phases: [], details: [], verify: [], cancelChecks: 0 };

	const hooks: AppDeployHooks = {
		onPhase: async (phase, detail) => {
			record.phases.push(phase);
			record.details.push(detail);
		},
		verifyPublic: async (request) => {
			record.verify.push(request);
			return options.publicRun ?? passingPublicRun();
		},
		isCancelled: async () => {
			record.cancelChecks += 1;
			return options.cancelled ? options.cancelled() === true : false;
		}
	};

	return {
		cluster,
		clock,
		input,
		record,
		deploy: (overrides = {}) =>
			new AppDeployer(cluster, {
				now: clock.now,
				sleep: clock.sleep,
				render: options.render,
				...options.options,
				...overrides
			}).deployApp(input, KUBECONFIG, hooks)
	};
}

/** A pull the registry refuses on every retry — containerd's wording for a tag that does not exist. */
const PULL_NOT_FOUND =
	'failed to pull and unpack image "ghcr.io/acme/web:missing": failed to resolve reference "ghcr.io/acme/web:missing": ghcr.io/acme/web:missing: not found';
/** The pull error the managed tier hit on 2026-12-13 — one the kubelet's own retry cured. */
const PULL_UNREACHABLE =
	'failed to pull and unpack image "ghcr.io/acme/web@sha256:2689": failed to copy: httpReadSeeker: failed open: failed to do request: dial tcp [2001:db8::154]:443: connect: network is unreachable';

/** A live version to roll back to: a previous image and a previous env copy (ACC-06-10/15). */
const OLD_IMAGE = `registry.example.com/example-org/analytics@sha256:${'a'.repeat(64)}`;
const OLD_ENV_SECRET = 'app-env-0000000000';

function withLiveVersion(h: Harness): Json {
	return h.cluster.seedLiveDeployment({ image: OLD_IMAGE, envSecret: OLD_ENV_SECRET });
}

/** The new image fails the way `mode` says; the previous one is healthy (ACC-06-10). */
const newImageFails =
	(h: Harness, mode: Readiness) =>
	(manifest: Json): Readiness =>
		imageOf(manifest) === h.input.image.reference ? mode : 'ready';

const preDeployJob = (over: Json = {}): Json => ({
	name: 'migrate',
	when: 'pre-deploy',
	component: 'web',
	command: ['node', 'migrate.js'],
	timeoutSeconds: 300,
	retries: 0,
	...over
});

const postDeployJob = (over: Json = {}): Json => ({
	name: 'seed',
	when: 'post-deploy',
	component: 'web',
	command: ['node', 'seed.js'],
	timeoutSeconds: 300,
	retries: 0,
	...over
});

const phaseAttrs = (h: Harness) => h.record.phases;

/* ------------------------------------------------------------------------- *
 * The task's own cases
 * ------------------------------------------------------------------------- */

describe('T12 — the §5.5 phase machine', () => {
	it('walks §5.5 in order — prepare → pre-deploy jobs → rollout → first-deploy jobs → in-cluster smoke → publish → public smoke → post-deploy jobs → CronJobs → done', async () => {
		const h = harness();

		const result = await h.deploy();

		expect(phaseAttrs(h)).toEqual([
			'prepare',
			'pre-deploy-jobs',
			'rollout',
			'first-deploy-jobs',
			'in-cluster-smoke',
			'publish',
			'public-smoke',
			'post-deploy-jobs',
			'cron',
			'done'
		]);
		expect(result.outcome).toBe('succeeded');
		expect(result.firstDeployJobsCompleted).toBe(true);
		expect(result.isolationEnforced).toBe(true);
		expect(result.ingressAddress).toEqual({ ip: '203.0.113.10' });
		// The App-spec job is a runner Job too (§4.8): its own report is read back from its pod.
		expect(result.jobs.find((job) => job.name === 'set-admin-password')).toMatchObject({
			when: 'first-deploy',
			runName: FIRST_DEPLOY_JOB,
			status: 'succeeded',
			http: { name: 'set-admin-password', status: 'passed', httpStatus: 201 }
		});
		// The smoke and probe runs are reported through `smoke` / `isolationEnforced`, not `jobs[]`.
		expect(result.jobs.map((job) => job.name)).toEqual(['set-admin-password']);
		expect(result.smoke.inCluster[0]).toMatchObject({ name: 'heartbeat', status: 'passed' });
		// `components[]` is the observed state of §4.3's workload, not the input's intent.
		expect(result.components).toEqual([
			{ name: 'web', role: 'web', desired: 1, ready: 1, restarts: 0, oomKilledAt: null }
		]);
	});

	it('waits for every component in parallel, each against its own §5.3 deadline (§5.5)', async () => {
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		const startedAt = h.clock.millis;
		h.cluster.readiness = () => 'never-ready';

		const result = await h.deploy();
		const elapsed = h.clock.millis - startedAt;

		// Both components are applied, and both are observed inside one polling window: the shorter
		// deadline (`admin`, 300 s) trips first — a sequential wait would have stalled on `web` (750 s)
		// and then added 300 s more.
		expect(
			h.cluster
				.appliedNames()
				.filter((name) => name.startsWith('Deployment/'))
				.slice(0, 2)
		).toEqual(['Deployment/web', 'Deployment/admin']);
		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(result.failure?.message).toContain('admin');
		expect(elapsed).toBeGreaterThan(290_000);
		expect(elapsed).toBeLessThan(400_000);
	});

	it('skips the public smoke entirely when §4.11 renders no Ingress, and reports the renderer’s warning', async () => {
		const h = harness({ change: (draft) => void (draft.ingress.className = null) });

		const result = await h.deploy();

		expect(h.cluster.appliedNames()).not.toContain('Ingress/web');
		expect(h.record.verify).toEqual([]);
		expect(phaseAttrs(h)).not.toContain('public-smoke');
		expect(result.warnings.map((warning) => warning.code)).toContain('no_ingress_controller');
		expect(result.ingressAddress).toBeNull();
		expect(result.outcome).toBe('succeeded');
	});

	it('applies the whole run in §5.5’s object order, and the Ingress only after the first-deploy job (ACC-06-11)', async () => {
		const h = harness();

		await h.deploy();

		const applied = h.cluster.appliedNames();
		const job = applied.indexOf(`Job/${FIRST_DEPLOY_JOB}`);
		const smoke = applied.indexOf(`Job/${SMOKE_JOB}`);
		const probe = applied.indexOf(`Job/${PROBE_JOB}`);
		const ingress = applied.indexOf('Ingress/web');

		expect(job).toBeGreaterThanOrEqual(0);
		// §5.5: rollout → first-deploy jobs → in-cluster smoke → isolation probe → publish.
		expect(applied.indexOf('Deployment/web')).toBeLessThan(job);
		expect(job).toBeLessThan(smoke);
		expect(smoke).toBeLessThan(probe);
		expect(probe).toBeLessThan(ingress);
		// …and the Job was *observed complete* before the Ingress was written (ACC-06-11).
		expect(
			h.cluster.indexOfCall((call) => call.op === 'read' && call.kind === 'Job' && call.name === FIRST_DEPLOY_JOB)
		).toBeLessThan(h.cluster.indexOfCall((call) => call.op === 'apply' && call.kind === 'Ingress'));
		// §4.2's prepare order: the namespace and its policies precede the workloads.
		expect(applied.indexOf('Namespace/ew-analytics-0f8e2c1a')).toBeLessThan(applied.indexOf('Deployment/web'));
		expect(applied.indexOf('NetworkPolicy/ew-default-deny')).toBeLessThan(applied.indexOf('Deployment/web'));
	});

	it('renders no first-deploy Job when isFirstDeploymentOnCluster is false, and still runs the smoke checks (ACC-06-11)', async () => {
		const h = harness({ change: (draft) => void (draft.isFirstDeploymentOnCluster = false) });

		const result = await h.deploy();

		expect(phaseAttrs(h)).not.toContain('first-deploy-jobs');
		expect(h.cluster.appliedNames()).not.toContain(`Job/${FIRST_DEPLOY_JOB}`);
		expect(h.cluster.appliedNames()).toContain(`Job/${SMOKE_JOB}`);
		expect(result.outcome).toBe('succeeded');
		// FR-26 #7's later window, not the first publish's.
		expect(h.record.verify[0].windowSeconds).toBe(APP_PUBLIC_SMOKE_WINDOW_LATER_S);
	});

	it('ends `failed` with zero Deployment writes when a pre-deploy job fails (ACC-06-09)', async () => {
		const h = harness({
			change: (draft) => {
				draft.jobs.unshift(preDeployJob(), preDeployJob({ name: 'seed-db' }));
			}
		});
		h.cluster.jobStatus.set(`job-migrate-${DEPLOYMENT_SHORT}`, 'failed');

		const result = await h.deploy();

		expect(result.outcome).toBe('failed');
		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'job_failed' });
		expect(result.failure?.message).toContain('migrate');
		// ACC-06-09: the running app is untouched — not one Deployment write, not one rollback.
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('Deployment/'))).toEqual([]);
		expect(phaseAttrs(h)).toEqual(['prepare', 'pre-deploy-jobs']);
		// The second job is behind the first, in declared order.
		expect(h.cluster.appliedNames()).not.toContain(`Job/job-seed-db-${DEPLOYMENT_SHORT}`);
	});

	it('re-applies the captured templates, the previous env copy and the captured hosts when a component crash-loops (ACC-06-10, ACC-06-15)', async () => {
		const h = harness();
		const live = withLiveVersion(h);
		const liveIngress = h.cluster.seedLiveIngress(['analytics.example.com']);
		h.cluster.readiness = newImageFails(h, 'crash-loop');

		const result = await h.deploy();

		expect(result.outcome).toBe('rolled-back');
		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'crash_loop' });
		expect(phaseAttrs(h)).toContain('rollback');

		const deployments = h.cluster.applied('Deployment');
		expect(deployments).toHaveLength(2);
		// ACC-06-15: image and `envFrom` secret of the version that was running come back verbatim.
		expect(imageOf(deployments[1])).toBe(OLD_IMAGE);
		expect(envFromOf(deployments[1])).toBe(OLD_ENV_SECRET);
		expect(deployments[1].metadata.annotations['ever-works.io/deployment-id']).toBe(
			live.metadata.annotations['ever-works.io/deployment-id']
		);
		// FR-33: the previously published hosts come back too — the captured Ingress, verbatim.
		const ingresses = h.cluster.applied('Ingress');
		expect(ingresses).toHaveLength(1);
		expect(ingresses[0].spec.rules).toEqual(liveIngress.spec.rules);
		expect(result.ingressAddress).toBeNull();
		// Nothing was ever smoked: the rollout failed before those phases.
		expect(result.smoke.inCluster).toEqual([]);
		expect(result.smoke.public).toEqual([]);
	});

	it('quotes the found string when an in-cluster `bodyNotContains` check fails, and rolls back (ACC-06-12)', async () => {
		const h = harness();
		withLiveVersion(h);
		h.cluster.runnerLog.set(
			'smoke',
			checkLine('heartbeat', {
				ok: false,
				status: 200,
				failedExpectation: 'bodyNotContains "welcome"',
				found: '<html><body>unexpected-body</body></html>'
			})
		);

		const result = await h.deploy();

		expect(result.outcome).toBe('rolled-back');
		expect(result.failure).toMatchObject({ phase: 'in-cluster-smoke', code: 'smoke_failed' });
		expect(result.failure?.message).toContain('unexpected-body');
		expect(result.smoke.inCluster[0]).toMatchObject({
			name: 'heartbeat',
			status: 'failed',
			httpStatus: 200,
			failedExpectation: 'bodyNotContains "welcome"',
			found: '<html><body>unexpected-body</body></html>'
		});
		// The Job failed as well (the runner exits 1), and the log reference travels with the failure.
		expect(result.jobs.find((job) => job.name === 'smoke')).toBeUndefined();
		expect(h.cluster.deletedNames()).not.toContain('Deployment/web');
	});

	it('ends `succeeded-with-warnings` with no rollback when the public DNS check does not point at the cluster (ACC-06-13)', async () => {
		const h = harness({
			publicRun: {
				checks: [
					{
						name: 'heartbeat',
						status: 'failed',
						classification: 'dns_not_pointing',
						failedExpectation: 'the host resolves elsewhere'
					}
				],
				passed: false
			}
		});
		withLiveVersion(h);

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded-with-warnings');
		expect(result.warnings.map((warning) => warning.code)).toContain('dns_not_pointing');
		expect(phaseAttrs(h)).not.toContain('rollback');
		expect(h.cluster.applied('Deployment')).toHaveLength(1);
		expect(result.smoke.public[0]).toMatchObject({ name: 'heartbeat', classification: 'dns_not_pointing' });
	});

	it('rolls back when the Ingress cannot be published (FR-26 #6)', async () => {
		const h = harness({ change: (draft) => void (draft.isFirstDeploymentOnCluster = false) });
		withLiveVersion(h);
		h.cluster.applyFails.set('Ingress', new K8sPluginError('APPLY_FAILED', 'the ingress was refused'));

		const result = await h.deploy();

		expect(result.outcome).toBe('rolled-back');
		expect(result.failure).toMatchObject({ phase: 'publish', code: 'publish_failed' });
		expect(imageOf(h.cluster.applied('Deployment')[1])).toBe(OLD_IMAGE);
		// The half-written Ingress is taken back down: there was nothing published before this run.
		expect(h.cluster.deletedNames()).toContain('Ingress/web');
	});

	it('ends `cancelled` when the cancel arrives before anything changed (ACC-06-22)', async () => {
		const h = harness({ cancelled: () => true });
		withLiveVersion(h);

		const result = await h.deploy();

		expect(result.outcome).toBe('cancelled');
		expect(result.cancelReason).toBe('user');
		expect(h.cluster.appliedNames()).toEqual([]);
		expect(h.cluster.deletedNames()).toEqual([]);
		expect(phaseAttrs(h)).toEqual([]);
	});

	it('ends `rolled-back` (cancelled) when the cancel arrives between phases after the components changed (ACC-06-22)', async () => {
		let h: Harness;
		h = harness({ cancelled: () => h.cluster.appliedNames().some((name) => name.startsWith('Deployment/')) });
		withLiveVersion(h);

		const result = await h.deploy();

		expect(result.outcome).toBe('rolled-back');
		expect(result.cancelReason).toBe('user');
		expect(result.failure).toBeUndefined();
		expect(phaseAttrs(h)).toEqual([
			'prepare',
			'pre-deploy-jobs',
			'rollout',
			// The boundary check runs before the next phase is entered, so the cancel is seen here —
			// FR-31's "after components change" case.
			'rollback'
		]);
		expect(imageOf(h.cluster.applied('Deployment')[1])).toBe(OLD_IMAGE);
	});

	it('honours a cancel that arrives during a rollout poll — one is checked on every poll (§5.5, ACC-06-22)', async () => {
		let h: Harness;
		h = harness({
			change: (draft) => void (draft.isFirstDeploymentOnCluster = false),
			cancelled: () => h.cluster.deploymentReadsAfterApply >= 1
		});
		withLiveVersion(h);
		h.cluster.readiness = newImageFails(h, 'never-ready');

		const result = await h.deploy();

		expect(result.outcome).toBe('rolled-back');
		expect(result.cancelReason).toBe('user');
		// The cancel — not a rollout timeout — is what ended the run.
		expect(result.failure).toBeUndefined();
		expect(h.cluster.deploymentReadsAfterApply).toBeGreaterThanOrEqual(1);
		expect(imageOf(h.cluster.applied('Deployment')[1])).toBe(OLD_IMAGE);
	});
});

/* ------------------------------------------------------------------------- *
 * Rollback, first-Deployment handling, the deadline, verification and the seam
 * ------------------------------------------------------------------------- */

describe('T12 — rollback, first-Deployment handling, the deadline and the verification path', () => {
	it('honours skipPreDeployJobs: no pre-deploy Job is rendered and the input’s own image is applied (ACC-06-23)', async () => {
		const h = harness({
			change: (draft) => {
				draft.skipPreDeployJobs = true;
				draft.jobs.unshift(preDeployJob());
			}
		});
		withLiveVersion(h);

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded');
		expect(h.cluster.appliedNames()).not.toContain(`Job/job-migrate-${DEPLOYMENT_SHORT}`);
		// The manual-rollback path deploys the captured build: the image the render input carries.
		expect(imageOf(h.cluster.applied('Deployment')[0])).toBe(h.input.image.reference);
		expect(h.record.phases).toContain('pre-deploy-jobs');
	});

	it('ends `rollback-failed` when the restored version never becomes ready (ACC-06-24, FR-35)', async () => {
		const h = harness();
		withLiveVersion(h);
		h.cluster.readiness = () => 'never-ready';

		const result = await h.deploy();

		expect(result.outcome).toBe('rollback-failed');
		expect(result.failure).toMatchObject({ phase: 'rollback', code: 'rollback_failed' });
		expect(result.failure?.message).toContain('Rollback did not complete');
		expect(phaseAttrs(h)).toContain('rollback');
	});

	it('scales a failed first Deployment to zero when the policy says so, and leaves it standing when it does not (FR-32)', async () => {
		const scaled = harness();
		scaled.cluster.readiness = () => 'crash-loop';

		const failed = await scaled.deploy();

		expect(failed.outcome).toBe('failed');
		expect(failed.failure).toMatchObject({ phase: 'rollout', code: 'crash_loop' });
		const deployments = scaled.cluster.applied('Deployment');
		expect(deployments).toHaveLength(2);
		expect(deployments[1].spec.replicas).toBe(0);
		expect(failed.components[0]).toMatchObject({ name: 'web', desired: 0, ready: 0 });
		expect(scaled.cluster.appliedNames()).not.toContain('Ingress/web');

		const kept = harness({ change: (draft) => void (draft.policy.scaleFailedFirstDeployToZero = false) });
		kept.cluster.readiness = () => 'crash-loop';

		const keptResult = await kept.deploy();

		expect(keptResult.outcome).toBe('failed');
		expect(kept.cluster.applied('Deployment')).toHaveLength(1);
	});

	it('ends the Deployment at the 2 h cap wherever it is reached, rolling back when a version exists (FR-29)', async () => {
		expect(APP_DEPLOY_DEADLINE_MS).toBe(7_200_000);
		const h = harness({ options: { overallDeadlineMs: 1_000 } });
		withLiveVersion(h);
		h.cluster.readiness = newImageFails(h, 'never-ready');

		const result = await h.deploy();

		expect(result.outcome).toBe('rolled-back');
		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'deadline_exceeded' });
		expect(result.failure?.message).toContain('minute limit');
		expect(imageOf(h.cluster.applied('Deployment')[1])).toBe(OLD_IMAGE);
	});

	it('refuses a kubeconfig §6.1 refuses before the first API call (FR-4)', async () => {
		const cluster = new FakeCluster();
		const clock = new TestClock();
		const record: Recorded = { phases: [], details: [], verify: [], cancelChecks: 0 };
		const hooks: AppDeployHooks = {
			onPhase: async (phase) => void record.phases.push(phase),
			verifyPublic: async () => passingPublicRun(),
			isCancelled: async () => false
		};

		await expect(
			new AppDeployer(cluster, { now: clock.now, sleep: clock.sleep }).deployApp(
				baseInput(),
				UNSUPPORTED_KUBECONFIG,
				hooks
			)
		).rejects.toThrow(/insecure-skip-tls-verify/);

		expect(cluster.calls).toEqual([]);
		expect(record.phases).toEqual([]);
	});

	it('runs a `purpose: verification` ref with in-namespace smoke only: no Ingress, no CronJob, no public smoke (T60, §4.12)', async () => {
		const verificationNamespace = verificationNamespaceName(NAMESPACE, 'ffffffff-1111-4222-8333-444444444444', 1);
		expect(verificationNamespace.length).toBeLessThanOrEqual(52);

		const h = harness({
			change: (draft) => {
				draft.purpose = 'verification';
				draft.ttlMinutes = 60;
				draft.ref.namespace = verificationNamespace;
			},
			render: { now: '2026-09-17T10:00:00.000Z' }
		});

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded');
		expect(phaseAttrs(h)).toEqual([
			'prepare',
			'pre-deploy-jobs',
			'rollout',
			'first-deploy-jobs',
			'in-cluster-smoke',
			'done'
		]);
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('Ingress/'))).toEqual([]);
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('CronJob/'))).toEqual([]);
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('PersistentVolumeClaim/'))).toEqual([]);
		expect(h.record.verify).toEqual([]);
		expect(result.smoke.public).toEqual([]);
		expect(result.ingressAddress).toBeNull();

		// §4.12's purpose label and expiry annotation, on the namespace this Deployment applied.
		const namespace = h.cluster.applied('Namespace')[0];
		expect(namespace.metadata.name).toBe(verificationNamespace);
		expect(namespace.metadata.labels['ever-works.io/purpose']).toBe('verification');
		expect(namespace.metadata.annotations['ever-works.io/expires-at']).toBe('2026-09-17T11:00:00.000Z');

		// The smoke run targets the component's Service inside the verification namespace (§4.12).
		const smokeConfigMap = h.cluster
			.appliedRunnerConfigMaps()
			.find((object) => String(object.data?.['requests.json']).includes('"kind":"smoke"'));
		expect(String(smokeConfigMap?.data?.['requests.json'])).toContain(`web.${verificationNamespace}.svc:80`);
		expect(result.isolationEnforced).toBe(true);
	});

	it('runs the verification smoke in-namespace ONLY: `http://<component>.<ns>.svc:80`, no Host override, no public and no hairpin run (T60, §4.12:657-658)', async () => {
		const verificationNamespace = verificationNamespaceName(NAMESPACE, 'ffffffff-1111-4222-8333-444444444444', 1);
		const h = harness({
			change: (draft) => {
				draft.purpose = 'verification';
				draft.ttlMinutes = 60;
				draft.ref.namespace = verificationNamespace;
				// The spec asks for the self-address check; §4.12:658 renders none for a verification.
				draft.network.needsHairpin = true;
			},
			render: { now: '2026-09-17T10:00:00.000Z' }
		});

		const result = await h.deploy();

		const smokeConfigMap = h.cluster
			.appliedRunnerConfigMaps()
			.find((object) => String(object.data?.['requests.json']).includes('"kind":"smoke"'));
		const requests = JSON.parse(String(smokeConfigMap?.data?.['requests.json'])).requests as Json[];
		expect(requests.length).toBeGreaterThan(0);
		// Every RegExp metacharacter escaped, backslash included — not just `.` (CodeQL
		// js/incomplete-sanitization). A namespace is a DNS label, but the matcher should not rely on it.
		const namespacePattern = verificationNamespace.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

		for (const request of requests) {
			// §4.12:657 — `Host: <component>.<ns>.svc`, which for an in-cluster request IS the URL's
			// authority: the runner sets `Host` from the URL unless a request overrides it.
			expect(String(request.url)).toMatch(new RegExp(`^http://web\\.${namespacePattern}\\.svc:80/`));
			const url = new URL(String(request.url));
			expect(url.hostname).toBe(`web.${verificationNamespace}.svc`);
			// `http:` on the default port, so `URL` reports an empty explicit port — the request
			// never leaves the cluster's own DNS.
			expect(url.port).toBe('');
			expect(url.protocol).toBe('http:');
			expect(request.host ?? null).toBeNull();
			// Nothing in the request list can leave the namespace.
			expect(String(request.url)).not.toContain('example.com');
		}

		// No public smoke and no hairpin — and no Ingress that could publish either.
		expect(h.record.verify).toEqual([]);
		expect(result.smoke.public).toEqual([]);
		expect(result.smoke.hairpin).toBeUndefined();
		expect(h.cluster.appliedNames()).not.toContain(`Job/${HAIRPIN_JOB}`);
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('Ingress/'))).toEqual([]);
		expect(h.record.phases).not.toContain('publish');
		expect(h.record.phases).not.toContain('public-smoke');

		// …and the in-cluster smoke really did run, as a Job inside the verification namespace.
		expect(h.cluster.appliedNames()).toContain(`Job/${SMOKE_JOB}`);
		expect(h.cluster.applied('Job').find((job) => job.metadata.name === SMOKE_JOB)?.metadata.namespace).toBe(
			verificationNamespace
		);
		expect(result.smoke.inCluster.length).toBeGreaterThan(0);
	});

	it('reports `isolationEnforced: false` and fails the Deployment when the policy requires enforcement (§4.10)', async () => {
		const h = harness();
		withLiveVersion(h);
		h.cluster.runnerLog.set('isolation-probe', probeLine(true));

		const result = await h.deploy();

		expect(result.isolationEnforced).toBe(false);
		expect(result.outcome).toBe('rolled-back');
		expect(result.failure).toMatchObject({ phase: 'in-cluster-smoke', code: 'isolation_not_enforced' });
	});

	it('reports `isolationEnforced: false` without failing when the target does not require enforcement (§4.10)', async () => {
		const h = harness({ change: (draft) => void (draft.policy.requireIsolationEnforced = false) });
		h.cluster.runnerLog.set('isolation-probe', probeLine(true));

		const result = await h.deploy();

		expect(result.isolationEnforced).toBe(false);
		expect(result.outcome).toBe('succeeded');
	});

	it('never reports `true` for a probe that does not answer: `null` plus the warning (§4.10)', async () => {
		const h = harness();
		h.cluster.jobStatus.set(PROBE_JOB, 'never');

		const result = await h.deploy();

		expect(result.isolationEnforced).toBeNull();
		expect(result.warnings.map((warning) => warning.code)).toContain(APP_ISOLATION_PROBE_INCONCLUSIVE);
		expect(result.outcome).toBe('succeeded-with-warnings');
	});

	it('runs no probe and reports `null` when isolation is off (§4.10)', async () => {
		const h = harness({ change: (draft) => void (draft.network.isolation = false) });

		const result = await h.deploy();

		expect(result.isolationEnforced).toBeNull();
		expect(h.cluster.appliedNames()).not.toContain(`Job/${PROBE_JOB}`);
		expect(result.outcome).toBe('succeeded');
	});

	it('renders the hairpin run after the Ingress apply, and a failing one is a warning, never a rollback (§4.11, T61)', async () => {
		const h = harness({ change: (draft) => void (draft.network.needsHairpin = true) });

		const result = await h.deploy();

		const applied = h.cluster.appliedNames();
		expect(applied).toContain(`Job/${HAIRPIN_JOB}`);
		expect(applied.indexOf(`Job/${HAIRPIN_JOB}`)).toBeGreaterThan(applied.indexOf('Ingress/web'));
		expect(result.smoke.hairpin).toMatchObject({ name: 'heartbeat', status: 'passed' });
		expect(result.outcome).toBe('succeeded');

		const failing = harness({ change: (draft) => void (draft.network.needsHairpin = true) });
		failing.cluster.jobStatus.set(HAIRPIN_JOB, 'failed');
		failing.cluster.runnerLog.set(
			'hairpin',
			checkLine('heartbeat', { ok: false, status: 0, found: 'connect ECONNREFUSED 203.0.113.10:443' })
		);

		const warned = await failing.deploy();

		expect(warned.outcome).toBe('succeeded-with-warnings');
		expect(warned.warnings.map((warning) => warning.code)).toContain(APP_HAIRPIN_UNREACHABLE);
		expect(warned.smoke.hairpin).toMatchObject({
			status: 'failed',
			found: 'connect ECONNREFUSED 203.0.113.10:443'
		});
		expect(phaseAttrs(failing)).not.toContain('rollback');

		const off = harness();
		await off.deploy();
		expect(off.cluster.appliedNames()).not.toContain(`Job/${HAIRPIN_JOB}`);
	});

	it('GCs env Secrets and platform ConfigMaps beyond the three newest ReplicaSets, and Jobs beyond three per name (§4.7, §4.8)', async () => {
		const h = harness();
		const checksum = fixtureChecksum();
		const current = envSecretName(checksum);
		const platform = platformConfigMapName(checksum);
		h.cluster.seed(secretObject(current));
		h.cluster.seed(secretObject('app-env-0000000001'));
		h.cluster.seed(configMapObject(platform));
		h.cluster.seed(configMapObject('app-platform-0000000001'));
		h.cluster.seed(secretObject('unrelated-secret'));
		for (const [index, day] of ['10', '11', '12', '13'].entries()) {
			h.cluster.seed(jobObject(`job-migrate-0000000${index}`, 'migrate', `2026-09-${day}T00:00:00.000Z`));
		}
		h.cluster.seed(jobObject('job-seed-00000000', 'seed', '2026-09-10T00:00:00.000Z'));

		await h.deploy();

		const deleted = h.cluster.deletedNames();
		expect(deleted).toContain('Secret/app-env-0000000001');
		expect(deleted).not.toContain(`Secret/${current}`);
		expect(deleted).toContain('ConfigMap/app-platform-0000000001');
		expect(deleted).not.toContain(`ConfigMap/${platform}`);
		// Never anything without the module's own prefix, and never a Job of a group with ≤ 3 runs.
		expect(deleted).not.toContain('Secret/unrelated-secret');
		expect(deleted).toContain('Job/job-migrate-00000000');
		expect(deleted).not.toContain('Job/job-migrate-00000003');
		expect(deleted).not.toContain('Job/job-seed-00000000');
		expect(asJson(h.record.details.at(-1)?.gc)).toMatchObject({
			secretsDeleted: 1,
			configMapsDeleted: 1,
			jobsDeleted: 1
		});
	});
});

/* ------------------------------------------------------------------------- *
 * FR-26's phase table, one `it` per row (spec.md:372-382)
 * ------------------------------------------------------------------------- */

describe('apply failures are classified by what the API server answered (2026-10-18)', () => {
	// Prod Deployment e4b65cbd: a Job the API server REJECTED (422 Invalid) read
	// `cluster_unreachable`, as if the network were down. A rejection is the object's or the
	// policy's fault; only a call that never got an HTTP answer is an unreachable cluster.
	const invalid = () =>
		new K8sPluginError(
			'UNKNOWN',
			'HTTP-Code: 422 Message: Job.batch "job-migrate-e4b65cbd" is invalid: spec.template.spec.containers[0].volumeMounts[0].name: Not found: "tmp"',
			Object.assign(new Error('Unprocessable Entity'), { code: 422 })
		);

	it.each([
		['a 422 Invalid', 'manifest_invalid', invalid],
		[
			'a 400 BadRequest',
			'manifest_invalid',
			() => new K8sPluginError('UNKNOWN', 'HTTP-Code: 400 Message: the server rejected our request')
		],
		[
			'a 403 from an admission policy',
			'apply_forbidden',
			() =>
				new K8sPluginError(
					'UNAUTHORIZED',
					'secrets is forbidden: ValidatingAdmissionPolicy denied request',
					Object.assign(new Error('Forbidden'), { code: 403 })
				)
		],
		[
			'a refused socket',
			'cluster_unreachable',
			() => new K8sPluginError('CLUSTER_UNREACHABLE', 'connect ECONNREFUSED 192.0.2.1:6443')
		],
		['a 503', 'cluster_unreachable', () => Object.assign(new Error('Service Unavailable'), { code: 503 })]
	] as const)('%s → %s', async (_label, code, error) => {
		const h = harness();
		h.cluster.applyFails.set('Secret', error());

		const result = await h.deploy();

		expect(result.outcome).toBe('failed');
		expect(result.failure).toMatchObject({ phase: 'prepare', code });
	});

	it("reads the status from the error, its `cause`, or the client's `HTTP-Code:` message", () => {
		expect(httpStatusOf(invalid())).toBe(422);
		expect(httpStatusOf(Object.assign(new Error('x'), { statusCode: 403 }))).toBe(403);
		expect(httpStatusOf(new Error('HTTP 400 Bad Request'))).toBe(400);
		expect(httpStatusOf(new Error('connect ECONNREFUSED'))).toBeNull();
		// A string code (a socket's `ECONNRESET`) is not a status.
		expect(httpStatusOf(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBeNull();
	});
});

describe('FR-26 — the phase table', () => {
	it('1 · Prepare namespace, policies, secrets, volumes — 120 s; a failure leaves the running app untouched', async () => {
		expect(APP_PREPARE_DEADLINE_MS).toBe(120_000);

		const failing = harness();
		withLiveVersion(failing);
		failing.cluster.applyFails.set('Secret', new Error('the Secret was refused'));

		const failed = await failing.deploy();

		expect(failed.outcome).toBe('failed');
		expect(failed.failure).toMatchObject({ phase: 'prepare' });
		expect(phaseAttrs(failing)).toEqual(['prepare']);
		expect(failing.cluster.appliedNames().filter((name) => name.startsWith('Deployment/'))).toEqual([]);

		// The row's own budget: applies that together overrun 120 s end the phase.
		const slow = harness();
		slow.cluster.onApply = () => void (slow.clock.millis += 30_000);

		const overran = await slow.deploy();

		expect(overran.failure).toMatchObject({ phase: 'prepare', code: 'deadline_exceeded' });
		expect(overran.outcome).toBe('failed');
	});

	it('1 · a forbidden LimitRange on Your cluster is skipped with `limitrange_forbidden` (§4.2 step 3)', async () => {
		const h = harness();
		h.cluster.applyFails.set('LimitRange', new K8sPluginError('UNAUTHORIZED', 'limitranges is forbidden'));

		const result = await h.deploy();

		expect(result.warnings.map((warning) => warning.code)).toContain(APP_LIMITRANGE_FORBIDDEN);
		expect(result.outcome).toBe('succeeded-with-warnings');
		expect(h.cluster.appliedNames()).toContain('Deployment/web');
	});

	it('2 · Pre-deploy jobs, in declared order — each job’s own timeout; a failure leaves the running app untouched', async () => {
		const h = harness({
			change: (draft) => {
				draft.jobs.unshift(
					preDeployJob({ timeoutSeconds: 10 }),
					preDeployJob({ name: 'seed-db', timeoutSeconds: 600 })
				);
			}
		});
		h.cluster.jobStatus.set(`job-migrate-${DEPLOYMENT_SHORT}`, 'never');

		const result = await h.deploy();

		expect(result.outcome).toBe('failed');
		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'job_failed' });
		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'timeout' });
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('Deployment/'))).toEqual([]);
		// The jobs after the failed one never ran.
		expect(h.cluster.appliedNames()).not.toContain(`Job/job-seed-db-${DEPLOYMENT_SHORT}`);
	});

	it('2 · a §5.1 refusal is not rendered and is reported with the renderer’s own code, never invented', async () => {
		const h = harness({
			change: (draft) => {
				// An `http` job whose `authEnv` has no value: T7 draws nothing for it (§4.9/§5.1).
				const job = draft.jobs.find((entry: Json) => entry.when === 'first-deploy');
				job.http.authEnv = 'NOT_SET_ANYWHERE';
			}
		});

		const result = await h.deploy();

		expect(h.cluster.appliedNames()).not.toContain(`Job/${FIRST_DEPLOY_JOB}`);
		expect(result.warnings.map((warning) => warning.code)).toContain('job_auth_env_unset');
		expect(result.outcome).toBe('succeeded-with-warnings');
	});

	it('3 · Components roll out — the per-component deadline; Failed on a first Deployment, rolled back otherwise', async () => {
		const first = harness({ change: (draft) => void (draft.policy.scaleFailedFirstDeployToZero = false) });
		first.cluster.readiness = () => 'never-ready';

		const failed = await first.deploy();

		expect(failed.outcome).toBe('failed');
		expect(failed.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(failed.failure?.message).toContain('750 s');
		// FR-32: Your cluster keeps the unpublished workload for inspection.
		expect(first.cluster.applied('Deployment')).toHaveLength(1);

		const second = harness();
		withLiveVersion(second);
		second.cluster.readiness = newImageFails(second, 'never-ready');

		const rolled = await second.deploy();

		expect(rolled.outcome).toBe('rolled-back');
		expect(rolled.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
	});

	it('4 · First-deploy jobs — each job’s timeout; on failure the app is not published', async () => {
		const first = harness();
		first.cluster.jobStatus.set(FIRST_DEPLOY_JOB, 'failed');

		const failed = await first.deploy();

		expect(failed.outcome).toBe('failed');
		expect(failed.failure).toMatchObject({ phase: 'first-deploy-jobs', code: 'job_failed' });
		expect(first.cluster.appliedNames().filter((name) => name.startsWith('Ingress/'))).toEqual([]);
		expect(phaseAttrs(first)).not.toContain('in-cluster-smoke');

		const second = harness();
		withLiveVersion(second);
		second.cluster.jobStatus.set(FIRST_DEPLOY_JOB, 'failed');

		const rolled = await second.deploy();

		expect(rolled.outcome).toBe('rolled-back');
		expect(rolled.failure).toMatchObject({ phase: 'first-deploy-jobs', code: 'job_failed' });
	});

	it('5 · In-cluster smoke — 120 s window; rollback, or Failed with nothing published on a first Deployment', async () => {
		const failing = harness();
		failing.cluster.runnerLog.set('smoke', checkLine('heartbeat', { ok: false, failedExpectation: 'status 500' }));

		const failed = await failing.deploy();

		expect(failed.outcome).toBe('failed');
		expect(failed.failure).toMatchObject({ phase: 'in-cluster-smoke', code: 'smoke_failed' });
		expect(failing.cluster.appliedNames().filter((name) => name.startsWith('Ingress/'))).toEqual([]);
		// The runner's own window is §5.3's 120 s plus the 30 s the renderer adds (§4.8).
		const smokeJob = failing.cluster.applied('Job').find((object) => object.metadata.name === SMOKE_JOB);
		expect(smokeJob?.spec.activeDeadlineSeconds).toBe(150);

		const second = harness();
		withLiveVersion(second);
		second.cluster.runnerLog.set('smoke', checkLine('heartbeat', { ok: false, failedExpectation: 'status 500' }));

		const rolled = await second.deploy();

		expect(rolled.outcome).toBe('rolled-back');
		expect(rolled.failure).toMatchObject({ phase: 'in-cluster-smoke', code: 'smoke_failed' });
	});

	it('6 · Publish domains — 60 s for the address the controller hands out; a failure rolls back', async () => {
		expect(APP_PUBLISH_DEADLINE_MS).toBe(60_000);
		const h = harness();

		const result = await h.deploy();

		expect(result.ingressAddress).toEqual({ ip: '203.0.113.10' });
		// The address is read back *after* the apply — the 60 s the row gives the phase.
		const apply = h.cluster.indexOfCall((call) => call.op === 'apply' && call.kind === 'Ingress');
		const addressRead = h.cluster.calls.findIndex(
			(call, index) => index > apply && call.op === 'read' && call.kind === 'Ingress'
		);
		expect(apply).toBeGreaterThanOrEqual(0);
		expect(addressRead).toBeGreaterThan(apply);
	});

	it('7 · Public smoke and self-address check — 600 s on the first publish, 180 s afterwards; Live with warnings', async () => {
		expect(APP_PUBLIC_SMOKE_WINDOW_S).toBe(600);
		expect(APP_PUBLIC_SMOKE_WINDOW_LATER_S).toBe(180);

		const first = harness();
		await first.deploy();
		expect(first.record.verify[0].windowSeconds).toBe(APP_PUBLIC_SMOKE_WINDOW_S);
		expect(first.record.verify[0].urls).toEqual(['https://analytics.example.com']);

		const later = harness({ change: (draft) => void (draft.isFirstDeploymentOnCluster = false) });
		await later.deploy();
		expect(later.record.verify[0].windowSeconds).toBe(APP_PUBLIC_SMOKE_WINDOW_LATER_S);
	});

	it('7 · hands the platform the address the Ingress reported, which its DNS check compares with (stage 2026-12-13)', async () => {
		// The address was read in `publish` and returned in the result, but never given to
		// `verifyPublic`: the platform refused every public check for want of it and the first
		// Deployment waited out the whole 600 s window.
		const reported = harness();
		const result = await reported.deploy();
		expect(reported.record.verify[0].ingressAddress).toEqual({ ip: '203.0.113.10' });
		expect(reported.record.verify[0].ingressAddress).toEqual(result.ingressAddress);

		// A controller that never reports one: `null`, never a guessed or stale address.
		const silent = harness();
		silent.cluster.ingressAddress = null;
		await silent.deploy();
		expect(silent.record.verify).toHaveLength(1);
		expect(silent.record.verify[0].ingressAddress).toBeNull();
	});

	it('8 · Post-deploy jobs — each job’s timeout; a failure is Live with warnings', async () => {
		const h = harness({ change: (draft) => void draft.jobs.push(postDeployJob()) });
		h.cluster.jobStatus.set(`job-seed-${DEPLOYMENT_SHORT}`, 'failed');

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded-with-warnings');
		expect(result.warnings.map((warning) => warning.code)).toContain('job_failed');
		expect(result.jobs.find((job) => job.name === 'seed')).toMatchObject({
			when: 'post-deploy',
			status: 'failed'
		});
		expect(phaseAttrs(h)).not.toContain('rollback');
		expect(h.cluster.deletedNames()).not.toContain('Deployment/web');
	});

	it('9 · Scheduled calls applied — 60 s; a failure is Live with warnings', async () => {
		expect(APP_CRON_DEADLINE_MS).toBe(60_000);
		const h = harness({
			change: (draft) =>
				void draft.cron.push({
					name: 'ping',
					schedule: '*/5 * * * *',
					component: 'web',
					command: ['node', 'ping.js'],
					timeoutSeconds: 300,
					concurrency: 'forbid'
				})
		});
		h.cluster.applyFails.set('CronJob', new Error('the CronJob was refused'));

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded-with-warnings');
		expect(result.warnings.map((warning) => warning.code)).toContain('job_failed');
		expect(phaseAttrs(h)).not.toContain('rollback');

		const applied = harness({
			change: (draft) =>
				void draft.cron.push({
					name: 'ping',
					schedule: '*/5 * * * *',
					component: 'web',
					command: ['node', 'ping.js']
				})
		});
		const ok = await applied.deploy();
		expect(ok.outcome).toBe('succeeded');
		expect(applied.cluster.appliedNames()).toContain('CronJob/cron-ping');
	});
});

/* ------------------------------------------------------------------------- *
 * Objects the GC tests seed — §4.1's labels, nothing else
 * ------------------------------------------------------------------------- */

function workLabels(): Json {
	return { [APP_LABEL_WORK_ID]: WORK_ID, 'ever-works.io/kind': 'app' };
}

function secretObject(name: string): Json {
	return { apiVersion: 'v1', kind: 'Secret', metadata: { name, namespace: NAMESPACE, labels: workLabels() } };
}

function configMapObject(name: string): Json {
	return { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, namespace: NAMESPACE, labels: workLabels() } };
}

function jobObject(name: string, label: string, creationTimestamp: string): Json {
	return {
		apiVersion: 'batch/v1',
		kind: 'Job',
		metadata: {
			name,
			namespace: NAMESPACE,
			labels: { ...workLabels(), [APP_LABEL_JOB]: label },
			creationTimestamp
		}
	};
}

/* ------------------------------------------------------------------------- *
 * The image-pull allowance (plan §5.4; stage, 2026-12-13)
 * ------------------------------------------------------------------------- */

describe('a component’s deadline does not count its image download (plan §5.4, stage 2026-12-13)', () => {
	/** What the cluster shows for one component at `elapsedMs`; `null` means "as the fake stored it". */
	type Shown = { waiting?: Json; conditions?: Json[] } | null;

	/**
	 * Rewrite what the cluster answers for `component` while `shown(elapsed)` is not `null`: the
	 * Deployment is not available yet, and its pod's container is waiting (or, without `waiting`,
	 * running but not ready).
	 */
	function showing(h: Harness, component: string, shown: (elapsedMs: number) => Shown): void {
		const startedAt = h.clock.millis;
		const read = h.cluster.readObject.bind(h.cluster);
		const list = h.cluster.listObjects.bind(h.cluster);

		h.cluster.readObject = (async (...args: unknown[]) => {
			const object = await (read as (...a: unknown[]) => Promise<Json | null>)(...args);
			const state = shown(h.clock.millis - startedAt);
			if (!object || !state || args[2] !== 'Deployment' || args[4] !== component || !object.status) {
				return object;
			}
			const replicas = Number(object.spec?.replicas ?? 1);
			return {
				...object,
				status: {
					...object.status,
					readyReplicas: 0,
					availableReplicas: 0,
					unavailableReplicas: replicas,
					conditions: state.conditions ?? []
				}
			};
		}) as typeof h.cluster.readObject;

		h.cluster.listObjects = (async (...args: unknown[]) => {
			const objects = await (list as (...a: unknown[]) => Promise<Json[]>)(...args);
			const state = shown(h.clock.millis - startedAt);
			if (!state || args[2] !== 'Pod' || args[4] !== `${APP_LABEL_COMPONENT}=${component}`) {
				return objects;
			}
			return objects.map((pod) => ({
				...pod,
				status: {
					phase: state.waiting ? 'Pending' : 'Running',
					containerStatuses: [
						{
							name: component,
							ready: false,
							started: !state.waiting,
							restartCount: 0,
							state: state.waiting
								? { waiting: state.waiting }
								: { running: { startedAt: '2026-09-17T10:06:00.000Z' } }
						}
					]
				}
			}));
		}) as typeof h.cluster.listObjects;
	}

	const CREATING = { reason: 'ContainerCreating' };
	const EXCEEDED = [{ type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' }];

	it('lets a component whose image took six minutes to pull roll out, on a 300 s deadline', async () => {
		// Deployment 25e07f62: `worker` (no probes, the 300 s floor) sat in ContainerCreating while
		// 3.04 GB came down, the Deployment failed at 300 s and the healthy components went with it.
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		const startedAt = h.clock.millis;
		showing(h, 'admin', (elapsed) => (elapsed < 360_000 ? { waiting: CREATING } : null));

		const result = await h.deploy();

		expect(result.failure).toBeUndefined();
		expect(['succeeded', 'succeeded-with-warnings']).toContain(result.outcome);
		expect(h.clock.millis - startedAt).toBeGreaterThanOrEqual(360_000);
	});

	it('leaves the app its whole deadline to start once the image has arrived', async () => {
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		const startedAt = h.clock.millis;
		// 360 s of pulling, then a container that runs and never becomes ready.
		showing(h, 'admin', (elapsed) => (elapsed < 360_000 ? { waiting: CREATING } : {}));

		const result = await h.deploy();
		const elapsed = h.clock.millis - startedAt;

		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(result.failure?.message).toContain("Component 'admin'");
		expect(result.failure?.message).toMatch(/its 300 s deadline, after 3[56]\d s more for its image to be pulled/);
		expect(elapsed).toBeGreaterThanOrEqual(650_000);
		expect(elapsed).toBeLessThan(680_000);
	});

	it('extends the deadline by no more than the allowance when the image never arrives', async () => {
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		const startedAt = h.clock.millis;
		showing(h, 'admin', () => ({ waiting: CREATING }));

		const result = await h.deploy();
		const elapsed = h.clock.millis - startedAt;

		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(result.failure?.message).toContain(
			`after ${APP_ROLLOUT_IMAGE_PULL_S} s more for its image to be pulled`
		);
		expect(elapsed).toBeGreaterThanOrEqual((300 + APP_ROLLOUT_IMAGE_PULL_S) * 1_000);
		expect(elapsed).toBeLessThan((300 + APP_ROLLOUT_IMAGE_PULL_S) * 1_000 + 30_000);
	});

	it('honours `imagePullSeconds`', async () => {
		const h = harness({ fixtureName: TWO_WEB_FIXTURE, options: { imagePullSeconds: 60 } });
		const startedAt = h.clock.millis;
		showing(h, 'admin', () => ({ waiting: CREATING }));

		const result = await h.deploy();
		const elapsed = h.clock.millis - startedAt;

		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(elapsed).toBeGreaterThanOrEqual(360_000);
		expect(elapsed).toBeLessThan(390_000);
	});

	it('does not take the Deployment’s own ProgressDeadlineExceeded as the verdict while the allowance applies', async () => {
		// The rendered `progressDeadlineSeconds` is the deadline without the allowance, so the
		// Deployment controller reports the condition at 300 s while the image is still coming.
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		showing(h, 'admin', (elapsed) =>
			elapsed < 360_000 ? { waiting: CREATING, conditions: elapsed >= 300_000 ? EXCEEDED : [] } : null
		);

		const result = await h.deploy();

		expect(result.failure).toBeUndefined();
	});

	it('still takes that condition as the verdict for a component that never waited for an image', async () => {
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		const startedAt = h.clock.millis;
		showing(h, 'admin', (elapsed) => ({ conditions: elapsed >= 100_000 ? EXCEEDED : [] }));

		const result = await h.deploy();

		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(h.clock.millis - startedAt).toBeLessThan(120_000);
	});

	it('keeps a component that is not waiting for an image on its own deadline', async () => {
		const h = harness({ fixtureName: TWO_WEB_FIXTURE });
		const startedAt = h.clock.millis;
		showing(h, 'admin', () => ({}));

		const result = await h.deploy();
		const elapsed = h.clock.millis - startedAt;

		expect(result.failure).toMatchObject({ phase: 'rollout', code: 'rollout_timeout' });
		expect(result.failure?.message).toContain('within its 300 s deadline (FR-26 #3');
		expect(elapsed).toBeGreaterThanOrEqual(300_000);
		expect(elapsed).toBeLessThan(330_000);
	});

	it('fails a pull the registry refused at 180 s, and one the kubelet retries only at the allowance', async () => {
		const refused = harness({ fixtureName: TWO_WEB_FIXTURE });
		const refusedAt = refused.clock.millis;
		showing(refused, 'admin', () => ({ waiting: { reason: 'ErrImagePull', message: PULL_NOT_FOUND } }));

		const first = await refused.deploy();

		expect(first.failure).toMatchObject({ phase: 'rollout', code: 'image_pull' });
		expect(refused.clock.millis - refusedAt).toBeGreaterThanOrEqual(180_000);
		expect(refused.clock.millis - refusedAt).toBeLessThan(210_000);

		const retried = harness({ fixtureName: TWO_WEB_FIXTURE });
		const retriedAt = retried.clock.millis;
		showing(retried, 'admin', (elapsed) => ({
			waiting:
				elapsed < 10_000
					? { reason: 'ErrImagePull', message: PULL_UNREACHABLE }
					: { reason: 'ImagePullBackOff', message: 'Back-off pulling image' }
		}));

		const second = await retried.deploy();

		expect(second.failure).toMatchObject({ phase: 'rollout', code: 'image_pull' });
		expect(retried.clock.millis - retriedAt).toBeGreaterThanOrEqual(APP_ROLLOUT_IMAGE_PULL_S * 1_000);
		expect(retried.clock.millis - retriedAt).toBeLessThan(APP_ROLLOUT_IMAGE_PULL_S * 1_000 + 30_000);
	});
});

/* ------------------------------------------------------------------------- *
 * A Job whose pod can never start fails fast (prod `cal-e2e`, 2026-10-18)
 * ------------------------------------------------------------------------- */

describe('a Job whose pod can never start fails with the rollout’s own code (2026-10-18)', () => {
	const MIGRATE_JOB = `job-migrate-${DEPLOYMENT_SHORT}`;
	const ROOT_KUBELET_MESSAGE = `Error: container has runAsNonRoot and image will run as root (pod: "${MIGRATE_JOB}-x7k2p_${NAMESPACE}(0a1b2c3d-1111-4a2b-9c3d-4e5f60718293)", container: migrate)`;

	/** The Job controller's pod for `jobName`, its one container waiting the way kubelet left it. */
	const waitingJobPod = (manifest: Json, waiting: Json, owner = String(manifest.metadata?.name)): Json => ({
		apiVersion: 'v1',
		kind: 'Pod',
		metadata: {
			name: `${owner}-x7k2p`,
			namespace: NAMESPACE,
			labels: { ...(manifest.spec?.template?.metadata?.labels ?? {}), 'batch.kubernetes.io/job-name': owner },
			creationTimestamp: '2026-09-17T10:00:00.000Z',
			ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name: owner }]
		},
		status: {
			phase: 'Pending',
			containerStatuses: [{ name: 'migrate', ready: false, restartCount: 0, state: { waiting } }]
		}
	});

	/** A pre-deploy `migrate` job with prod's 1800 s timeout whose pod sits in `waiting`. */
	function stuckMigrate(waiting: Json, owner?: string, timeoutSeconds = 1800): Harness {
		const h = harness({
			change: (draft) => {
				draft.jobs.unshift(preDeployJob({ timeoutSeconds }));
			}
		});
		h.cluster.jobStatus.set(MIGRATE_JOB, 'never');
		h.cluster.onApply = (manifest) => {
			if (manifest.kind === 'Job' && manifest.metadata?.name === MIGRATE_JOB) {
				h.cluster.seed(waitingJobPod(manifest, waiting, owner));
			}
		};
		return h;
	}

	/** From `afterMs` on, the Job's pod shows `waiting` instead of what it was seeded with. */
	function waitingAfter(h: Harness, afterMs: number, waiting: Json): void {
		const startedAt = h.clock.millis;
		const list = h.cluster.listObjects.bind(h.cluster);
		h.cluster.listObjects = (async (...args: unknown[]) => {
			const objects = await (list as (...a: unknown[]) => Promise<Json[]>)(...args);
			if (args[2] !== 'Pod' || h.clock.millis - startedAt < afterMs) {
				return objects;
			}
			return objects.map((pod) => ({
				...pod,
				status: {
					phase: 'Pending',
					containerStatuses: [{ name: 'migrate', ready: false, restartCount: 0, state: { waiting } }]
				}
			}));
		}) as typeof h.cluster.listObjects;
	}

	it('ends `managed_root_forbidden` on the first poll — not after the 1800 s job timeout — and says how to fix it', async () => {
		const h = stuckMigrate({ reason: 'CreateContainerConfigError', message: ROOT_KUBELET_MESSAGE });
		const startedAt = h.clock.millis;

		const result = await h.deploy();

		expect(result.outcome).toBe('failed');
		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'managed_root_forbidden' });
		expect(result.failure?.message).toContain("Job 'migrate'");
		expect(result.failure?.message).toContain('image will run as root');
		expect(result.failure?.message).toContain('USER');
		expect(result.failure?.message).toContain('components[].runAsUser');
		// The code and the fix come first, so `lastError`'s 500 characters never cut them off.
		const message = result.failure?.message ?? '';
		expect(message.indexOf('works.yml')).toBeLessThan(500);
		expect(message.indexOf('works.yml')).toBeLessThan(message.indexOf('Kubelet:'));
		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'failed' });
		expect(h.clock.millis - startedAt).toBeLessThan(60_000);
		// ACC-06-09 still holds: a pre-deploy failure leaves the running app untouched.
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('Deployment/'))).toEqual([]);
		expect(phaseAttrs(h)).toEqual(['prepare', 'pre-deploy-jobs']);
	});

	it('ends `image_user_unverifiable` for an image whose USER is a name', async () => {
		const h = stuckMigrate({
			reason: 'CreateContainerConfigError',
			message: 'Error: image has non-numeric user (nextjs), cannot verify user is non-root'
		});

		const result = await h.deploy();

		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'image_user_unverifiable' });
		expect(result.failure?.message).toContain('numeric');
	});

	it('ends `image_pull` after §5.4’s 180 s window for a pull the registry refused, long before the job timeout', async () => {
		const h = stuckMigrate({
			reason: 'ImagePullBackOff',
			message: `Back-off pulling image "ghcr.io/acme/web:missing": ErrImagePull: ${PULL_NOT_FOUND}`
		});
		const startedAt = h.clock.millis;

		const result = await h.deploy();

		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'image_pull' });
		const elapsed = h.clock.millis - startedAt;
		expect(elapsed).toBeGreaterThanOrEqual(180_000);
		expect(elapsed).toBeLessThan(300_000);
	});

	it('remembers a refusal seen as `ErrImagePull` once the kubelet shows only its back-off', async () => {
		// Before Kubernetes 1.32 the back-off message names no cause; the deployer keeps the last one.
		const h = stuckMigrate({ reason: 'ErrImagePull', message: PULL_NOT_FOUND });
		const startedAt = h.clock.millis;
		waitingAfter(h, 10_000, { reason: 'ImagePullBackOff', message: 'Back-off pulling image' });

		const result = await h.deploy();

		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'image_pull' });
		const elapsed = h.clock.millis - startedAt;
		expect(elapsed).toBeGreaterThanOrEqual(180_000);
		expect(elapsed).toBeLessThan(300_000);
	});

	it('gives a pull the kubelet is still retrying the image-pull window, then ends `image_pull`', async () => {
		const h = stuckMigrate({ reason: 'ImagePullBackOff', message: 'Back-off pulling image' });
		const startedAt = h.clock.millis;

		const result = await h.deploy();

		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'image_pull' });
		const elapsed = h.clock.millis - startedAt;
		expect(elapsed).toBeGreaterThanOrEqual(APP_ROLLOUT_IMAGE_PULL_S * 1_000);
		expect(elapsed).toBeLessThan(APP_ROLLOUT_IMAGE_PULL_S * 1_000 + 60_000);
	});

	it('does not fail a Job at 180 s for one pull error in front of a large image (stage 2026-12-13)', async () => {
		// Deployment 4ddae1fa: the first pull of a 3.08 GB image failed with "network is unreachable",
		// the kubelet's retry delivered it after 5.4 minutes, and the platform had already failed the
		// Deployment at 180 s with `image_pull`.
		const h = stuckMigrate({ reason: 'ErrImagePull', message: PULL_UNREACHABLE });
		const startedAt = h.clock.millis;
		waitingAfter(h, 10_000, { reason: 'ImagePullBackOff', message: 'Back-off pulling image' });
		const readJob = h.cluster.readObject.bind(h.cluster);
		h.cluster.readObject = (async (...args: unknown[]) => {
			const object = await (readJob as (...a: unknown[]) => Promise<Json | null>)(...args);
			if (!object || args[2] !== 'Job' || args[4] !== MIGRATE_JOB || h.clock.millis - startedAt < 324_000) {
				return object;
			}
			return { ...object, status: { succeeded: 1, conditions: [{ type: 'Complete', status: 'True' }] } };
		}) as typeof h.cluster.readObject;

		const result = await h.deploy();

		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'succeeded' });
		expect(result.failure?.phase).not.toBe('pre-deploy-jobs');
		expect(h.clock.millis - startedAt).toBeGreaterThanOrEqual(324_000);
	});

	it('names the pull failure when the Job’s own deadline is SHORTER than the 180 s window (prod 2026-10-18)', async () => {
		// A 120 s migrate stuck in ImagePullBackOff (a private image the pull credential could not
		// read) used to end as `Job 'migrate' ended timeout` / `job_failed`.
		const h = stuckMigrate({ reason: 'ImagePullBackOff', message: 'Back-off pulling image' }, undefined, 120);

		const result = await h.deploy();

		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'image_pull' });
		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'timeout' });
	});

	it('drops an earlier waiting reason once the pod has recovered (no stale image_pull)', async () => {
		const h = stuckMigrate({ reason: 'ImagePullBackOff', message: 'Back-off pulling image' }, undefined, 120);
		// After the first observation the pod starts (Running, no waiting state) but the Job still
		// runs out its 120 s deadline: the verdict must be the plain timeout, not a stale pull failure.
		let polls = 0;
		const listPods = h.cluster.listObjects?.bind(h.cluster);
		if (listPods) {
			h.cluster.listObjects = (async (...args: unknown[]) => {
				const pods = (await (listPods as (...a: unknown[]) => Promise<Json[]>)(...args)) as Json[];
				if (args[2] !== 'Pod') return pods;
				polls += 1;
				if (polls <= 3) return pods;
				return pods.map((pod) => ({
					...pod,
					status: {
						phase: 'Running',
						containerStatuses: [{ name: 'migrate', ready: true, restartCount: 0, state: { running: {} } }]
					}
				}));
			}) as typeof h.cluster.listObjects;
		}

		const result = await h.deploy();

		expect(polls).toBeGreaterThan(1);
		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'job_failed' });
		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'timeout' });
	});

	it('does not judge this run’s Job by a pod of another Job that shares its `ever-works.io/job` label', async () => {
		const h = stuckMigrate(
			{ reason: 'CreateContainerConfigError', message: ROOT_KUBELET_MESSAGE },
			'job-migrate-00000000'
		);

		const result = await h.deploy();

		// The kept run's pod is not this Job's: the wait runs to the Job's own timeout, as before.
		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'job_failed' });
		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'timeout' });
	});
});

/* ------------------------------------------------------------------------- *
 * `jobs[].expectsWork` — a Job that exits 0 having done nothing (2026-10-21)
 * ------------------------------------------------------------------------- */

describe('`jobs[].expectsWork`: a Job that exits 0 must also report the work it did', () => {
	const MIGRATE_JOB = `job-migrate-${DEPLOYMENT_SHORT}`;

	/** The Job controller's pod for `manifest`, its container terminated 0 with `message` (or none). */
	const completedJobPod = (manifest: Json, message?: string): Json => ({
		apiVersion: 'v1',
		kind: 'Pod',
		metadata: {
			name: `${String(manifest.metadata?.name)}-q9w8e`,
			namespace: NAMESPACE,
			labels: {
				...(manifest.spec?.template?.metadata?.labels ?? {}),
				'batch.kubernetes.io/job-name': String(manifest.metadata?.name)
			},
			creationTimestamp: '2026-09-17T10:00:00.000Z',
			ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name: manifest.metadata?.name }]
		},
		status: {
			phase: 'Succeeded',
			containerStatuses: [
				{
					name: 'web',
					ready: false,
					restartCount: 0,
					state: { terminated: { reason: 'Completed', exitCode: 0, ...(message ? { message } : {}) } }
				}
			]
		}
	});

	function migrate(job: Json, message?: string): Harness {
		const h = harness({
			change: (draft) => {
				draft.jobs.unshift(preDeployJob(job));
			}
		});
		h.cluster.onApply = (manifest) => {
			if (manifest.kind === 'Job' && manifest.metadata?.name === MIGRATE_JOB) {
				h.cluster.seed(completedJobPod(manifest, message));
			}
		};
		return h;
	}

	it('fails a pre-deploy Job that declared `expectsWork` and reported nothing, before any Deployment write', async () => {
		const h = migrate({ expectsWork: true });

		const result = await h.deploy();

		expect(result.outcome).toBe('failed');
		expect(result.failure).toMatchObject({ phase: 'pre-deploy-jobs', code: 'job_failed' });
		expect(result.failure?.message).toContain("Job 'migrate' exited 0 but reported no work");
		expect(result.failure?.message).toContain('/dev/termination-log');
		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'failed' });
		expect(h.cluster.appliedNames().filter((name) => name.startsWith('Deployment/'))).toEqual([]);
	});

	it('passes a Job that declared `expectsWork` and reported its work', async () => {
		const h = migrate({ expectsWork: true }, 'applied 3 migrations');

		const result = await h.deploy();

		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'succeeded' });
		expect(result.failure?.phase).not.toBe('pre-deploy-jobs');
	});

	it('renders the report contract only for a Job that declares it', async () => {
		const declared = migrate({ expectsWork: true }, 'ok');
		await declared.deploy();
		const container = declared.cluster.applied('Job').find((job) => job.metadata.name === MIGRATE_JOB)?.spec
			.template.spec.containers[0];
		expect(container.terminationMessagePath).toBe('/dev/termination-log');
		expect(container.terminationMessagePolicy).toBe('File');
		expect(container.env).toEqual(
			expect.arrayContaining([{ name: 'EVER_WORKS_JOB_REPORT_PATH', value: '/dev/termination-log' }])
		);

		const silent = migrate({});
		await silent.deploy();
		const plain = silent.cluster.applied('Job').find((job) => job.metadata.name === MIGRATE_JOB)?.spec.template.spec
			.containers[0];
		expect(plain.terminationMessagePath).toBeUndefined();
		expect(plain.env).toBeUndefined();
	});

	it('leaves a Job that does not declare `expectsWork` exactly as before (exit 0 is a success)', async () => {
		const h = migrate({});

		const result = await h.deploy();

		expect(result.jobs[0]).toMatchObject({ name: 'migrate', status: 'succeeded' });
	});
});

/* ------------------------------------------------------------------------- *
 * APW-15 — the live claims, read once before the render (§4.6)
 * ------------------------------------------------------------------------- */

describe('APW-15 — the deployer reads the live claims before it renders (§4.6)', () => {
	/** The single-web input with two volumes on `web`: claims `web-data` and `web-cache`. */
	const withVolumes =
		(dataSize = '2Gi') =>
		(draft: Json): void => {
			draft.components[0].volumes = [
				{ name: 'data', path: '/data', size: dataSize, backup: true },
				{ name: 'cache', path: '/cache', size: '1Gi', backup: false }
			];
		};

	const liveClaim = (name: string, spec: Json): Json => ({
		apiVersion: 'v1',
		kind: 'PersistentVolumeClaim',
		metadata: { name, namespace: NAMESPACE },
		spec: { accessModes: ['ReadWriteOnce'], ...spec },
		status: { phase: 'Bound', capacity: { storage: '8Gi' } }
	});

	const claimLists = (h: Harness) =>
		h.cluster.calls.filter((call) => call.op === 'list' && call.kind === 'PersistentVolumeClaim');
	const appliedClaim = (h: Harness, name: string): Json | undefined =>
		h.cluster.applied('PersistentVolumeClaim').find((object) => object.metadata?.name === name);
	const unknownWarnings = (result: { warnings: readonly { code: string; message: string }[] }) =>
		result.warnings.filter((warning) => warning.code === APP_VOLUME_STATE_UNKNOWN);

	/** Every claim list fails with `error`; every other list answers from the fake cluster. */
	function failClaimList(h: Harness, answer: () => Promise<never>): void {
		const list = h.cluster.listObjects.bind(h.cluster);
		h.cluster.listObjects = (async (...args: unknown[]) => {
			if (args[2] === 'PersistentVolumeClaim') {
				h.cluster.calls.push({ op: 'list', apiVersion: 'v1', kind: 'PersistentVolumeClaim' });
				return answer();
			}
			return (list as (...rest: unknown[]) => Promise<unknown[]>)(...args);
		}) as typeof h.cluster.listObjects;
	}

	it('list ok: an existing claim keeps its live class, a new claim gets the plugin default', async () => {
		const h = harness({ change: withVolumes(), render: { storageClassName: 'fast-ssd' } });
		h.cluster.seed(
			liveClaim('web-data', { resources: { requests: { storage: '2Gi' } }, storageClassName: 'standard' })
		);

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded');
		expect(claimLists(h)).toHaveLength(1);
		expect(appliedClaim(h, 'web-data')?.spec.storageClassName).toBe('standard');
		expect(appliedClaim(h, 'web-cache')?.spec.storageClassName).toBe('fast-ssd');
		expect(unknownWarnings(result)).toEqual([]);
	});

	it('list ok: a live "" class stays "", and a live claim without a class gets none', async () => {
		const h = harness({ change: withVolumes(), render: { storageClassName: 'fast-ssd' } });
		h.cluster.seed(liveClaim('web-data', { resources: { requests: { storage: '2Gi' } }, storageClassName: '' }));
		h.cluster.seed(liveClaim('web-cache', { resources: { requests: { storage: '1Gi' } } }));

		await h.deploy();

		expect(appliedClaim(h, 'web-data')?.spec.storageClassName).toBe('');
		expect(appliedClaim(h, 'web-cache')?.spec).not.toHaveProperty('storageClassName');
	});

	it('no claims: the list answers empty, every claim is new, and no warning is carried', async () => {
		const h = harness({ change: withVolumes() });

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded');
		expect(claimLists(h)).toHaveLength(1);
		expect(appliedClaim(h, 'web-data')?.spec).not.toHaveProperty('storageClassName');
		expect(result.warnings).toEqual([]);
	});

	it('a shrink is refused in prepare before the first write, with `volume_shrink` naming the claim', async () => {
		const h = harness({ change: withVolumes('2Gi') });
		withLiveVersion(h);
		h.cluster.seed(
			liveClaim('web-data', { resources: { requests: { storage: '5Gi' } }, storageClassName: 'standard' })
		);

		const result = await h.deploy();

		expect(result.outcome).toBe('failed');
		expect(result.failure).toMatchObject({ phase: 'prepare', code: 'volume_shrink' });
		expect(result.failure?.message).toContain('web-data');
		expect(h.cluster.appliedNames()).toEqual([]);
		expect(phaseAttrs(h)).toEqual(['prepare']);
	});

	it('forbidden: renders as before, carries `volume_state_unknown` naming the reason, and stays succeeded', async () => {
		const h = harness({ change: withVolumes('2Gi') });
		// A live claim larger than the request: with the list refused, nothing can see it.
		h.cluster.seed(
			liveClaim('web-data', { resources: { requests: { storage: '5Gi' } }, storageClassName: 'standard' })
		);
		failClaimList(h, async () => {
			throw new K8sPluginError(
				'UNAUTHORIZED',
				'persistentvolumeclaims is forbidden: cannot list resource "persistentvolumeclaims"',
				Object.assign(new Error('Forbidden'), { code: 403 })
			);
		});

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded');
		expect(unknownWarnings(result)).toHaveLength(1);
		expect(unknownWarnings(result)[0].message).toMatch(
			/^The cluster credential may not list this app's volume claims, so/
		);
		expect(appliedClaim(h, 'web-data')?.spec).not.toHaveProperty('storageClassName');
		expect(appliedClaim(h, 'web-data')?.spec.resources.requests.storage).toBe('2Gi');
	});

	it('timeout: a list that never answers is given up after the timeout, with the same warning', async () => {
		const h = harness({ change: withVolumes(), options: { volumeStateTimeoutMs: 5 } });
		failClaimList(h, () => new Promise<never>(() => undefined));

		const result = await h.deploy();

		expect(result.outcome).toBe('succeeded');
		expect(unknownWarnings(result)).toHaveLength(1);
		expect(unknownWarnings(result)[0].message).toMatch(/^Listing this app's volume claims timed out, so/);
	});

	it('any other failure is `other`, and the scrubbed reason follows the sentence', async () => {
		const h = harness({ change: withVolumes() });
		failClaimList(h, async () => {
			throw new K8sPluginError('CLUSTER_UNREACHABLE', 'connect ECONNREFUSED 192.0.2.1:6443');
		});

		const result = await h.deploy();

		expect(unknownWarnings(result)[0].message).toMatch(
			/^This app's volume claims could not be listed, so .+ \(.*ECONNREFUSED.*\)$/
		);
	});

	it('reads nothing when no volume is declared, nor for a verification, nor before a cancel check', async () => {
		const plain = harness();
		await plain.deploy();
		expect(claimLists(plain)).toEqual([]);

		const verification = harness({
			change: (draft) => {
				withVolumes()(draft);
				draft.purpose = 'verification';
				draft.ttlMinutes = 60;
				draft.ref.namespace = verificationNamespaceName(NAMESPACE, 'ffffffff-1111-4222-8333-444444444444', 1);
			},
			render: { now: '2026-09-17T10:00:00.000Z' }
		});
		await verification.deploy();
		expect(claimLists(verification)).toEqual([]);

		const cancelled = harness({ change: withVolumes(), cancelled: () => true });
		const result = await cancelled.deploy();
		expect(result.outcome).toBe('cancelled');
		expect(claimLists(cancelled)).toEqual([]);
	});

	describe("the target's storage class (input.storageClass)", () => {
		const withClass =
			(storageClass: string) =>
			(draft: Json): void => {
				withVolumes()(draft);
				draft.storageClass = storageClass;
			};
		const keptWarnings = (result: { warnings: readonly { code: string; message: string }[] }) =>
			result.warnings.filter((warning) => warning.code === 'storage_class_kept');

		it('a new claim gets it; an existing one keeps its own, with `storage_class_kept`, and the outcome stays succeeded', async () => {
			const h = harness({ change: withClass('fast-ssd'), render: { storageClassName: 'plugin-default' } });
			h.cluster.seed(
				liveClaim('web-data', { resources: { requests: { storage: '2Gi' } }, storageClassName: 'standard' })
			);

			const result = await h.deploy();

			expect(result.outcome).toBe('succeeded');
			expect(appliedClaim(h, 'web-data')?.spec.storageClassName).toBe('standard');
			expect(appliedClaim(h, 'web-cache')?.spec.storageClassName).toBe('fast-ssd');
			expect(keptWarnings(result)).toHaveLength(1);
			expect(keptWarnings(result)[0].message).toContain('web-data');
			expect(keptWarnings(result)[0].message).toContain('fast-ssd');
		});

		it('a live claim without a class keeps none, and a live "" stays ""', async () => {
			const h = harness({ change: withClass('fast-ssd') });
			h.cluster.seed(liveClaim('web-data', { resources: { requests: { storage: '2Gi' } } }));
			h.cluster.seed(
				liveClaim('web-cache', { resources: { requests: { storage: '1Gi' } }, storageClassName: '' })
			);

			const result = await h.deploy();

			expect(appliedClaim(h, 'web-data')?.spec).not.toHaveProperty('storageClassName');
			expect(appliedClaim(h, 'web-cache')?.spec.storageClassName).toBe('');
			expect(keptWarnings(result).map((warning) => warning.message.includes('web-data'))).toEqual([true, false]);
			expect(keptWarnings(result)).toHaveLength(2);
		});

		const forbidden = async (): Promise<never> => {
			throw new K8sPluginError(
				'UNAUTHORIZED',
				'persistentvolumeclaims is forbidden: cannot list resource "persistentvolumeclaims"',
				Object.assign(new Error('Forbidden'), { code: 403 })
			);
		};

		// Server-side apply owns `storageClassName` on a claim this deployer created with the target's
		// class; a render without the read could drop or change that immutable field, so no render is safe.
		it('a refused list ends the Deployment Failed in prepare with `apply_forbidden`, before any write', async () => {
			const h = harness({ change: withClass('fast-ssd') });
			failClaimList(h, forbidden);

			const result = await h.deploy();

			expect(result.outcome).toBe('failed');
			expect(result.failure).toMatchObject({ phase: 'prepare', code: 'apply_forbidden' });
			expect(result.failure?.message).toMatch(/^The cluster credential may not list this app's volume claims/);
			expect(result.failure?.message).toContain('The target names a storage class');
			expect(result.failure?.message).toContain('a retry is safe');
			expect(h.cluster.appliedNames()).toEqual([]);
			expect(phaseAttrs(h)).toEqual(['prepare']);
			expect(unknownWarnings(result)).toEqual([]);
		});

		it('a list that times out or fails ends it Failed in prepare with `cluster_unreachable`, before any write', async () => {
			for (const answer of [
				() => new Promise<never>(() => undefined),
				async (): Promise<never> => {
					throw new Error('connect ECONNREFUSED 10.0.0.1:6443');
				}
			]) {
				const h = harness({ change: withClass('fast-ssd'), options: { volumeStateTimeoutMs: 5 } });
				failClaimList(h, answer);

				const result = await h.deploy();

				expect(result.outcome).toBe('failed');
				expect(result.failure).toMatchObject({ phase: 'prepare', code: 'cluster_unreachable' });
				expect(result.failure?.message).toContain('a retry is safe');
				expect(h.cluster.appliedNames()).toEqual([]);
			}
		});

		it('without a class from the target, a failed list still goes ahead with `volume_state_unknown`', async () => {
			const h = harness({ change: withVolumes() });
			failClaimList(h, forbidden);

			const result = await h.deploy();

			expect(result.outcome).toBe('succeeded');
			expect(unknownWarnings(result)).toHaveLength(1);
		});

		it('with a class but no volume nothing is read, and the Deployment goes ahead', async () => {
			const h = harness({
				change: (draft: Json): void => {
					draft.storageClass = 'fast-ssd';
				}
			});
			failClaimList(h, forbidden);

			const result = await h.deploy();

			expect(result.outcome).toBe('succeeded');
			expect(claimLists(h)).toEqual([]);
			expect(result.warnings).toEqual([]);
		});
	});
});
