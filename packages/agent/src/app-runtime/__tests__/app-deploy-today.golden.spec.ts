/**
 * APW-15 T2 — today's deploy input, recorded (plan §10.1; ACC-15-01).
 *
 * The neutral deploy input of APW-15 must give **the same** render input and the same objects as
 * today. This suite records what `AppRenderInputBuilder.build` answers today for a matrix of Apps
 * and targets, with fixed ids and every collaborator a fake, and compares every later run with that
 * record. The objects the k8s plugin renders from each input are recorded beside its own fixtures
 * (`packages/plugins/k8s/src/app/__tests__/fixtures/today/`, proved by
 * `app-deploy-today.golden.spec.ts` there); this suite also checks that the input copied there is
 * byte for byte the one recorded here, so the two records cannot drift apart.
 *
 * ## The matrix (22 pairs)
 *
 * Eight Apps — one web component; web + worker + volume; two web components; jobs and schedules;
 * dependencies; a managed address with previous hosts; a verification; a preview — on three targets:
 * your cluster, your cluster with root allowed and a storage class, and the managed tier. A
 * verification is read as the verification target reads it (`readVerificationSpec`, then
 * `withEphemeralEnv`): it always runs on your cluster with no Ingress and no TLS and takes no target
 * setting, so it is one pair, not three — 8 × 3 − 2 = 22.
 *
 * ## Recording
 *
 * `APP_DEPLOY_GOLDEN=write pnpm exec jest --testPathPatterns app-deploy-today.golden` rewrites the
 * files on the code of today. Never in CI, and never in the pull request that changes the code
 * these files prove: `scripts/ci/golden-apart.mjs` refuses such a pull request.
 */

import * as fs from 'node:fs';
import { isIP } from 'node:net';
import * as path from 'node:path';

import { Logger } from '@nestjs/common';
import type { AppSpec } from '@ever-works/contracts';
import type { AppRenderInput, AppTargetRef } from '@ever-works/plugin';

import {
    AppRenderInputBuilder,
    type AppRenderHosts,
    type AppRenderInputRequest,
    type AppRenderInputResult,
    type AppRenderTargetSettings,
} from '../app-render-input.builder';
import type {
    AppDeployBuildSnapshot,
    AppDeployBuildSource,
    AppDeploySpecSnapshot,
    AppDeploySpecSource,
} from '../app-deploy-preconditions.service';
import {
    withEphemeralEnv,
    type AppVerificationSpec,
    type AppVerificationSpecRequest,
} from '../app-verification-target.service';
import type { AppImagePullCredentialSource, AppRuntimeEnvSource, AppsTierPolicy } from '../ports';

/* -------------------------------------------------------------------------- *
 * Where the record lives
 * -------------------------------------------------------------------------- */

const GOLDEN_DIR = path.join(__dirname, 'golden');
const K8S_TODAY_DIR = path.resolve(
    __dirname,
    '../../../../plugins/k8s/src/app/__tests__/fixtures/today',
);
const WRITE = process.env.APP_DEPLOY_GOLDEN === 'write';

/* -------------------------------------------------------------------------- *
 * Fixed ids
 * -------------------------------------------------------------------------- */

const WORK_ID = '0f8e2c1a-1111-4a2b-9c3d-4e5f60718293';
const WORK_SLUG = 'helpdesk';
const LIVE_NAMESPACE = 'ew-helpdesk-0f8e2c1a';
const DEPLOYMENT_ID = '3f2b1c4d-2222-4b3c-8d4e-5f6071829304';
const BUILD_ID = 'build-1';
const BUILD_COMMIT = '1111111111111111111111111111111111111111';
const IMAGE = `ghcr.io/ever-works/helpdesk@sha256:${'a'.repeat(64)}`;

/* -------------------------------------------------------------------------- *
 * Fakes — fixed answers, nothing recorded
 * -------------------------------------------------------------------------- */

interface Fixture {
    spec: AppSpec;
    /** Runtime env values beside the two every App gets; each is a secret. */
    secrets: Record<string, string>;
    hosts: AppRenderHosts;
    egress: Array<{ host: string; ports: number[] }>;
    addresses: Record<string, string[]>;
}

function fakeSpecs(fixture: Fixture): AppDeploySpecSource {
    return {
        async getEffectiveSpec(): Promise<AppDeploySpecSnapshot | null> {
            return { status: 'valid', spec: fixture.spec, commitSha: BUILD_COMMIT };
        },
    } as AppDeploySpecSource;
}

function fakeBuilds(): AppDeployBuildSource {
    const build: AppDeployBuildSnapshot = {
        id: BUILD_ID,
        commitSha: BUILD_COMMIT,
        status: 'succeeded',
        trigger: 'push',
        imageReference: IMAGE,
    };

    return {
        async getBuild(_workId: string, buildId: string) {
            return buildId === BUILD_ID ? build : null;
        },
        async listDeployableBuilds() {
            return [build];
        },
    } as AppDeployBuildSource;
}

function fakeEnv(fixture: Fixture): AppRuntimeEnvSource {
    return {
        async resolve() {
            return {
                values: {
                    DATABASE_URL: 'postgres://example',
                    DISABLE_TELEMETRY: '1',
                    ...fixture.secrets,
                },
                secretNames: ['DATABASE_URL', ...Object.keys(fixture.secrets)],
                unsetRequired: [],
                notReadyDependencies: [],
                egress: fixture.egress,
            };
        },
        async resolveEphemeral() {
            throw new Error('the builder never resolves ephemeral env');
        },
    } as unknown as AppRuntimeEnvSource;
}

function fakePull(): AppImagePullCredentialSource {
    return {
        async resolve() {
            return { server: 'ghcr.io', username: 'puller', password: 'pull-credential' };
        },
    } as AppImagePullCredentialSource;
}

function fakeHosts(fixture: Fixture) {
    return {
        async resolveHosts(): Promise<AppRenderHosts | null> {
            return fixture.hosts;
        },
        async primaryHost(): Promise<string | null> {
            return fixture.hosts.primary;
        },
    };
}

function fakeTier(): AppsTierPolicy {
    return {
        isOpen: () => true,
        managedScope: () => 'any',
        resolveClusterCredential: async () => 'tier-credential',
        podPolicy: () => ({
            runtimeClassName: 'gvisor',
            quota: {
                'requests.cpu': '2',
                'limits.cpu': '4',
                'requests.memory': '4Gi',
                'limits.memory': '6Gi',
                pods: 20,
                persistentvolumeclaims: 5,
                'requests.storage': '20Gi',
                'services.loadbalancers': 0,
                'services.nodeports': 0,
                'count/jobs.batch': 20,
                'count/cronjobs.batch': 20,
                secrets: 30,
                configmaps: 30,
            },
            limitRange: {
                defaultRequest: { cpu: '100m', memory: '128Mi' },
                defaultLimit: { cpu: '1', memory: '512Mi', ephemeralStorage: '1Gi' },
                max: { cpu: '2', memory: '4Gi' },
            },
        }),
        ingress: () => ({
            className: 'nginx',
            controllerNamespace: 'ingress-nginx',
            edgeTlsMode: 'edge',
        }),
        eligibility: async () => ({ eligible: true, reasons: [] }),
    } as unknown as AppsTierPolicy;
}

/** The builder with DNS answered from the fixture — the one method that would reach the network. */
class PinnedBuilder extends AppRenderInputBuilder {
    constructor(
        fixture: Fixture,
        private readonly addresses: Record<string, string[]>,
    ) {
        super(
            fakeSpecs(fixture),
            fakeBuilds(),
            fakeEnv(fixture),
            fakePull(),
            fakeHosts(fixture),
            fakeTier(),
        );
    }

    protected async resolveHostAddresses(host: string): Promise<string[]> {
        if (isIP(host) !== 0) return super.resolveHostAddresses(host);

        const found = this.addresses[host];
        if (!found) throw new Error(`ENOTFOUND ${host}`);

        return found;
    }
}

/* -------------------------------------------------------------------------- *
 * The eight Apps
 * -------------------------------------------------------------------------- */

const PLAIN_HOSTS: AppRenderHosts = {
    primary: 'helpdesk.example.com',
    extra: [],
    previous: [],
};

interface AppCase {
    /** Read as the verification target reads it, on your cluster only. */
    verification?: boolean;
    spec: AppSpec;
    secrets?: Record<string, string>;
    hosts?: AppRenderHosts;
    egress?: Array<{ host: string; ports: number[] }>;
    addresses?: Record<string, string[]>;
    request?: Partial<AppRenderInputRequest>;
    settings?: AppRenderTargetSettings;
}

const APPS: Record<string, AppCase> = {
    'one-web': {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [{ name: 'web', role: 'web', port: 3000 }],
        } as AppSpec,
    },
    'web-worker-volume': {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [
                {
                    name: 'web',
                    role: 'web',
                    port: 3000,
                    volumes: [{ name: 'uploads', path: '/data/uploads', size: '2Gi' }],
                },
                { name: 'worker', role: 'worker', command: ['node', 'worker.js'] },
            ],
        } as AppSpec,
    },
    'two-web': {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [
                { name: 'api', role: 'web', port: 8080 },
                { name: 'admin', role: 'web', port: 8081 },
            ],
            domains: { primaryComponent: 'api' },
        } as AppSpec,
    },
    'jobs-schedules': {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [{ name: 'web', role: 'web', port: 3000 }],
            domains: { needsHairpin: true },
            jobs: [
                { name: 'migrate', when: 'pre-deploy', command: ['node', 'migrate.js'] },
                {
                    name: 'seed',
                    when: 'first-deploy',
                    http: { path: '/seed', authEnv: 'JOB_TOKEN' },
                },
                { name: 'warm', when: 'post-deploy', command: ['node', 'warm.js'] },
            ],
            cron: [
                {
                    name: 'sync',
                    schedule: '*/5 * * * *',
                    http: { path: '/sync', authEnv: 'JOB_TOKEN' },
                },
                { name: 'report', schedule: '0 3 * * *', command: ['node', 'report.js'] },
            ],
            smoke: [{ name: 'health', http: { path: '/health' } }],
        } as AppSpec,
        secrets: { JOB_TOKEN: 'job-token' },
    },
    dependencies: {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [{ name: 'web', role: 'web', port: 3000 }],
            dependencies: { postgres: { version: '16' }, redis: {} },
        } as AppSpec,
        egress: [
            { host: 'db.example.com', ports: [5432] },
            { host: '198.51.100.7', ports: [6379] },
        ],
        addresses: { 'db.example.com': ['203.0.113.10'] },
    },
    'managed-address': {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [{ name: 'web', role: 'web', port: 3000 }],
        } as AppSpec,
        hosts: {
            primary: 'helpdesk.apps.example.net',
            extra: ['support.example.com'],
            previous: ['old-helpdesk.apps.example.net'],
            primaryUrl: 'https://helpdesk.apps.example.net',
        },
        settings: { managedSubdomain: true },
    },
    verification: {
        verification: true,
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [
                { name: 'web', role: 'web', port: 3000 },
                { name: 'worker', role: 'worker', command: ['node', 'worker.js'] },
            ],
            jobs: [{ name: 'migrate', when: 'pre-deploy', command: ['node', 'migrate.js'] }],
            smoke: [{ name: 'health', http: { path: '/health' } }],
        } as AppSpec,
    },
    preview: {
        spec: {
            kind: 'app',
            build: { strategy: 'dockerfile' },
            components: [{ name: 'web', role: 'web', port: 3000 }],
        } as AppSpec,
        request: { preview: { prNumber: 52 }, isFirstDeploymentOnCluster: false },
    },
};

/* -------------------------------------------------------------------------- *
 * The three targets
 * -------------------------------------------------------------------------- */

interface TargetCase {
    target: AppTargetRef['target'];
    settings: AppRenderTargetSettings | null;
}

const TARGETS: Record<string, TargetCase> = {
    'your-cluster': {
        target: 'your-cluster',
        settings: {
            tls: 'cert-manager',
            issuer: 'letsencrypt',
            ingressClass: 'nginx',
            controllerNamespace: 'ingress-nginx',
            networkIsolation: true,
        },
    },
    'your-cluster-root-storage': {
        target: 'your-cluster',
        settings: {
            tls: 'cert-manager',
            issuer: 'letsencrypt',
            ingressClass: 'nginx',
            controllerNamespace: 'ingress-nginx',
            networkIsolation: true,
            allowRoot: true,
            storageClass: 'fast-ssd',
        },
    },
    managed: { target: 'ever-works-apps', settings: null },
};

/** A verification takes no target setting and runs on your cluster only (see the header). */
const LEFT_OUT = new Set(['verification@managed', 'verification@your-cluster-root-storage']);

const VERIFICATION_REQUEST: AppVerificationSpecRequest & { workSlug: string } = {
    workId: WORK_ID,
    workSlug: WORK_SLUG,
    namespace: `${LIVE_NAMESPACE}-v4f3a2b-1`,
    provisioningId: '4f3a2b6c-3333-4c4d-9e5f-607182930415',
    attempt: 1,
    specCommitSha: BUILD_COMMIT,
    buildId: BUILD_ID,
    imageDigest: null,
    ttlMinutes: 90,
};

/** The ephemeral resolution a verification's input is completed with (fixed). */
const EPHEMERAL_ENV = {
    values: { DATABASE_URL: 'postgres://ephemeral', DISABLE_TELEMETRY: '1' },
    secretNames: ['DATABASE_URL'],
};

interface GoldenCase {
    name: string;
    /**
     * Read with `readVerificationSpec(VERIFICATION_REQUEST)`; `request` is then unused, because that
     * read builds its own (your cluster, `tls: 'none'`, isolation on) and takes no target setting.
     */
    verification: boolean;
    fixture: Fixture;
    /** What `build` is asked with, for every pair but the verification. */
    request: AppRenderInputRequest;
}

/** The fakes' answers for one App. */
function fixtureOf(app: AppCase): Fixture {
    return {
        spec: app.spec,
        secrets: app.secrets ?? {},
        hosts: app.hosts ?? PLAIN_HOSTS,
        egress: app.egress ?? [],
        addresses: app.addresses ?? {},
    };
}

/** The target's settings with the App's own on top; `null` when neither has any. */
function settingsOf(app: AppCase, target: TargetCase): AppRenderTargetSettings | null {
    if (!target.settings && !app.settings) return null;

    return { ...(target.settings ?? {}), ...(app.settings ?? {}) };
}

/** What `build` is asked with for one pair. */
function requestOf(app: AppCase, target: TargetCase): AppRenderInputRequest {
    return {
        workId: WORK_ID,
        workSlug: WORK_SLUG,
        ref: {
            workId: WORK_ID,
            namespace: LIVE_NAMESPACE,
            target: target.target,
            kubeContext: 'kind-app-runtime',
            clusterFingerprint: 'sha256:fixture-cluster-fingerprint',
        },
        deploymentId: DEPLOYMENT_ID,
        buildId: BUILD_ID,
        isFirstDeploymentOnCluster: true,
        skipPreDeployJobs: false,
        targetSettings: settingsOf(app, target),
        ...(app.request ?? {}),
    };
}

function goldenCases(): GoldenCase[] {
    const cases: GoldenCase[] = [];

    for (const [appName, app] of Object.entries(APPS)) {
        for (const [targetName, target] of Object.entries(TARGETS)) {
            if (LEFT_OUT.has(`${appName}@${targetName}`)) continue;

            cases.push({
                name: `${appName}.${targetName}`,
                verification: app.verification === true,
                fixture: fixtureOf(app),
                request: requestOf(app, target),
            });
        }
    }

    return cases;
}

/* -------------------------------------------------------------------------- *
 * Text of a record — tabs, one key per line, a final newline
 * -------------------------------------------------------------------------- */

function textOf(value: unknown): string {
    return `${JSON.stringify(value, null, '\t')}\n`;
}

function readText(file: string): string | null {
    if (!fs.existsSync(file)) return null;

    return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

/** What a pair records: the builder's whole answer, or a verification's spec (`null` = refused). */
type GoldenRecord = AppRenderInputResult | AppVerificationSpec | null;

async function recordOf(golden: GoldenCase): Promise<GoldenRecord> {
    const builder = new PinnedBuilder(golden.fixture, golden.fixture.addresses);

    if (golden.verification) {
        return (await builder.readVerificationSpec(VERIFICATION_REQUEST)) ?? null;
    }

    return builder.build(golden.request);
}

/** The render input the k8s plugin is given for a record, completed as production completes it. */
function renderInputOf(golden: GoldenCase, record: GoldenRecord): AppRenderInput | null {
    if (!record) return null;
    if (golden.verification) {
        return withEphemeralEnv(record as AppVerificationSpec, EPHEMERAL_ENV);
    }

    return (record as AppRenderInputResult).input ?? null;
}

/* -------------------------------------------------------------------------- *
 * The suite
 * -------------------------------------------------------------------------- */

const CASES = goldenCases();

beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('APW-15 T2 — the deploy input of today, recorded (ACC-15-01)', () => {
    beforeAll(() => {
        if (WRITE && process.env.CI) {
            throw new Error(
                'APP_DEPLOY_GOLDEN=write is refused in CI: record on the code of today.',
            );
        }
        if (WRITE) {
            fs.mkdirSync(GOLDEN_DIR, { recursive: true });
            fs.mkdirSync(K8S_TODAY_DIR, { recursive: true });
        }
    });

    it('covers the 22 pairs of plan §10.1, each with its own record', () => {
        expect(CASES).toHaveLength(22);
        expect(new Set(CASES.map((golden) => golden.name)).size).toBe(22);

        if (WRITE) return;

        const recorded = fs
            .readdirSync(GOLDEN_DIR)
            .filter((file) => file.endsWith('.json'))
            .map((file) => file.replace(/\.json$/, ''))
            .sort();

        expect(recorded).toEqual(CASES.map((golden) => golden.name).sort());
    });

    it.each(CASES.map((golden) => [golden.name, golden] as const))(
        '%s: the builder answers exactly the record',
        async (_name, golden) => {
            const result = await recordOf(golden);
            const file = path.join(GOLDEN_DIR, `${golden.name}.json`);

            if (WRITE) {
                fs.writeFileSync(file, textOf(result));
                const input = renderInputOf(golden, result);
                if (input) {
                    fs.writeFileSync(
                        path.join(K8S_TODAY_DIR, `${golden.name}.input.json`),
                        textOf(input),
                    );
                }
                return;
            }

            const recorded = readText(file);
            expect(recorded).not.toBeNull();
            expect(result).toEqual(JSON.parse(recorded as string));
            // Byte for byte, not only equal as data: key order is part of what a later input must keep.
            expect(textOf(result)).toBe(recorded);
        },
    );

    it.each(CASES.map((golden) => [golden.name, golden] as const))(
        '%s: the k8s plugin renders the same input',
        async (_name, golden) => {
            if (WRITE) return;

            const recorded = JSON.parse(
                readText(path.join(GOLDEN_DIR, `${golden.name}.json`)) as string,
            ) as GoldenRecord;
            const input = renderInputOf(golden, recorded);
            const copy = readText(path.join(K8S_TODAY_DIR, `${golden.name}.input.json`));

            if (!input) {
                expect(copy).toBeNull();
                return;
            }

            expect(copy).toBe(textOf(input));
        },
    );

    it('is the same on a second run in the same process', async () => {
        const first = await Promise.all(CASES.map((golden) => recordOf(golden)));
        const second = await Promise.all(CASES.map((golden) => recordOf(golden)));

        expect(second.map(textOf)).toEqual(first.map(textOf));
    });
});
