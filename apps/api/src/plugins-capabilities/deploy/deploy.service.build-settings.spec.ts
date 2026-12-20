// The modules below pull in the whole platform; the database and its entities stay real.
jest.mock('@ever-works/agent/plugins', () => ({ PluginRegistryService: class {} }));
jest.mock('@ever-works/agent/services', () => ({
    PlatformSyncSecretService: class {},
    WebhookSecretService: class {},
    WorkRuntimeEnvService: class {},
    ZeroFrictionFunnelService: class {},
}));
jest.mock('@ever-works/agent/facades', () => ({
    DeployFacadeService: class {},
    GitFacadeService: class {},
}));
jest.mock('@ever-works/agent/generators', () => ({
    buildReadsDataRepository: () => false,
    WebsiteUpdateService: class {},
    WebsiteTemplateResolverService: class {},
    getWebsiteTemplateBranch: () => 'main',
}));

import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ENTITIES, SiteBuildSecretRecordRepository } from '@ever-works/agent/database';
import { SiteBuildSecretRecord } from '@ever-works/agent/entities';
import { DeployService } from './deploy.service';
import { SiteBuildPushService } from './site-build-push.service';

/**
 * What one deploy writes to its website repository's Actions secrets and variables, with the real record in a real
 * database and a GitHub that keeps them in memory.
 */
class FakeGitHubPlugin {
    now = Date.parse('2026-12-20T10:00:00Z');
    secrets = new Map<string, { value: string; updatedAt: string }>();
    variables = new Map<string, string>();
    /** The REST requests for secrets and variables, one entry each. */
    requests: string[] = [];
    keyId = 'key-1';

    getRepositoryPublicKey = async () => ({ key_id: this.keyId, key: 'public' });
    enableDeploymentWorkflows = async () => undefined;
    dispatchWorkflow = async () => undefined;

    listActionSecrets = async () => {
        this.requests.push('GET secrets');
        return [...this.secrets].map(([name, { updatedAt }]) => ({ name, updatedAt }));
    };
    listActionVariables = async () => {
        this.requests.push('GET variables');
        return [...this.variables].map(([name, value]) => ({ name, value }));
    };
    setActionSecret = async ({ key, value }: { key: string; value: string }) => {
        this.requests.push(`PUT ${key}`);
        this.now += 10;
        const updatedAt = new Date(this.now).toISOString().replace(/\.\d+Z$/, 'Z');
        this.secrets.set(key, { value, updatedAt });
        return { respondedAt: new Date(this.now).toUTCString() };
    };
    deleteActionSecret = async ({ key }: { key: string }) => {
        this.requests.push(`DELETE ${key}`);
        return this.secrets.delete(key);
    };
    getActionSecretUpdatedAt = async ({ key }: { key: string }) => {
        this.requests.push(`GET ${key}`);
        return this.secrets.get(key)?.updatedAt ?? null;
    };
    setActionVariable = async (data: { key: string; value: string; exists?: boolean }) => {
        const { key, value, exists } = data;
        const missed = exists !== false && !this.variables.has(key);
        if (missed) this.requests.push(`PATCH ${key}`);
        this.requests.push(this.variables.has(key) ? `PATCH ${key}` : `POST ${key}`);
        this.variables.set(key, value);
    };
    deleteActionVariable = async ({ key }: { key: string }) => {
        this.requests.push(`DELETE ${key}`);
        return this.variables.delete(key);
    };

    values(): Record<string, string> {
        return Object.fromEntries([...this.secrets].map(([name, { value }]) => [name, value]));
    }
}

describe('DeployService: the build secrets and variables of a deploy', () => {
    const authSecret = process.env.AUTH_SECRET;
    let dataSource: DataSource;
    let github: FakeGitHubPlugin;
    /** What a deploy reads from the Work and its plugins; a test changes it between deploys. */
    let site: {
        owner: string;
        kubeconfig: string;
        pluginSecrets: Record<string, string>;
        gitToken: string;
        brokeredToken: string | null;
        records: SiteBuildSecretRecordRepository | null;
    };

    beforeAll(async () => {
        jest.spyOn(Logger.prototype, 'debug').mockImplementation();
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: ENTITIES,
            synchronize: true,
        });
        await dataSource.initialize();
        // The owning Work row is not under test.
        await dataSource.query('PRAGMA foreign_keys = OFF');
    });

    afterAll(async () => {
        process.env.AUTH_SECRET = authSecret;
        if (authSecret === undefined) delete process.env.AUTH_SECRET;
        jest.restoreAllMocks();
        await dataSource.destroy();
    });

    beforeEach(async () => {
        process.env.AUTH_SECRET = 'a-test-secret-of-at-least-32-characters';
        await dataSource.getRepository(SiteBuildSecretRecord).clear();
        github = new FakeGitHubPlugin();
        site = {
            owner: 'acme',
            kubeconfig: 'kubeconfig-1',
            pluginSecrets: {
                K8S_NAMESPACE: 'sites',
                K8S_CLUSTER_SOURCE: 'custom-kubeconfig',
                K8S_REGISTRY_KIND: 'github',
                K8S_INGRESS_HOST: 'crm.example.com',
            },
            gitToken: 'gho_member',
            brokeredToken: null,
            records: new SiteBuildSecretRecordRepository(
                dataSource.getRepository(SiteBuildSecretRecord),
            ),
        };
    });

    /** One deploy, with nothing kept in memory from an earlier one. */
    async function deploy(): Promise<string[]> {
        const { owner, kubeconfig, pluginSecrets, gitToken, brokeredToken, records } = { ...site };
        const work = {
            id: 'work-1',
            slug: 'crm',
            kind: 'website',
            website: 'https://crm.example.com',
            deployProvider: 'k8s',
            gitProvider: 'github',
            activitySyncMode: 'pull',
            user: { id: 'user-1' },
            getRepoOwner: () => owner,
            getDataRepo: () => 'crm-data',
            getWebsiteRepo: () => 'crm-website',
        };
        const plugin = {
            id: 'k8s',
            getWorkflowFilenames: () => ['deploy_k8s.yaml'],
            getOptionalDeploymentSecretNames: () => ['K8S_INGRESS_HOST', 'K8S_KUBE_CONTEXT'],
            getDeploymentSecrets: async () => ({ ...pluginSecrets }),
        };
        const brokered = {
            url: 'https://api.example.com/api/sites/work-1/git-token',
            secret: 'ewsgt_site',
            bootstrap: { token: brokeredToken },
        };
        const service = new DeployService(
            {
                getPluginAndTokenAndSettings: async () => ({
                    plugin,
                    token: kubeconfig,
                    work,
                    settings: { clusterSource: 'custom-kubeconfig' },
                }),
                getOtherPluginSettings: async () => ({}),
            } as any,
            { getAccessToken: async () => gitToken } as any,
            { findById: async () => work, update: async () => undefined } as any,
            {
                create: async () => ({ id: 'deployment-1' }),
                markTerminal: async () => undefined,
                findLatestPlatformRegistrySecrets: async () => null,
            } as any,
            { get: () => ({ plugin: github, state: 'loaded' }) } as any,
            {} as any,
            { resolveForWork: async () => ({ id: 'classic', branch: 'main' }) } as any,
            { emit: jest.fn() } as any,
            { getOrGenerate: async () => 'sync-secret' } as any,
            { getOrGenerate: async () => 'webhook-secret' } as any,
            {
                getOrGenerateAuthSecret: async () => 'auth',
                getOrGenerateCookieSecret: async () => 'cookie',
                getDatabaseUrl: async () => 'postgres://db.example.com/crm',
                getRuntimeEnvVars: async () => ({ STRIPE_SECRET_KEY: 'sk_test_1' }),
            } as any,
            { getProvider: () => null } as any,
            {} as any,
            { emit: jest.fn() } as any,
            undefined,
            undefined,
            undefined,
            { siteEnvFor: async () => (brokeredToken ? brokered : null) } as any,
            undefined,
            records ? new SiteBuildPushService(records) : undefined,
        );
        github.requests = [];
        await service.deploy('work-1', 'user-1');
        github.now += 60_000;
        return [...github.requests];
    }

    it('writes everything the first time, and only the random cron secret when nothing changed', async () => {
        const { records } = site;
        site.records = null;
        const unrecorded = await deploy();

        github = new FakeGitHubPlugin();
        site.records = records;
        const first = await deploy();
        const written = (requests: string[]) =>
            requests.filter((request) => request.startsWith('PUT')).sort();
        expect(written(first)).toEqual(written(unrecorded));
        expect(first.length).toBeLessThan(unrecorded.length);

        await expect(deploy()).resolves.toEqual([
            'GET secrets',
            'GET variables',
            'PUT CRON_SECRET',
        ]);
        await expect(deploy()).resolves.toEqual([
            'GET secrets',
            'GET variables',
            'PUT CRON_SECRET',
        ]);
    });

    it('writes the one value that changed, and the deploy goes out with it', async () => {
        await deploy();
        site.kubeconfig = 'kubeconfig-2';
        const requests = await deploy();
        expect(requests.filter((request) => request.startsWith('PUT')).sort()).toEqual([
            // The same kubeconfig is stored under both names.
            'PUT CRON_SECRET',
            'PUT DEPLOY_TOKEN',
            'PUT K8S_TOKEN',
        ]);
        expect(github.values()).toMatchObject({
            DEPLOY_TOKEN: 'kubeconfig-2',
            K8S_TOKEN: 'kubeconfig-2',
        });

        site.kubeconfig = 'kubeconfig-1';
        await deploy();
        expect(github.values().K8S_TOKEN).toBe('kubeconfig-1');
    });

    it('updates the site address when it changed, and deletes a setting that was cleared', async () => {
        await deploy();
        delete site.pluginSecrets.K8S_INGRESS_HOST;
        github.variables.set('SITE_URL', 'https://old.example.com');
        const requests = await deploy();
        expect(requests.sort()).toEqual(
            [
                'GET secrets',
                'GET variables',
                'PATCH SITE_URL',
                'DELETE K8S_INGRESS_HOST',
                'PUT CRON_SECRET',
            ].sort(),
        );
        expect(github.variables.get('SITE_URL')).toBe('https://crm.example.com');
        expect(github.secrets.has('K8S_INGRESS_HOST')).toBe(false);
    });

    it('writes the short-lived git token of every deploy, even an equal one', async () => {
        site.brokeredToken = 'ghs_one_hour';
        await deploy();
        await expect(deploy()).resolves.toContain('PUT GH_TOKEN');
    });

    it("writes the member's git token only when it changed", async () => {
        await deploy();
        await expect(deploy()).resolves.not.toContain('PUT GH_TOKEN');
        site.gitToken = 'gho_reconnected';
        await expect(deploy()).resolves.toContain('PUT GH_TOKEN');
        expect(github.values().GH_TOKEN).toBe('gho_reconnected');
    });

    it.each([
        ['it was deleted and created again', () => (github = new FakeGitHubPlugin())],
        ['it was transferred', () => (site.owner = 'other-org')],
        ['its public key is another one', () => (github.keyId = 'key-2')],
        [
            'the key of the recorded hashes changed',
            () => (process.env.AUTH_SECRET = 'another-secret-of-at-least-32-characters'),
        ],
    ])('writes everything again to a repository when %s', async (_why, change) => {
        const puts = (requests: string[]) =>
            requests.filter((request) => request.startsWith('PUT')).length;
        const first = puts(await deploy());
        change();
        expect(puts(await deploy())).toBe(first);
        expect(puts(await deploy())).toBe(1);
    });

    it('keeps no record of two deploys at once, so the next one writes everything', async () => {
        await deploy();
        await Promise.all([deploy(), deploy()]);

        const [row] = await dataSource.getRepository(SiteBuildSecretRecord).find();
        expect(row).toMatchObject({ secrets: null, pushes: null });
        await expect(deploy()).resolves.toContain('PUT K8S_TOKEN');
        await expect(deploy()).resolves.not.toContain('PUT K8S_TOKEN');
    });

    it('goes out with every value when the record cannot be read', async () => {
        await deploy();
        site.records = {
            startPush: async () => {
                throw new Error('database is down');
            },
        } as any;
        site.kubeconfig = 'kubeconfig-2';
        const requests = await deploy();
        expect(requests).not.toContain('GET secrets');
        expect(requests).toContain('PUT WORK_ID');
        expect(github.values().K8S_TOKEN).toBe('kubeconfig-2');
    });

    it('ends its push when a write fails, so the next deploy can record again', async () => {
        const setActionSecret = github.setActionSecret;
        github.setActionSecret = async (data) => {
            if (data.key === 'WORK_ID') throw new Error('GitHub answered 502');
            return setActionSecret(data);
        };
        await expect(deploy()).rejects.toThrow('502');

        github.setActionSecret = setActionSecret;
        await expect(deploy()).resolves.toContain('PUT WORK_ID');
        await expect(deploy()).resolves.toHaveLength(3);
    });

    it('stores hashes and times, never a value', async () => {
        await deploy();
        const stored = JSON.stringify(await dataSource.getRepository(SiteBuildSecretRecord).find());
        for (const value of Object.values(github.values()).filter((v) => v.length > 8)) {
            expect(stored).not.toContain(value);
        }
        expect(stored).toContain('STRIPE_SECRET_KEY');
    });
});
