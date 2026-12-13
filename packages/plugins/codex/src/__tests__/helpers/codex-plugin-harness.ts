/**
 * Shared set-up for the CodexPlugin specs (`codex.plugin.spec.ts`, `codex.plugin.usage.spec.ts`).
 *
 * Each spec still declares its own `vi.mock` calls, because Vitest hoists them per test file. This module only fills
 * those mocked modules with the answers a normal successful generation needs, so each spec states just what it changes.
 */
import { vi } from 'vitest';

import type { PluginContext, PluginSettings } from '@ever-works/plugin';

import * as pipelineHelpers from '../../utils/pipeline-helpers.js';
import * as processRunner from '../../utils/process-runner.js';
import * as workspaceManager from '../../utils/workspace-manager.js';
import * as screenshotCapture from '../../utils/screenshot-capture.js';
import * as binaryManager from '../../utils/binary-manager.js';

export const TEST_WORK = {
	id: 'dir1',
	name: 'Test Work',
	slug: 'test-work',
	description: 'A test work',
	user: { id: 'user1' }
};

export const TEST_REQUEST = {
	prompt: 'Generate items for testing tools',
	name: 'Testing Tools'
};

export const TEST_EXISTING = {
	items: [],
	categories: [],
	tags: []
};

export function createMockContext(settingsOverride?: PluginSettings): PluginContext {
	return {
		pluginId: 'codex',
		logger: {
			log: vi.fn(),
			error: vi.fn(),
			warn: vi.fn(),
			debug: vi.fn()
		},
		cache: {
			get: vi.fn(),
			set: vi.fn(),
			delete: vi.fn(),
			has: vi.fn(),
			clear: vi.fn()
		},
		http: {
			get: vi.fn(),
			post: vi.fn(),
			put: vi.fn(),
			patch: vi.fn(),
			delete: vi.fn()
		},
		env: {
			nodeEnv: 'test',
			isDevelopment: false,
			isProduction: false,
			isTest: true
		},
		envVars: {
			get: vi.fn(),
			has: vi.fn(),
			getRequired: vi.fn()
		},
		services: {},
		getSettings: vi.fn().mockResolvedValue(
			settingsOverride ?? {
				apiKey: 'sk-test',
				model: 'codex-mini-latest'
			}
		),
		getResolvedSettings: vi.fn(),
		updateSettings: vi.fn(),
		onEvent: vi.fn().mockReturnValue({ unsubscribe: vi.fn() }),
		emitEvent: vi.fn(),
		registerCustomCapability: vi.fn(),
		getCustomCapability: vi.fn(),
		hasCustomCapability: vi.fn(),
		listCustomCapabilities: vi.fn()
	} as unknown as PluginContext;
}

/** Primes the mocked modules for an api-key run that writes one item and exits 0 with plain stdout. */
export function primeSuccessfulRunMocks(): void {
	vi.mocked(pipelineHelpers.resolveSettings).mockResolvedValue({
		apiKey: 'sk-test',
		model: 'codex-mini-latest'
	});
	// `CODEX_API_KEY`: the only API-key variable `codex exec` reads (see pipeline-helpers.ts `apiKeyEnv`).
	vi.mocked(pipelineHelpers.resolveExecutionAuth).mockResolvedValue({
		mode: 'api-key',
		env: { CODEX_API_KEY: 'sk-test' }
	});
	vi.mocked(pipelineHelpers.hasDeviceCodexAuth).mockResolvedValue(false);
	vi.mocked(binaryManager.ensureBinary).mockResolvedValue('/tmp/codex-generator/bin/codex');

	vi.mocked(workspaceManager.createWorkspace).mockResolvedValue('/tmp/codex-generator/user1/dir1');
	vi.mocked(workspaceManager.seedExistingItems).mockResolvedValue(undefined);
	vi.mocked(workspaceManager.seedMetadata).mockResolvedValue(undefined);
	vi.mocked(workspaceManager.readGeneratedItems).mockResolvedValue([
		{
			name: 'Test Item',
			description: 'A test item',
			source_url: 'https://example.com',
			category: 'Testing',
			tags: ['test']
		}
	]);
	vi.mocked(workspaceManager.collectMetadataFromItems).mockReturnValue({
		categories: [{ id: 'testing', name: 'Testing' }],
		tags: [{ id: 'test', name: 'test' }],
		brands: [],
		collections: []
	});
	vi.mocked(workspaceManager.writeGeneratedItems).mockResolvedValue(undefined);
	vi.mocked(workspaceManager.cleanupWorkspace).mockResolvedValue(undefined);

	vi.mocked(processRunner.executeCodex).mockReturnValue({
		promise: Promise.resolve({
			stdout: 'Done',
			stderr: '',
			exitCode: 0,
			killed: false,
			duration: 5000
		}),
		kill: vi.fn()
	});

	vi.mocked(screenshotCapture.captureScreenshots).mockResolvedValue({
		status: 'completed',
		errors: []
	});
}
