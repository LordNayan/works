import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import type { AiProviderConfig } from '@ever-works/plugin';
import { BASE_TEMP_DIR, isOpenCodeV2OrLater } from '../types.js';

const OPENCODE_PROVIDER_ID = 'everworks';

/**
 * Web search provider pinned for OpenCode v2+. A fresh v2 data directory has no web search selection, so the first
 * `websearch` call asks the user to pick one through a form (anomalyco/opencode v2.5.1
 * `packages/core/src/tool/plugin/websearch.ts:73-112`); `run` cancels forms it cannot answer and then fails the run
 * (`packages/cli/src/run/noninteractive.ts:115-140`). The `websearch` config key preselects the provider
 * (`packages/schema/src/config/websearch.ts:6-17`, applied by `packages/core/src/config/plugin/observers.ts:114-121`).
 * Exa answers without a key over its MCP endpoint (`packages/core/src/plugin/websearch/exa.ts:7-31`), the same
 * keyless search `OPENCODE_ENABLE_EXA=1` turned on in v1.
 */
const OPENCODE_WEBSEARCH_PROVIDER = 'exa';

export interface OpenCodeSessionConfig {
	readonly sessionDir: string;
	readonly configDir: string;
	readonly env: Record<string, string>;
	readonly model: string;
}

function getSessionRoot(userId: string, workId: string): string {
	const sessionRoot = path.join(BASE_TEMP_DIR, userId, 'opencode', workId);
	// Security (path-traversal): `userId`/`workId` are server-side entity IDs in
	// the normal path, but `executeCodeEdit` lets them flow from an exec context
	// (`execContext.userId`/`workId`). A value containing `../` would let
	// `path.join` normalize the session root outside the temp sandbox — and the
	// spawned OpenCode subprocess would then run with `cwd` inside another
	// tenant's directory. Confirm the resolved root stays inside BASE_TEMP_DIR.
	// Legitimate IDs contain no traversal sequences, so behavior is unchanged.
	const baseResolved = path.resolve(BASE_TEMP_DIR);
	const relative = path.relative(baseResolved, path.resolve(sessionRoot));
	if (relative.startsWith('..') || path.isAbsolute(relative)) {
		throw new Error('Invalid session path: path traversal detected');
	}
	return sessionRoot;
}

function buildConfig(providerConfig: AiProviderConfig, model: string, cliVersion: string | undefined) {
	const qualifiedModel = `${OPENCODE_PROVIDER_ID}/${model}`;

	return {
		// v2-only key: v1 config files predate it, so it is only written for a v2+ binary.
		...(isOpenCodeV2OrLater(cliVersion) ? { websearch: { provider: OPENCODE_WEBSEARCH_PROVIDER } } : {}),
		$schema: 'https://opencode.ai/config.json',
		model: qualifiedModel,
		small_model: qualifiedModel,
		enabled_providers: [OPENCODE_PROVIDER_ID],
		provider: {
			[OPENCODE_PROVIDER_ID]: {
				npm: '@ai-sdk/openai-compatible',
				name: providerConfig.providerName || providerConfig.providerId,
				options: {
					baseURL: providerConfig.baseUrl,
					apiKey: '{env:OPENCODE_PROVIDER_API_KEY}'
				},
				models: {
					[model]: {
						name: model
					}
				}
			}
		},
		permission: {
			bash: 'deny',
			question: 'deny',
			skill: 'deny',
			todowrite: 'deny',
			lsp: 'deny',
			read: 'allow',
			edit: 'allow',
			grep: 'allow',
			glob: 'allow',
			webfetch: 'allow',
			websearch: 'allow'
		}
	};
}

function buildQualifiedModel(model: string): string {
	return `${OPENCODE_PROVIDER_ID}/${model}`;
}

export async function prepareOpenCodeSessionConfig(options: {
	userId: string;
	workId: string;
	providerConfig: AiProviderConfig;
	model: string;
	/** The CLI version the run uses; v2+ gets the `websearch` key. */
	cliVersion?: string;
}): Promise<OpenCodeSessionConfig> {
	const { userId, workId, providerConfig, model, cliVersion } = options;
	const sessionRoot = getSessionRoot(userId, workId);
	await fs.mkdir(sessionRoot, { recursive: true });
	const sessionDir = path.join(sessionRoot, `run-${randomUUID()}`);
	const configDir = path.join(sessionDir, 'config');
	const dataHome = path.join(sessionDir, 'data');
	const qualifiedModel = buildQualifiedModel(model);

	await fs.mkdir(configDir, { recursive: true });
	await fs.mkdir(path.join(dataHome, 'opencode'), { recursive: true });

	const config = buildConfig(providerConfig, model, cliVersion);
	await fs.writeFile(path.join(configDir, 'opencode.json'), JSON.stringify(config, null, 2), 'utf-8');

	return {
		sessionDir,
		configDir,
		model: qualifiedModel,
		env: {
			HOME: sessionDir,
			XDG_DATA_HOME: dataHome,
			OPENCODE_CONFIG_DIR: configDir,
			OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
			OPENCODE_PROVIDER_API_KEY: providerConfig.apiKey || '',
			OPENCODE_ENABLE_EXA: '1',
			OPENCODE_DISABLE_AUTOUPDATE: '1'
		}
	};
}

export async function cleanupOpenCodeSessionConfig(sessionDir: string): Promise<void> {
	try {
		await fs.rm(sessionDir, { recursive: true, force: true });
	} catch {
		// Cleanup failures are non-fatal
	}
}
