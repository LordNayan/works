/**
 * Token and cost accounting for `opencode run --format json`.
 *
 * Event schema at the pinned tag, anomalyco/opencode v2.5.1:
 * - `packages/cli/src/run/noninteractive.ts:367-371` writes one JSON object per stdout line,
 *   `{ type, timestamp, sessionID, ...data }`.
 * - `:461-464` builds the step parts: `{ type: 'step_start' | 'step_finish', ..., part: { id, sessionID,
 *   messageID, type: 'step-start' | 'step-finish', ...rest } }`.
 * - `:505-508` fills a live `step_finish` from `session.step.ended`, `rest = { reason, snapshot, cost, tokens }`;
 *   `:634-640` replays, after the session settles, a `step_finish` the live stream missed (`cost: message.cost ?? 0`).
 * - `packages/schema/src/session-event.ts:371-386`: `Step.Ended` carries the step's own `cost` (`Money.USD`, a
 *   finite number, `packages/schema/src/money.ts:6-10`) and `tokens`.
 * - `packages/schema/src/token-usage.ts:5-14`: `tokens = { input, output, reasoning, cache: { read, write } }`;
 *   `:16-18` defines the total as `input + output + reasoning + cache.read + cache.write`.
 *
 * Usage is reported per step, so a run's usage is the sum over its `step_finish` events. A run can still end
 * without the `step_finish` of a step it started (anomalyco/opencode#26855; `session.step.failed` never prints
 * one either), so the sum is then flagged partial instead of being reported as the whole cost.
 */
export interface OpenCodeRunUsage {
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly reasoningTokens: number;
	readonly cacheReadTokens: number;
	readonly cacheWriteTokens: number;
	/** `input + output + reasoning + cache.read + cache.write`, as upstream's `TokenUsage.total`. */
	readonly totalTokens: number;
	/** Sum of the reported `step_finish.part.cost` values, in USD. */
	readonly costUsd: number;
	/** Distinct steps (assistant messages) that printed a `step_start` or a `step_finish`. */
	readonly steps: number;
	/** Distinct steps that printed a `step_finish`. */
	readonly stepsFinished: number;
	/**
	 * True when a started step never printed its `step_finish`, or a `step_finish` carried no numeric cost:
	 * `costUsd` and the token counts then cover only the steps that reported, not the whole run.
	 */
	readonly partial: boolean;
}

interface StepEventPart {
	readonly id?: unknown;
	readonly messageID?: unknown;
	readonly cost?: unknown;
	readonly tokens?: unknown;
}

function readNumber(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readCount(value: unknown): number {
	return readNumber(value) ?? 0;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function readId(value: unknown): string | undefined {
	return typeof value === 'string' && value ? value : undefined;
}

interface StepEvent {
	readonly type: 'step_start' | 'step_finish';
	readonly part: StepEventPart;
}

/** The `step_start` / `step_finish` event on `line`, or `undefined` for any other line (other events, non-JSON). */
function parseStepEvent(line: string): StepEvent | undefined {
	const trimmed = line.trim();
	// Cheap pre-filter: the collector sees every stdout line, most of them text and tool events.
	if (!trimmed.startsWith('{') || !trimmed.includes('"step_')) {
		return undefined;
	}

	let event: Record<string, unknown> | undefined;
	try {
		event = asRecord(JSON.parse(trimmed));
	} catch {
		return undefined;
	}
	const type = event?.type;
	if (type !== 'step_start' && type !== 'step_finish') {
		return undefined;
	}
	return { type, part: (asRecord(event?.part) ?? {}) as StepEventPart };
}

/**
 * Folds `opencode run --format json` stdout lines into one {@link OpenCodeRunUsage}. Feed it every complete
 * stdout line; lines that are not step events (or not JSON) are ignored.
 */
export class OpenCodeUsageCollector {
	private readonly startedSteps = new Set<string>();
	private readonly finishedSteps = new Set<string>();
	private readonly countedParts = new Set<string>();
	private inputTokens = 0;
	private outputTokens = 0;
	private reasoningTokens = 0;
	private cacheReadTokens = 0;
	private cacheWriteTokens = 0;
	private costUsd = 0;
	private costMissing = false;

	consume(line: string): void {
		const event = parseStepEvent(line);
		if (!event) {
			return;
		}

		const stepId = readId(event.part.messageID);
		if (event.type === 'step_start') {
			if (stepId) {
				this.startedSteps.add(stepId);
			}
			return;
		}
		this.addStepFinish(event.part, stepId);
	}

	private addStepFinish(part: StepEventPart, stepId: string | undefined): void {
		if (this.isRepeatedPart(readId(part.id))) {
			return;
		}
		if (stepId) {
			this.startedSteps.add(stepId);
			this.finishedSteps.add(stepId);
		}
		this.addCost(part.cost);
		this.addTokens(part.tokens);
	}

	/**
	 * The same part printed twice (the live stream and the settle-time replay use different part ids, and the replay
	 * only runs for steps the live stream never ended, so this only guards against an exact repeat).
	 */
	private isRepeatedPart(partId: string | undefined): boolean {
		if (!partId) {
			return false;
		}
		if (this.countedParts.has(partId)) {
			return true;
		}
		this.countedParts.add(partId);
		return false;
	}

	private addCost(value: unknown): void {
		const cost = readNumber(value);
		if (cost === undefined) {
			this.costMissing = true;
			return;
		}
		this.costUsd += cost;
	}

	private addTokens(value: unknown): void {
		const tokens = asRecord(value);
		if (!tokens) {
			return;
		}
		const cache = asRecord(tokens.cache) ?? {};
		this.inputTokens += readCount(tokens.input);
		this.outputTokens += readCount(tokens.output);
		this.reasoningTokens += readCount(tokens.reasoning);
		this.cacheReadTokens += readCount(cache.read);
		this.cacheWriteTokens += readCount(cache.write);
	}

	/** `undefined` when the run printed no step event at all, so no usage is claimed (not even zero). */
	summary(): OpenCodeRunUsage | undefined {
		if (this.startedSteps.size === 0 && this.countedParts.size === 0) {
			return undefined;
		}

		let unfinished = 0;
		for (const stepId of this.startedSteps) {
			if (!this.finishedSteps.has(stepId)) {
				unfinished += 1;
			}
		}

		return {
			inputTokens: this.inputTokens,
			outputTokens: this.outputTokens,
			reasoningTokens: this.reasoningTokens,
			cacheReadTokens: this.cacheReadTokens,
			cacheWriteTokens: this.cacheWriteTokens,
			totalTokens:
				this.inputTokens +
				this.outputTokens +
				this.reasoningTokens +
				this.cacheReadTokens +
				this.cacheWriteTokens,
			// Summing per-step floats re-introduces binary noise (0.1 + 0.2); keep a sane currency precision.
			costUsd: Math.round(this.costUsd * 1e6) / 1e6,
			steps: this.startedSteps.size,
			stepsFinished: this.finishedSteps.size,
			partial: unfinished > 0 || this.costMissing
		};
	}
}

/**
 * Pipeline metrics fields the platform reads (`extractPipelineUsageMetrics` in
 * `packages/agent/src/utils/metrics.util.ts`): `tokenUsage.total.totalTokens` and `totalCost` at the metrics root,
 * the same fields the claude-managed-agent plugin fills. Both are omitted when zero, so a run that reported nothing
 * stays "no usage recorded" rather than a hard zero; the full breakdown, with the partial flag, goes to
 * `custom.usage`.
 */
export interface OpenCodeUsageMetricsFields {
	tokenUsage?: { total: { totalTokens: number } };
	totalCost?: number;
}

export function toUsageMetricsFields(usage: OpenCodeRunUsage | undefined): OpenCodeUsageMetricsFields {
	const fields: OpenCodeUsageMetricsFields = {};
	if (!usage) {
		return fields;
	}
	if (usage.totalTokens > 0) {
		fields.tokenUsage = { total: { totalTokens: usage.totalTokens } };
	}
	if (usage.costUsd > 0) {
		fields.totalCost = usage.costUsd;
	}
	return fields;
}

/** The warning attached to a run result whose usage is partial; `undefined` when it is complete. */
export function partialUsageWarning(usage: OpenCodeRunUsage | undefined): string | undefined {
	if (!usage?.partial) {
		return undefined;
	}
	return (
		`OpenCode usage is partial: ${usage.stepsFinished} of ${usage.steps} step(s) reported tokens and cost ` +
		`(a step_finish event was missing or had no cost, see anomalyco/opencode#26855), so the reported ` +
		`$${usage.costUsd} and ${usage.totalTokens} tokens are a lower bound.`
	);
}
