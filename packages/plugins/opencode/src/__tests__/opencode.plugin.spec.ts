import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { OpenCodePlugin } from '../opencode.plugin';
import type { PluginContext, PluginSettings } from '@ever-works/plugin';
import type { TaxonomyWatcherOptions } from '../utils/taxonomy-watcher';
import { OpenCodeUsageCollector, type OpenCodeRunUsage } from '../utils/usage-collector';
import { COMPLETE_RUN, MISSING_FINAL_STEP_FINISH, RETRY } from './fixtures/opencode-run-json';

vi.mock('@ever-works/plugin/code-edit', () => ({
	computeWorkspaceFileChanges: vi.fn().mockResolvedValue([{ path: 'src/index.ts', status: 'modified' }])
}));

function usageOf(lines: readonly string[]): OpenCodeRunUsage | undefined {
	const collector = new OpenCodeUsageCollector();
	lines.forEach((line) => collector.consume(line));
	return collector.summary();
}

function runResult(usage: OpenCodeRunUsage | undefined) {
	return {
		promise: Promise.resolve({ stdout: '', stderr: '', exitCode: 0, killed: false, duration: 5000, usage }),
		kill: vi.fn()
	};
}

// Capture the onNewItem callback passed to startTaxonomyWatcher
let capturedWatcherOptions: TaxonomyWatcherOptions | null = null;

// Mock all utility modules
vi.mock('../utils/binary-manager', () => ({
	ensureBinary: vi.fn().mockResolvedValue('/tmp/opencode-generator/bin/opencode-v2.5.1-linux-x64')
}));

vi.mock('../utils/workspace-manager', () => ({
	createWorkspace: vi.fn().mockResolvedValue('/tmp/opencode-generator/user1/dir1'),
	seedExistingItems: vi.fn().mockResolvedValue(undefined),
	seedMetadata: vi.fn().mockResolvedValue(undefined),
	readGeneratedItems: vi.fn().mockResolvedValue([
		{
			name: 'Test Item',
			description: 'A test item',
			source_url: 'https://example.com',
			category: 'Testing',
			tags: ['test']
		}
	]),
	collectMetadataFromItems: vi.fn().mockReturnValue({
		categories: [{ id: 'testing', name: 'Testing' }],
		tags: [{ id: 'test', name: 'test' }],
		brands: []
	}),
	cleanupWorkspace: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../utils/process-runner', () => ({
	executeOpenCode: vi.fn().mockReturnValue({
		promise: Promise.resolve({
			stdout: 'Done',
			stderr: '',
			exitCode: 0,
			killed: false,
			duration: 5000
		}),
		kill: vi.fn()
	})
}));

vi.mock('../utils/opencode-config', () => ({
	prepareOpenCodeSessionConfig: vi.fn().mockResolvedValue({
		sessionDir: '/tmp/opencode-generator/user1/opencode/dir1',
		configDir: '/tmp/opencode-generator/user1/opencode/dir1/config',
		model: 'everworks/test-complex-model',
		env: {
			HOME: '/tmp/opencode-generator/user1/opencode/dir1',
			XDG_DATA_HOME: '/tmp/opencode-generator/user1/opencode/dir1/data',
			OPENCODE_CONFIG_DIR: '/tmp/opencode-generator/user1/opencode/dir1/config',
			OPENCODE_CONFIG_CONTENT: '{}',
			OPENCODE_PROVIDER_API_KEY: 'provider-key',
			OPENCODE_ENABLE_EXA: '1',
			OPENCODE_DISABLE_AUTOUPDATE: '1'
		}
	}),
	cleanupOpenCodeSessionConfig: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../prompt/system-prompt', () => ({
	buildSystemPrompt: vi.fn().mockReturnValue('system prompt'),
	buildUserPrompt: vi.fn().mockReturnValue('user prompt'),
	buildSystemPromptVariables: vi.fn().mockReturnValue({}),
	buildUserPromptVariables: vi.fn().mockReturnValue({}),
	DEFAULT_SYSTEM_PROMPT: 'default system prompt',
	DEFAULT_USER_PROMPT: 'default user prompt'
}));

vi.mock('../utils/taxonomy-watcher', () => ({
	startTaxonomyWatcher: vi.fn().mockImplementation((options: TaxonomyWatcherOptions) => {
		capturedWatcherOptions = options;
		return { stop: vi.fn() };
	})
}));

function createMockContext(settingsOverride?: PluginSettings): PluginContext {
	return {
		pluginId: 'opencode',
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
				version: 'v2.5.1'
			}
		),
		getResolvedSettings: vi.fn(),
		onEvent: vi.fn().mockReturnValue({ unsubscribe: vi.fn() }),
		emitEvent: vi.fn(),
		registerCustomCapability: vi.fn(),
		getCustomCapability: vi.fn(),
		hasCustomCapability: vi.fn(),
		listCustomCapabilities: vi.fn()
	} as unknown as PluginContext;
}

function createExecContext(overrides?: Record<string, unknown>) {
	return {
		aiFacade: {
			getProviderConfig: vi.fn().mockResolvedValue({
				providerId: 'test-ai-provider',
				providerName: 'Test AI Provider',
				baseUrl: 'https://ai.example.com/v1',
				apiKey: 'provider-key',
				defaultModel: 'test-default-model',
				routing: {
					complexModel: 'test-complex-model'
				}
			})
		},
		searchFacade: {} as never,
		screenshotFacade: undefined,
		contentExtractorFacade: {} as never,
		promptFacade: undefined,
		logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
		work: {
			id: 'dir1'
		},
		user: { id: 'user1' },
		...overrides
	} as never;
}

describe('OpenCodePlugin', () => {
	let plugin: OpenCodePlugin;

	beforeEach(() => {
		plugin = new OpenCodePlugin();
		capturedWatcherOptions = null;
		vi.clearAllMocks();
	});

	afterEach(async () => {
		await plugin.onUnload();
	});

	it('should have correct plugin metadata', () => {
		expect(plugin.id).toBe('opencode');
		expect(plugin.name).toBe('OpenCode Generator');
		expect(plugin.category).toBe('pipeline');
		expect(plugin.capabilities).toContain('pipeline');
		expect(plugin.configurationMode).toBe('user-required');
	});

	it('should define only hidden CLI version settings and use selectable ai-provider category', () => {
		const props = plugin.settingsSchema.properties!;
		expect(Object.keys(props)).toEqual(['version']);
		// Intentional spec change (T-04, 2026-12-13): the pin moved from v1.19.5 to v2.5.1, the GitHub
		// "Latest" release of anomalyco/opencode (2026-12-09). Was v1.0.223 before 2026-11-05.
		expect(props.version.default).toBe('v2.5.1');
		const manifest = plugin.getManifest();
		expect(manifest.selectableProviderCategories).toContain('ai-provider');
		expect(manifest.selectableProviderCategories).toContain('screenshot');
	});

	it('should return 6 step definitions in correct order', () => {
		const steps = plugin.getStepDefinitions();
		expect(steps.map((s) => s.id)).toEqual([
			'setup-opencode',
			'prepare-context',
			'generate-items',
			'collect-results',
			'capture-screenshots',
			'cleanup'
		]);
		expect(steps[0].position).toEqual({ type: 'first' });
		expect(steps.find((s) => s.id === 'cleanup')?.position).toEqual({ type: 'last' });
	});

	it('should load and unload without error', async () => {
		const ctx = createMockContext();
		await expect(plugin.onLoad(ctx)).resolves.not.toThrow();
		expect(plugin.getState()).toBeNull();
		await expect(plugin.onUnload()).resolves.not.toThrow();
	});

	describe('execute', () => {
		const work = {
			id: 'dir1',
			name: 'Test Work',
			slug: 'test-work',
			description: 'A test work',
			user: { id: 'user1' }
		};

		const request = {
			prompt: 'Generate items for testing tools',
			name: 'Testing Tools'
		};

		const existing = {
			items: [],
			categories: [],
			tags: []
		};

		it('should execute successfully and return items with metadata', async () => {
			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const result = await plugin.execute(work, request, existing, {
				execContext: createExecContext()
			});

			expect(result.success).toBe(true);
			expect(result.outputs.items).toHaveLength(1);
			expect(result.outputs.items[0].name).toBe('Test Item');
			expect(result.outputs.categories).toHaveLength(1);
			expect(result.outputs.tags).toHaveLength(1);
			expect(result.metrics!.itemsProcessed).toBe(1);
			expect(result.warnings).toBeUndefined();
		});

		it('should invoke OpenCode with the provider-qualified session model', async () => {
			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const { executeOpenCode } = await import('../utils/process-runner');

			await plugin.execute(work, request, existing, {
				execContext: createExecContext()
			});

			expect(vi.mocked(executeOpenCode)).toHaveBeenCalledWith(
				expect.objectContaining({
					model: 'everworks/test-complex-model'
				})
			);
		});

		it('passes the resolved CLI version to the session config and the runner', async () => {
			await plugin.onLoad(createMockContext());
			const { executeOpenCode } = await import('../utils/process-runner');
			const { prepareOpenCodeSessionConfig } = await import('../utils/opencode-config');

			await plugin.execute(work, request, existing, { execContext: createExecContext() });

			expect(vi.mocked(prepareOpenCodeSessionConfig)).toHaveBeenCalledWith(
				expect.objectContaining({ cliVersion: 'v2.5.1' })
			);
			expect(vi.mocked(executeOpenCode)).toHaveBeenCalledWith(expect.objectContaining({ cliVersion: 'v2.5.1' }));
		});

		it('keeps a stored v1 pin, so the runner and config stay on the v1 flags', async () => {
			await plugin.onLoad(createMockContext({ version: 'v1.19.5' }));
			const { executeOpenCode } = await import('../utils/process-runner');
			const { prepareOpenCodeSessionConfig } = await import('../utils/opencode-config');

			await plugin.execute(work, request, existing, { execContext: createExecContext() });

			expect(vi.mocked(prepareOpenCodeSessionConfig)).toHaveBeenCalledWith(
				expect.objectContaining({ cliVersion: 'v1.19.5' })
			);
			expect(vi.mocked(executeOpenCode)).toHaveBeenCalledWith(expect.objectContaining({ cliVersion: 'v1.19.5' }));
		});

		it('reports the summed step_finish tokens and cost in the fields the platform reads', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockReturnValueOnce(runResult(usageOf(COMPLETE_RUN)));
			await plugin.onLoad(createMockContext());

			const result = await plugin.execute(work, request, existing, { execContext: createExecContext() });
			const metrics = result.metrics as unknown as {
				tokenUsage?: { total: { totalTokens: number } };
				totalCost?: number;
				custom?: { usage: OpenCodeRunUsage };
			};

			expect(result.success).toBe(true);
			expect(metrics.tokenUsage).toEqual({ total: { totalTokens: 11800 } });
			expect(metrics.totalCost).toBe(0.02);
			expect(metrics.custom?.usage).toMatchObject({ inputTokens: 2000, cacheReadTokens: 9200, partial: false });
			expect(result.warnings).toBeUndefined();
		});

		it('marks the cost partial, not zero, when the final step_finish is missing', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockReturnValueOnce(runResult(usageOf(MISSING_FINAL_STEP_FINISH)));
			await plugin.onLoad(createMockContext());

			const result = await plugin.execute(work, request, existing, { execContext: createExecContext() });
			const metrics = result.metrics as unknown as { totalCost?: number; custom?: { usage: OpenCodeRunUsage } };

			expect(metrics.totalCost).toBe(0.0123);
			expect(metrics.custom?.usage).toMatchObject({ steps: 2, stepsFinished: 1, partial: true });
			expect(result.warnings).toEqual([expect.stringContaining('OpenCode usage is partial')]);
		});

		it('claims no usage when the run printed no step event', async () => {
			await plugin.onLoad(createMockContext());

			const result = await plugin.execute(work, request, existing, { execContext: createExecContext() });

			expect(result.metrics).not.toHaveProperty('tokenUsage');
			expect(result.metrics).not.toHaveProperty('totalCost');
			expect(result.metrics).not.toHaveProperty('custom');
		});

		it("maps OpenCode's own run events to log lines", async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockImplementationOnce((options) => {
				[...COMPLETE_RUN, RETRY].forEach((line) => options.onStdoutLine?.(line));
				return runResult(usageOf(COMPLETE_RUN));
			});
			await plugin.onLoad(createMockContext());
			const logs: Array<{ event: string; message: string; level: string }> = [];

			await plugin.execute(work, request, existing, {
				execContext: createExecContext(),
				onLogEntry: (log) => logs.push(log)
			});

			const messages = logs.filter((log) => log.event === 'message');
			expect(messages).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ level: 'info', message: 'Searching for sources' }),
					expect.objectContaining({ level: 'info', message: 'Tool finished: websearch' }),
					expect.objectContaining({
						level: 'warn',
						message: 'Tool failed: shell (Permission denied: shell)'
					}),
					expect.objectContaining({
						level: 'info',
						message: 'OpenCode step finished (tool-calls, cost $0.0123)'
					}),
					expect.objectContaining({ level: 'warn', message: 'OpenCode retrying (attempt 2): Rate limited' })
				])
			);
			// step_start lines are dropped rather than logged as an unknown event.
			expect(messages.some((log) => log.message.includes('step_start'))).toBe(false);
		});

		it('reports the run cost on a code edit', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockReturnValueOnce(runResult(usageOf(MISSING_FINAL_STEP_FINISH)));
			await plugin.onLoad(createMockContext());

			const edit = await plugin.executeCodeEdit(
				{ prompt: 'Rename the helper', workspaceDir: '/tmp/opencode-generator/user1/repo' } as never,
				{
					execContext: {
						aiFacade: (createExecContext() as { aiFacade: unknown }).aiFacade,
						userId: 'user1',
						workId: 'dir1'
					}
				} as never
			);

			expect(edit.success).toBe(true);
			expect(edit.costUsd).toBe(0.0123);
			expect(edit.extra).toMatchObject({ exitCode: 0, usage: { totalTokens: 5650, partial: true } });
			expect(edit.warnings).toEqual([expect.stringContaining('anomalyco/opencode#26855')]);
			expect(vi.mocked(executeOpenCode)).toHaveBeenCalledWith(expect.objectContaining({ cliVersion: 'v2.5.1' }));
		});

		it('should report progress ending at 100%', async () => {
			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const progressUpdates: Array<{ percent: number }> = [];
			await plugin.execute(
				work,
				request,
				existing,
				{
					execContext: createExecContext()
				},
				(p) => progressUpdates.push(p)
			);

			expect(progressUpdates.length).toBeGreaterThan(0);
			expect(progressUpdates[progressUpdates.length - 1].percent).toBe(100);
		});

		it('should report item-level progress via onNewItem callback', async () => {
			// Make executeOpenCode call onNewItem before resolving
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockImplementationOnce(() => ({
				promise: (async () => {
					// Simulate items being created during generation
					if (capturedWatcherOptions?.onNewItem) {
						capturedWatcherOptions.onNewItem(1, 'item-1.json');
						capturedWatcherOptions.onNewItem(2, 'item-2.json');
						capturedWatcherOptions.onNewItem(3, 'item-3.json');
					}
					return { stdout: 'Done', stderr: '', exitCode: 0, killed: false, duration: 5000 };
				})(),
				kill: vi.fn()
			}));

			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const progressUpdates: Array<{ percent: number; message?: string; itemsProcessed?: number }> = [];
			await plugin.execute(
				work,
				{ ...request, config: { target_items: 10 } },
				existing,
				{
					execContext: createExecContext()
				},
				(p) => progressUpdates.push(p)
			);

			// Find item-level progress updates (those with itemsProcessed)
			const itemUpdates = progressUpdates.filter((p) => p.itemsProcessed !== undefined);
			expect(itemUpdates).toHaveLength(3);

			expect(itemUpdates[0].itemsProcessed).toBe(1);
			expect(itemUpdates[0].message).toBe('1 items generated');
			expect(itemUpdates[0].percent).toBe(35); // 30 + round(1/10 * 53) = 35

			expect(itemUpdates[1].itemsProcessed).toBe(2);
			expect(itemUpdates[1].message).toBe('2 items generated');
			expect(itemUpdates[1].percent).toBe(41); // 30 + round(2/10 * 53) = 41

			expect(itemUpdates[2].itemsProcessed).toBe(3);
			expect(itemUpdates[2].message).toBe('3 items generated');
			expect(itemUpdates[2].percent).toBe(46); // 30 + round(3/10 * 53) = 46
		});

		it('should stream structured OpenCode logs during generation', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockImplementationOnce((options) => {
				options.onStdoutLine?.(
					JSON.stringify({
						type: 'assistant',
						message: {
							content: [{ type: 'text', text: 'Researching sources' }]
						}
					})
				);
				options.onStdoutLine?.(JSON.stringify({ type: 'tool_use', tool: 'web_search' }));
				options.onStdoutLine?.(
					JSON.stringify({
						type: 'tool_result',
						tool: 'web_search',
						result: 'Fetched 10 results'
					})
				);
				options.onStdoutLine?.('Plain text status update');
				options.onStderrLine?.('Minor warning from stderr');

				return {
					promise: Promise.resolve({
						stdout: '',
						stderr: '',
						exitCode: 0,
						killed: false,
						duration: 5000
					}),
					kill: vi.fn()
				};
			});

			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const logs: Array<{
				event: string;
				message: string;
				level: string;
				stepIndex?: number | null;
				stepName?: string | null;
			}> = [];

			await plugin.execute(work, request, existing, {
				execContext: createExecContext(),
				onLogEntry: (log) => logs.push(log)
			});

			expect(logs).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						event: 'step_started',
						message: 'Setup OpenCode',
						stepIndex: 0,
						stepName: 'Setup OpenCode'
					}),
					expect.objectContaining({
						event: 'step_started',
						message: 'Generate Items',
						stepIndex: 2,
						stepName: 'Generate Items'
					}),
					expect.objectContaining({
						event: 'message',
						level: 'info',
						message: 'Researching sources',
						stepIndex: 2,
						stepName: 'Generate Items'
					}),
					expect.objectContaining({
						event: 'message',
						level: 'info',
						message: 'Tool started: web_search'
					}),
					expect.objectContaining({
						event: 'message',
						level: 'info',
						message: 'Tool finished: web_search (Fetched 10 results)'
					}),
					expect.objectContaining({
						event: 'message',
						level: 'info',
						message: 'Plain text status update'
					}),
					expect.objectContaining({
						event: 'message',
						level: 'error',
						message: 'Minor warning from stderr'
					}),
					expect.objectContaining({
						event: 'step_completed',
						message: 'Generate Items',
						stepIndex: 2,
						stepName: 'Generate Items'
					})
				])
			);
		});

		it('should include a warning when CLI exits with non-zero code', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockReturnValueOnce({
				promise: Promise.resolve({
					stdout: '',
					stderr: 'Error: API rate limit exceeded',
					exitCode: 1,
					killed: false,
					duration: 3000
				}),
				kill: vi.fn()
			});

			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const result = await plugin.execute(work, request, existing, {
				execContext: createExecContext()
			});

			expect(result.success).toBe(true);
			expect(result.warnings).toHaveLength(1);
			expect(result.warnings![0]).toContain('API rate limit exceeded');
		});

		it('should use stdout for warning when stderr is empty', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			vi.mocked(executeOpenCode).mockReturnValueOnce({
				promise: Promise.resolve({
					stdout: 'Max turns reached',
					stderr: '',
					exitCode: 1,
					killed: false,
					duration: 3000
				}),
				kill: vi.fn()
			});

			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const result = await plugin.execute(work, request, existing, {
				execContext: createExecContext()
			});

			expect(result.warnings).toHaveLength(1);
			expect(result.warnings![0]).toContain('Max turns reached');
		});

		it('fails cleanly, without throwing, when the provider config has no API key (a demo instance)', async () => {
			// On DEMO=true the AI facade reports the forced openrouter provider
			// with `apiKey` omitted, so OpenCode never gets a key to call a
			// model outside the facade and its quota.
			const { executeOpenCode } = await import('../utils/process-runner');
			const demoConfig = {
				providerId: 'openrouter',
				providerName: 'OpenRouter',
				baseUrl: 'https://openrouter.ai/api/v1',
				apiKey: undefined,
				defaultModel: 'google/gemma-4-31b-it:free',
				routing: { complexModel: 'deepseek/deepseek-r3:free' }
			};
			const getProviderConfig = vi.fn().mockResolvedValue(demoConfig);
			await plugin.onLoad(createMockContext());

			const result = await plugin.execute(work, request, existing, {
				execContext: createExecContext({ aiFacade: { getProviderConfig } })
			});
			const edit = await plugin.executeCodeEdit(
				{ instruction: 'x' } as never,
				{
					execContext: { aiFacade: { getProviderConfig }, userId: 'user1', workId: 'dir1' }
				} as never
			);

			expect(result.success).toBe(false);
			expect(String(result.error)).toContain('missing baseUrl or apiKey');
			expect(edit.success).toBe(false);
			expect(getProviderConfig).toHaveBeenCalledTimes(2);
			expect(executeOpenCode).not.toHaveBeenCalled();
		});

		it('refuses a provider reachable only through the platform transport (local AI), naming why, without running the CLI', async () => {
			const { executeOpenCode } = await import('../utils/process-runner');
			const getProviderConfig = vi.fn().mockResolvedValue({
				providerId: 'fleet-local-ai',
				providerName: 'Local AI on your computers',
				baseUrl: 'https://fleet-local-ai.invalid/v1',
				apiKey: 'fleet-local-ai',
				defaultModel: 'flashnext',
				routing: {},
				fetch: vi.fn()
			});
			await plugin.onLoad(createMockContext());

			const result = await plugin.execute(work, request, existing, {
				execContext: createExecContext({ aiFacade: { getProviderConfig } })
			});
			const edit = await plugin.executeCodeEdit(
				{ instruction: 'x' } as never,
				{ execContext: { aiFacade: { getProviderConfig }, userId: 'user1', workId: 'dir1' } } as never
			);

			expect(result.success).toBe(false);
			expect(String(result.error)).toContain('reachable only through the platform');
			expect(edit.success).toBe(false);
			expect(JSON.stringify(edit)).toContain('reachable only through the platform');
			expect(executeOpenCode).not.toHaveBeenCalled();
		});

		it('should require execContext and still succeed when screenshot facade throws', async () => {
			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			// No execContext → hard failure because AI provider resolution needs facade context
			const result1 = await plugin.execute(work, request, existing);
			expect(result1.success).toBe(false);

			// Reset
			vi.clearAllMocks();
			const plugin2 = new OpenCodePlugin();
			await plugin2.onLoad(createMockContext());

			// Facade throws → pipeline still succeeds
			const result2 = await plugin2.execute(work, request, existing, {
				execContext: {
					...createExecContext(),
					searchFacade: {} as never,
					screenshotFacade: {
						isAvailable: () => true,
						getSmartImage: vi.fn().mockRejectedValue(new Error('Screenshot service down')),
						capture: vi.fn(),
						getScreenshotUrl: vi.fn()
					} as never,
					contentExtractorFacade: {} as never,
					logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
					work,
					user: { id: 'user1' }
				}
			});

			expect(result2.success).toBe(true);
			expect(result2.outputs.items).toHaveLength(1);
			await plugin2.onUnload();
		});

		it('should capture screenshots when facade is available', async () => {
			const ctx = createMockContext();
			await plugin.onLoad(ctx);

			const mockScreenshotFacade = {
				isAvailable: () => true,
				getSmartImage: vi.fn().mockResolvedValue({
					primaryImage: 'https://img.example.com/screenshot.png',
					source: 'screenshot'
				}),
				capture: vi.fn(),
				getScreenshotUrl: vi.fn()
			};

			const result = await plugin.execute(
				work,
				{
					...request,
					config: {
						...(request.config || {}),
						capture_screenshots: true
					}
				},
				existing,
				{
					execContext: {
						...createExecContext(),
						searchFacade: {} as never,
						screenshotFacade: mockScreenshotFacade as never,
						contentExtractorFacade: {} as never,
						logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
						work,
						user: { id: 'user1' }
					}
				}
			);

			expect(result.success).toBe(true);
			expect(mockScreenshotFacade.getSmartImage).toHaveBeenCalled();
			expect(plugin.getState()?.steps.get('capture-screenshots')?.status).toBe('completed');
		});
	});
});
