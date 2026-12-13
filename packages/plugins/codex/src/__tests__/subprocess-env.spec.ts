import { afterEach, describe, expect, it } from 'vitest';

import { buildSubprocessEnv, CODEX_AUTH_ENV_KEYS } from '../utils/subprocess-env.js';

const ORIGINAL_ENV = { ...process.env };

describe('subprocess-env', () => {
	afterEach(() => {
		for (const key of Object.keys(process.env)) {
			if (!(key in ORIGINAL_ENV)) {
				delete process.env[key];
			}
		}

		for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
	});

	it('preserves proxy and certificate environment variables for spawned Codex processes', () => {
		process.env.HTTPS_PROXY = 'http://proxy.internal:8443';
		process.env.NO_PROXY = 'localhost,127.0.0.1,.internal';
		process.env.SSL_CERT_FILE = '/etc/ssl/certs/custom.pem';
		process.env.UNRELATED_ENV = 'drop-me';

		const env = buildSubprocessEnv({ CODEX_HOME: '/tmp/codex-home' });

		expect(env.HTTPS_PROXY).toBe('http://proxy.internal:8443');
		expect(env.NO_PROXY).toBe('localhost,127.0.0.1,.internal');
		expect(env.SSL_CERT_FILE).toBe('/etc/ssl/certs/custom.pem');
		expect(env.CODEX_HOME).toBe('/tmp/codex-home');
		expect(env.UNRELATED_ENV).toBeUndefined();
	});

	it('passes the resolved CODEX_API_KEY to codex and never a credential from the host', () => {
		process.env.CODEX_API_KEY = 'sk-host';
		process.env.OPENAI_API_KEY = 'sk-host-openai';
		process.env.CODEX_ACCESS_TOKEN = 'ctk-host';

		const apiKeyRun = buildSubprocessEnv({ CODEX_API_KEY: 'sk-resolved' });
		expect(apiKeyRun.CODEX_API_KEY).toBe('sk-resolved');
		expect(apiKeyRun.OPENAI_API_KEY).toBeUndefined();
		expect(apiKeyRun.CODEX_ACCESS_TOKEN).toBeUndefined();

		const accessTokenRun = buildSubprocessEnv({ CODEX_ACCESS_TOKEN: 'ctk-resolved' });
		expect(accessTokenRun.CODEX_ACCESS_TOKEN).toBe('ctk-resolved');
		expect(accessTokenRun.CODEX_API_KEY).toBeUndefined();
		expect(accessTokenRun.OPENAI_API_KEY).toBeUndefined();
	});

	it('lists CODEX_API_KEY among the credential variables', () => {
		expect(CODEX_AUTH_ENV_KEYS).toEqual(expect.arrayContaining(['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN']));
	});
});
