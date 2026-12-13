import * as fs from 'fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiProviderConfig } from '@ever-works/plugin';
import { cleanupOpenCodeSessionConfig, prepareOpenCodeSessionConfig } from '../utils/opencode-config';

const createdSessionDirs: string[] = [];

const providerConfig: AiProviderConfig = {
	providerId: 'test-provider',
	providerName: 'Test Provider',
	baseUrl: 'https://example.com/v1',
	apiKey: 'provider-key',
	defaultModel: 'gemini-2.5-flash',
	routing: {}
};

describe('opencode-config', () => {
	afterEach(async () => {
		await Promise.all(createdSessionDirs.splice(0).map((sessionDir) => cleanupOpenCodeSessionConfig(sessionDir)));
	});

	it('writes model identifiers in provider/model format for the generated OpenCode config', async () => {
		const session = await prepareOpenCodeSessionConfig({
			userId: 'user-1',
			workId: 'dir-1',
			providerConfig,
			model: 'gemini-2.5-flash'
		});
		createdSessionDirs.push(session.sessionDir);

		const configPath = `${session.configDir}/opencode.json`;
		const config = JSON.parse(await fs.readFile(configPath, 'utf-8')) as {
			model: string;
			small_model: string;
			provider: Record<string, { options: { apiKey: string } }>;
		};

		expect(session.model).toBe('everworks/gemini-2.5-flash');
		expect(config.model).toBe('everworks/gemini-2.5-flash');
		expect(config.small_model).toBe('everworks/gemini-2.5-flash');
		expect(config.provider.everworks.options.apiKey).toBe('{env:OPENCODE_PROVIDER_API_KEY}');
	});

	async function readConfig(cliVersion: string | undefined) {
		const session = await prepareOpenCodeSessionConfig({
			userId: 'user-1',
			workId: 'dir-1',
			providerConfig,
			model: 'gemini-2.5-flash',
			cliVersion
		});
		createdSessionDirs.push(session.sessionDir);
		const fromFile = JSON.parse(await fs.readFile(`${session.configDir}/opencode.json`, 'utf-8')) as Record<
			string,
			unknown
		>;
		// The same config also reaches the CLI inline, which is what a v2 `--standalone` server reads.
		expect(JSON.parse(session.env.OPENCODE_CONFIG_CONTENT)).toEqual(fromFile);
		return fromFile as {
			enabled_providers: string[];
			provider: Record<string, { npm: string; options: { baseURL: string } }>;
			permission: Record<string, string>;
			websearch?: unknown;
		};
	}

	it('keeps the ai-provider path on the generated everworks provider with bash denied (v2 pin)', async () => {
		const config = await readConfig('v2.5.1');

		expect(config.enabled_providers).toEqual(['everworks']);
		expect(config.provider.everworks.npm).toBe('@ai-sdk/openai-compatible');
		expect(config.provider.everworks.options.baseURL).toBe('https://example.com/v1');
		// v2 migrates the v1 `bash` key to its `shell` action (core/src/v1/config/migrate.ts:29-34 at v2.5.1).
		expect(config.permission.bash).toBe('deny');
		expect(config.permission.question).toBe('deny');
	});

	it('preselects keyless Exa web search for v2, so the run never stops on the provider form', async () => {
		expect((await readConfig('v2.5.1')).websearch).toEqual({ provider: 'exa' });
		expect((await readConfig('2.0.0')).websearch).toEqual({ provider: 'exa' });
	});

	it('leaves the v2-only websearch key out for a v1 pin', async () => {
		const config = await readConfig('v1.19.5');

		expect(config).not.toHaveProperty('websearch');
		expect(config.permission.bash).toBe('deny');
		expect(await readConfig(undefined)).not.toHaveProperty('websearch');
	});
});
