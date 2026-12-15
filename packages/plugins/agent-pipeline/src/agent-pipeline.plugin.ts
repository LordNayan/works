import { runReviewedSourceWorker } from './worker/url-worker.js';
import type {
	IPlugin,
	IPipelinePlugin,
	IFormSchemaProvider,
	PluginContext,
	PluginCategory,
	PluginLogger,
	JsonSchema,
	ValidationResult,
	PipelineStepDefinition,
	PipelineState,
	PipelineExecutionOptions,
	PipelineProgressCallback,
	PipelineResult,
	WorkReference,
	GenerationRequest,
	ExistingItems,
	PluginManifest,
	PluginHealthCheck,
	StepStatus,
	FacadeOptions,
	FormFieldDefinition,
	FormFieldGroup,
	MutableItemData,
	ReferenceEntry
} from '@ever-works/plugin';
import { buildSuccessPipelineResult } from '@ever-works/plugin';
import { collectMetadataFromItems, createItemLookupIndex, isItemDuplicate } from '@ever-works/plugin';
import type { AgentPipelineStepId, TokenUsageBreakdown, AgentTokenUsage } from './types.js';
import { AGENT_PIPELINE_STEP_IDS, DEFAULT_MAX_STEPS, TokenUsageAccumulator } from './types.js';
import { STEP_DEFINITIONS } from './steps.js';
import {
	getFormFields as formFields,
	getFormGroups as formGroups,
	validateFormInput as formValidate,
	getDefaultValues as formDefaults
} from './form-schema.js';
import { createWorkspace, collectItemsFromWorkspace, cleanupWorkspace } from './utils/sandbox-workspace.js';
import { captureScreenshots } from './utils/screenshot-capture.js';
import {
	initializeState,
	updateStepState,
	reportProgress,
	buildMetrics,
	buildErrorResult,
	buildCancelledResult,
	finalizeCompletedState
} from './utils/pipeline-helpers.js';
import { queryDataSources } from './utils/data-source-helpers.js';
import { deduplicateGeneratedItems } from './utils/generation-results.js';
import { getExecutionModelNames, resolveAiProvider } from './utils/model-wrapper.js';
import { createAgentGeneration, emitLog } from './agent-generation.js';

export class AgentPipelinePlugin implements IPlugin, IPipelinePlugin<AgentPipelineStepId>, IFormSchemaProvider {
	readonly id = 'agent-pipeline';
	readonly name = 'Agent Pipeline';
	readonly version = '1.0.0';
	readonly category: PluginCategory = 'pipeline';
	readonly capabilities = ['pipeline', 'form-schema-provider'] as const;
	readonly configurationMode = 'hybrid' as const;
	readonly handledConfigFields = ['*'] as const;

	readonly settingsSchema: JsonSchema = {
		type: 'object',
		properties: {
			maxSteps: {
				type: 'integer',
				title: 'Max Steps',
				description: 'Maximum number of agent tool-calling steps',
				default: DEFAULT_MAX_STEPS,
				minimum: 10,
				maximum: 500,
				'x-hidden': true
			}
		}
	};

	private context: PluginContext | null = null;
	private state: PipelineState<AgentPipelineStepId> | null = null;
	private abortController: AbortController | null = null;

	// ── IPlugin lifecycle ──────────────────────────────────────────────

	async onLoad(context: PluginContext): Promise<void> {
		this.context = context;
		context.logger.log('Agent Pipeline plugin loaded');
	}

	async onUnload(): Promise<void> {
		await this.cancel();
		this.context = null;
	}

	async healthCheck(): Promise<PluginHealthCheck> {
		return { status: 'healthy', message: 'Agent Pipeline plugin is ready', checkedAt: Date.now() };
	}

	getManifest(): PluginManifest {
		return {
			id: this.id,
			name: this.name,
			version: this.version,
			description: 'Autonomous tool-based pipeline that researches and generates work items using an AI agent',
			category: this.category,
			capabilities: [...this.capabilities],
			author: { name: 'Ever Works Team' },
			license: 'AGPL-3.0',
			builtIn: true,
			autoEnable: true,
			systemPlugin: true,
			visibility: 'public',
			defaultForCapabilities: ['pipeline'],
			selectableProviderCategories: ['ai-provider', 'search', 'screenshot', 'content-extractor', 'data-source'],
			readme: [
				'# Agent Pipeline Plugin',
				'',
				'Autonomous tool-based pipeline that researches and generates work items.',
				'',
				'## How it works',
				'',
				'1. **Prepare Context** - Loads existing items, queries data sources',
				'2. **Generate Items** - AI agent researches and creates items',
				'3. **Collect Results** - Gathers generated items',
				'4. **Capture Screenshots** - Takes screenshots for items that need images',
				'5. **Cleanup** - Releases resources'
			].join('\n'),
			icon: {
				type: 'svg',
				value: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none"><defs><linearGradient id="g" x1="4" y1="44" x2="44" y2="4"><stop stop-color="#7C3AED"/><stop offset="1" stop-color="#06B6D4"/></linearGradient></defs><rect x="4" y="4" width="40" height="40" rx="12" fill="url(#g)"/><path d="M15 15l9 9M15 33l9-9M33 24h-9" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".5"/><circle cx="15" cy="15" r="4" fill="#fff" fill-opacity=".9"/><circle cx="15" cy="33" r="4" fill="#fff" fill-opacity=".9"/><circle cx="33" cy="24" r="5" fill="#FCD34D"/></svg>'
			}
		};
	}

	// ── IFormSchemaProvider ─────────────────────────────────────────────

	getFormFields(): FormFieldDefinition[] {
		return formFields();
	}

	getFormGroups(): FormFieldGroup[] {
		return formGroups();
	}

	validateFormInput(values: Record<string, unknown>): ValidationResult {
		return formValidate(values);
	}

	getDefaultValues(): Record<string, unknown> {
		return formDefaults(this.getFormFields());
	}

	// ── IPipelinePlugin ─────────────────────────────────────────────────

	getStepDefinitions(): readonly PipelineStepDefinition<AgentPipelineStepId>[] {
		return STEP_DEFINITIONS;
	}

	async generateReviewedItem(extract: (repair: boolean) => Promise<boolean>) {
		await runReviewedSourceWorker(extract);
	}

	async execute(
		work: WorkReference,
		request: GenerationRequest,
		existing: ExistingItems,
		options?: PipelineExecutionOptions,
		onProgress?: PipelineProgressCallback
	): Promise<PipelineResult> {
		const startTime = Date.now();
		const execContext = options?.execContext;
		if (!execContext) {
			return this.handleError(
				new Error('Execution context (execContext) is required for agent-pipeline'),
				startTime
			);
		}

		const userId = execContext.user?.id ?? work.user?.id;
		if (!userId) {
			return this.handleError(new Error('User ID is required'), startTime);
		}

		if (this.abortController) {
			return this.handleError(
				new Error(
					'Agent Pipeline is already executing another generation. Wait for it to finish or cancel it first.'
				),
				startTime
			);
		}

		this.abortController = new AbortController();
		const signal = options?.signal ?? this.abortController.signal;
		this.state = initializeState();

		const logger = this.context?.logger ?? console;
		const onLogEntry = options?.onLogEntry;

		const facadeOptions: FacadeOptions = { userId, workId: work.id };

		const tokenAccumulator = new TokenUsageAccumulator();
		const processedReferences: ReferenceEntry[] = [];
		let workspacePath: string | null = null;

		try {
			// ── Step 1: Prepare Context ────────────────────────────────
			this.setState('prepare-context', 'running');
			reportProgress(onProgress, 0, 10, 'Prepare Context');
			emitLog(onLogEntry, 'step_started', 'Prepare Context', 0);

			const { providerConfig, modelName } = await resolveAiProvider(execContext, facadeOptions);
			if (!providerConfig || !modelName) {
				return this.handleError(
					new Error(
						providerConfig
							? `AI provider "${providerConfig.providerId}" has no model configured. ` +
									'Set a defaultModel or complexModel in provider settings.'
							: 'AI provider missing baseUrl or apiKey. Please configure the AI provider settings.'
					),
					startTime
				);
			}

			workspacePath = await createWorkspace(userId, work.id, existing, work, request);
			const dataSourceItems = await this.queryDataSources(
				execContext,
				work,
				userId,
				request,
				existing,
				workspacePath,
				logger
			);

			this.setState('prepare-context', 'completed');
			emitLog(onLogEntry, 'step_completed', 'Prepare Context', 0);
			if (signal.aborted) return this.handleCancel(startTime);

			// ── Step 2: Generate Items ─────────────────────────────────
			this.setState('generate-items', 'running');
			reportProgress(onProgress, 1, 20, 'Generate Items');
			emitLog(onLogEntry, 'step_started', 'Generate Items', 1);

			const { warnings, tokenUsage } = await this.runAgentGeneration({
				providerConfig,
				workspacePath,
				execContext,
				facadeOptions,
				work,
				request,
				existing,
				onProgress,
				signal,
				logger,
				tokenAccumulator,
				onLogEntry,
				processedReferences
			});

			if (signal.aborted) {
				this.setState('generate-items', 'failed', 'Cancelled');
				emitLog(onLogEntry, 'step_failed', 'Generate Items: Cancelled', 1, 'warn');
				return this.handleCancel(startTime);
			}

			this.setState('generate-items', 'completed');
			emitLog(onLogEntry, 'step_completed', 'Generate Items', 1);

			const totalCost = await this.calculateGenerationCost(
				execContext,
				facadeOptions,
				providerConfig,
				tokenUsage
			);

			// ── Step 3: Collect Results ────────────────────────────────
			this.setState('collect-results', 'running');
			reportProgress(onProgress, 2, 82, 'Collect Results');
			emitLog(onLogEntry, 'step_started', 'Collect Results', 2);

			const items = await this.collectAndMergeResults(workspacePath, dataSourceItems, logger);
			const metadata = collectMetadataFromItems(items);
			this.setState('collect-results', 'completed');
			emitLog(onLogEntry, 'step_completed', 'Collect Results', 2);

			// ── Step 4: Capture Screenshots ────────────────────────────
			const screenshotWarnings = await this.runScreenshotCapture(
				request,
				execContext,
				items,
				facadeOptions,
				signal,
				onProgress,
				logger
			);
			warnings.push(...screenshotWarnings);

			// ── Step 5: Cleanup ────────────────────────────────────────
			this.setState('cleanup', 'running');
			reportProgress(onProgress, 4, 95, 'Cleanup');
			emitLog(onLogEntry, 'step_started', 'Cleanup', 4);

			if (workspacePath) {
				await cleanupWorkspace(workspacePath);
				workspacePath = null;
			}

			this.setState('cleanup', 'completed');
			emitLog(onLogEntry, 'step_completed', 'Cleanup', 4);

			if (signal.aborted) return this.handleCancel(startTime);

			// ── Build result ───────────────────────────────────────────
			reportProgress(onProgress, 5, 100, 'Complete');
			this.state = finalizeCompletedState(this.state!);

			return this.buildSuccessResult(
				items,
				metadata,
				startTime,
				warnings,
				tokenUsage,
				totalCost,
				processedReferences
			);
		} catch (error) {
			const err = error instanceof Error ? error : new Error(String(error));
			logger.error(`Agent pipeline failed: ${err.message}`);
			if (workspacePath) {
				await cleanupWorkspace(workspacePath);
			}
			return this.handleError(err, startTime);
		} finally {
			this.abortController = null;
		}
	}

	async cancel(): Promise<void> {
		this.abortController?.abort();
	}

	getState(): PipelineState<AgentPipelineStepId> | null {
		return this.state;
	}

	// ── Private helpers ────────────────────────────────────────────────

	private readonly queryDataSources = queryDataSources;

	private readonly runAgentGeneration = createAgentGeneration(() => this.context);

	private async calculateGenerationCost(
		execContext: NonNullable<PipelineExecutionOptions['execContext']>,
		facadeOptions: FacadeOptions,
		providerConfig: Awaited<
			ReturnType<NonNullable<PipelineExecutionOptions['execContext']>['aiFacade']['getProviderConfig']>
		>,
		tokenUsage: TokenUsageBreakdown
	): Promise<number | undefined> {
		const { parentModelName, workerModelName } = getExecutionModelNames(providerConfig);
		if (!parentModelName || !workerModelName) {
			return undefined;
		}

		const [parentModel, workerModel] = await Promise.all([
			execContext.aiFacade.resolveModelMetadata(parentModelName, facadeOptions),
			parentModelName === workerModelName
				? Promise.resolve(null)
				: execContext.aiFacade.resolveModelMetadata(workerModelName, facadeOptions)
		]);

		const parentCost = this.calculateModelUsageCost(parentModel, tokenUsage.parent);
		const workerCost = this.calculateModelUsageCost(
			parentModelName === workerModelName ? parentModel : workerModel,
			tokenUsage.workers
		);
		const totalCost = [parentCost, workerCost].reduce<number>((sum, cost) => sum + (cost ?? 0), 0);

		return totalCost > 0 ? totalCost : undefined;
	}

	private calculateModelUsageCost(
		model: Awaited<
			ReturnType<NonNullable<PipelineExecutionOptions['execContext']>['aiFacade']['resolveModelMetadata']>
		>,
		usage: AgentTokenUsage
	): number | null {
		if (typeof model?.inputCostPer1k !== 'number' || typeof model?.outputCostPer1k !== 'number') {
			return null;
		}

		const inputCost = (usage.inputTokens * model.inputCostPer1k) / 1000;
		const outputCost = (usage.outputTokens * model.outputCostPer1k) / 1000;
		return inputCost + outputCost;
	}

	private async collectAndMergeResults(
		workspacePath: string,
		dataSourceItems: MutableItemData[],
		logger: PluginLogger
	): Promise<MutableItemData[]> {
		const collectedAgentItems = await collectItemsFromWorkspace(workspacePath, logger);
		const agentItems = deduplicateGeneratedItems(collectedAgentItems as MutableItemData[], logger);
		const agentLookup = createItemLookupIndex(agentItems);
		const uniqueDsItems = dataSourceItems.filter((item) => !isItemDuplicate(item, agentLookup));
		const total = agentItems.length + uniqueDsItems.length;
		logger.log(
			`Collected ${total} items (${agentItems.length} from agent, ${uniqueDsItems.length} from data sources)`
		);
		return [...agentItems, ...uniqueDsItems];
	}

	private async runScreenshotCapture(
		request: GenerationRequest,
		execContext: NonNullable<PipelineExecutionOptions['execContext']>,
		items: MutableItemData[],
		facadeOptions: FacadeOptions,
		signal: AbortSignal,
		onProgress: PipelineProgressCallback | undefined,
		logger: PluginLogger
	): Promise<string[]> {
		const shouldCapture = (request.config || {}).capture_screenshots !== false;

		if (!shouldCapture || items.length === 0 || signal.aborted) {
			this.setState('capture-screenshots', 'skipped');
			return [];
		}

		if (!execContext.screenshotFacade.isAvailable()) {
			this.setState('capture-screenshots', 'skipped');
			return ['Screenshot provider is not configured. Enable a screenshot plugin to capture item images.'];
		}

		this.setState('capture-screenshots', 'running');
		reportProgress(onProgress, 3, 85, 'Capture Screenshots');

		const { status, errors } = await captureScreenshots(items, {
			screenshotFacade: execContext.screenshotFacade,
			facadeOptions,
			signal,
			logger
		});
		this.setState('capture-screenshots', status);

		if (errors.length > 0) {
			const providerName = await execContext.screenshotFacade.getActiveProviderName?.(facadeOptions);
			const label = providerName ? `Screenshot capture (${providerName})` : 'Screenshot capture';
			const unique = [...new Set(errors)];
			return [`${label} failed for ${errors.length} item(s): ${unique.join('; ')}`];
		}
		return [];
	}

	private buildSuccessResult(
		items: MutableItemData[],
		metadata: ReturnType<typeof collectMetadataFromItems>,
		startTime: number,
		warnings?: string[],
		tokenUsage?: TokenUsageBreakdown,
		totalCost?: number,
		references: ReferenceEntry[] = []
	): PipelineResult {
		const duration = Date.now() - startTime;
		return buildSuccessPipelineResult(
			{
				items,
				categories: metadata.categories,
				tags: metadata.tags,
				brands: metadata.brands,
				collections: metadata.collections,
				extra: {
					references
				}
			},
			{
				metrics: buildMetrics(startTime, duration, items.length, tokenUsage, totalCost),
				duration,
				stepsCompleted: AGENT_PIPELINE_STEP_IDS.length,
				totalSteps: AGENT_PIPELINE_STEP_IDS.length,
				state: this.state!,
				warnings
			}
		);
	}

	private setState(stepId: AgentPipelineStepId, status: StepStatus, error?: string): void {
		if (this.state) {
			this.state = updateStepState(this.state, stepId, status, error);
		}
	}

	private handleError(error: Error, startTime: number): PipelineResult {
		const { result, state } = buildErrorResult(this.state, error, startTime);
		this.state = state;
		return result;
	}

	private handleCancel(startTime: number): PipelineResult {
		const { result, state } = buildCancelledResult(this.state, startTime);
		this.state = state;
		return result;
	}
}

export default AgentPipelinePlugin;
