import { Logger } from '@nestjs/common';
import type { Cache } from '@nestjs/cache-manager';
import { ServiceGitHubAppTokenService } from '../service-github-app-token.service';
import { FAKE_APP_ID, FAKE_APP_PRIVATE_KEY, FakeGitHubAppServer } from './fake-github-app-server';

const ENV_KEYS = [
    'EVER_WORKS_SERVICE_GITHUB_APP_ID',
    'EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY',
    'PLUGIN_SECRET_ENCRYPTION_KEY',
] as const;
const MINUTE = 60_000;

/** The shared cache as the API replicas and the workers see it: values pass through JSON. */
class SharedCache {
    readonly entries = new Map<string, { value: string; expiresAtMs: number }>();

    async get<T>(key: string): Promise<T | undefined> {
        const entry = this.entries.get(key);
        if (!entry || entry.expiresAtMs <= Date.now()) return undefined;
        return JSON.parse(entry.value) as T;
    }

    async set<T>(key: string, value: T, ttl: number): Promise<T> {
        this.entries.set(key, { value: JSON.stringify(value), expiresAtMs: Date.now() + ttl });
        return value;
    }
}

describe('ServiceGitHubAppTokenService', () => {
    const github = new FakeGitHubAppServer();
    const savedEnv = ENV_KEYS.map((key) => [key, process.env[key]] as const);
    let warn: jest.SpyInstance;
    let log: jest.SpyInstance;
    let now: number;

    const newProcess = (cache?: SharedCache) =>
        new ServiceGitHubAppTokenService(cache as unknown as Cache);
    const loggedText = () => [...warn.mock.calls, ...log.mock.calls].flat().join('\n');

    beforeAll(() => github.install());
    afterAll(() => github.uninstall());

    beforeEach(() => {
        process.env.EVER_WORKS_SERVICE_GITHUB_APP_ID = FAKE_APP_ID;
        process.env.EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY = FAKE_APP_PRIVATE_KEY;
        process.env.PLUGIN_SECRET_ENCRYPTION_KEY = 'ab'.repeat(32);
        github.requests.length = 0;
        github.installations.clear();
        github.suspended.clear();
        github.mintStatus = null;
        github.installations.set('ever-works', 11);
        github.installations.set('ever-works-cloud', 22);
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        now = Date.now();
        jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        for (const [key, value] of savedEnv) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    describe('choosing the token', () => {
        it('answers null without asking GitHub when no App is configured', async () => {
            delete process.env.EVER_WORKS_SERVICE_GITHUB_APP_ID;
            delete process.env.EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY;

            await expect(newProcess().tokenFor('ever-works')).resolves.toBeNull();

            expect(github.requests).toEqual([]);
            expect(loggedText()).toBe('');
        });

        it('finds the installation of each organization by itself', async () => {
            const service = newProcess();

            await expect(service.tokenFor('ever-works')).resolves.toMatch(/^ghs_fake_11_/);
            await expect(service.tokenFor('Ever-Works-Cloud')).resolves.toMatch(/^ghs_fake_22_/);
        });

        it('reads a private key written on one line with \\n', async () => {
            process.env.EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY = FAKE_APP_PRIVATE_KEY.replace(
                /\n/g,
                '\\n',
            );

            await expect(newProcess().tokenFor('ever-works')).resolves.toMatch(/^ghs_fake_11_/);
        });

        it('says so once when only one of the two values is set', async () => {
            delete process.env.EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY;
            const service = newProcess();

            await expect(service.tokenFor('ever-works')).resolves.toBeNull();
            await expect(service.tokenFor('ever-works-cloud')).resolves.toBeNull();

            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][0]).toContain('half configured');
        });
    });

    describe('keeping and renewing', () => {
        it('reuses a token and asks GitHub once for calls made at the same time', async () => {
            const service = newProcess();

            const tokens = await Promise.all([
                service.tokenFor('ever-works'),
                service.tokenFor('ever-works'),
            ]);
            now += 49 * MINUTE;
            tokens.push(await service.tokenFor('ever-works'));

            expect(new Set(tokens).size).toBe(1);
            expect(github.tokenRequests()).toHaveLength(1);
        });

        it('renews a token shortly before it expires', async () => {
            const service = newProcess();
            const first = await service.tokenFor('ever-works');

            now += 51 * MINUTE;
            const second = await service.tokenFor('ever-works');

            expect(second).not.toBe(first);
            expect(github.tokenRequests()).toHaveLength(2);
        });
    });

    describe('two processes', () => {
        it('share one token through the cache, which never holds it in clear', async () => {
            const cache = new SharedCache();

            const first = await newProcess(cache).tokenFor('ever-works');
            const second = await newProcess(cache).tokenFor('ever-works');

            expect(second).toBe(first);
            expect(github.tokenRequests()).toHaveLength(1);
            const stored = [...cache.entries.values()].map((entry) => entry.value).join('\n');
            expect(stored).toContain('enc::v1::');
            expect(stored).not.toContain('ghs_fake');
        });

        it('do not take a shared token that is about to expire', async () => {
            const cache = new SharedCache();
            await newProcess(cache).tokenFor('ever-works');

            now += 51 * MINUTE;
            await newProcess(cache).tokenFor('ever-works');

            expect(github.tokenRequests()).toHaveLength(2);
        });

        it('mint their own when the other one encrypts with another key', async () => {
            const cache = new SharedCache();
            jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
            await newProcess(cache).tokenFor('ever-works');

            process.env.PLUGIN_SECRET_ENCRYPTION_KEY = 'cd'.repeat(32);

            await expect(newProcess(cache).tokenFor('ever-works')).resolves.toMatch(
                /^ghs_fake_11_/,
            );
            expect(github.tokenRequests()).toHaveLength(2);
        });

        it('keep the token to themselves when no encryption key is set', async () => {
            delete process.env.PLUGIN_SECRET_ENCRYPTION_KEY;
            const cache = new SharedCache();

            await expect(newProcess(cache).tokenFor('ever-works')).resolves.toMatch(/^ghs_fake_/);

            expect(cache.entries.size).toBe(0);
        });
    });

    describe('falling back to the personal token', () => {
        it('logs one line for an organization without the App and tries again later', async () => {
            const service = newProcess();

            await expect(service.tokenFor('acme')).resolves.toBeNull();
            await expect(service.tokenFor('acme')).resolves.toBeNull();
            expect(github.requests).toHaveLength(1);

            now += 11 * MINUTE;
            await expect(service.tokenFor('acme')).resolves.toBeNull();
            expect(github.requests).toHaveLength(2);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][0]).toContain('"acme" (it is not installed');

            github.installations.set('acme', 33);
            now += 11 * MINUTE;
            await expect(service.tokenFor('acme')).resolves.toMatch(/^ghs_fake_33_/);
        });

        it('does not use a suspended installation', async () => {
            github.suspended.add('ever-works');

            await expect(newProcess().tokenFor('ever-works')).resolves.toBeNull();

            expect(github.tokenRequests()).toHaveLength(0);
            expect(warn.mock.calls[0][0]).toContain('suspended');
        });

        it('names the status of a refused token and nothing GitHub wrote', async () => {
            github.mintStatus = 500;
            const service = newProcess();

            await expect(service.tokenFor('ever-works')).resolves.toBeNull();
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][0]).toContain('GitHub answered 500');
            expect(loggedText()).not.toContain('secret detail');

            github.mintStatus = null;
            now += 2 * MINUTE;
            await expect(service.tokenFor('ever-works')).resolves.toMatch(/^ghs_fake_11_/);
        });

        it('says that GitHub did not answer in time', async () => {
            const timeout = new DOMException('The operation was aborted', 'TimeoutError');
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(timeout);

            await expect(newProcess().tokenFor('ever-works')).resolves.toBeNull();

            expect(warn.mock.calls[0][0]).toContain('did not answer in time');
        });

        it('says that the private key cannot be read, without printing it', async () => {
            process.env.EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY = 'not-a-key-value';

            await expect(newProcess().tokenFor('ever-works')).resolves.toBeNull();

            expect(warn.mock.calls[0][0]).toContain('private key cannot be read');
            expect(loggedText()).not.toContain('not-a-key-value');
        });
    });
});
