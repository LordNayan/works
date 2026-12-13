import { asRecord, parseExecEvent, readTurnUsage, type CodexExecEvent, type CodexTurnUsage } from './exec-events.js';

/**
 * Token accounting for `codex exec --json`, at the pinned tag openai/codex rust-v0.177.4 (read from source; no binary
 * was run):
 *
 * - `turn.completed.usage` is the thread's running total, not the turn's own share: exec keeps the last
 *   `ThreadTokenUsageUpdated.token_usage` (`codex-rs/exec/src/event_processor_with_jsonl_output.rs:548-551`) and
 *   prints its `total` (`:125-136`, `:572-583`). Exec shuts down once its turn ends (`:572-609`: completed, failed
 *   and interrupted all return `InitiateShutdown`) and only the main thread's notifications reach the stream
 *   (`codex-rs/exec/src/lib.rs:2135-2140`), so a run prints at most one `turn.completed`; the last one is the
 *   run's total.
 * - A failed turn prints `turn.failed` with no usage (`event_processor_with_jsonl_output.rs:584-604`) and an
 *   interrupted one prints neither (`:605-609`), so such a run reports no tokens even though it spent some.
 * - `cached_input_tokens` is the cached share OF `input_tokens` and `reasoning_output_tokens` the reasoning share OF
 *   `output_tokens` (OpenAI usage semantics), so the total is `input + output`, the same rule as the fleet node's
 *   codex reader (`apps/node/src/core/executors/model-cli.ts`, `totalTokensOf`).
 * - A sub-agent (`collab_tool_call` with `tool: "spawn_agent"`, `codex-rs/exec/src/exec_events.rs:225-264`; the `multi_agent` feature
 *   is on by default, `codex-rs/features/src/lib.rs:1851-1856`) runs on its own thread, whose usage exec does not
 *   print, so the total then covers the main agent only.
 *
 * Codex prints no price, so no cost is derived here.
 */
export interface CodexRunUsage {
	/** Input tokens, cached ones included. */
	readonly inputTokens: number;
	readonly cachedInputTokens: number;
	readonly cacheWriteInputTokens: number;
	/** Output tokens, reasoning ones included. */
	readonly outputTokens: number;
	readonly reasoningOutputTokens: number;
	/** `inputTokens + outputTokens`. */
	readonly totalTokens: number;
	/** Turns that started (a `turn.started`, or a `turn.completed` / `turn.failed` without one). */
	readonly turns: number;
	/** Turns that printed `turn.completed`, the only event that carries usage. */
	readonly turnsCompleted: number;
	/** Sub-agents spawned; their tokens are not in the totals. */
	readonly subAgents: number;
	/**
	 * True when the totals are a lower bound: a turn started without printing `turn.completed` (failed, interrupted,
	 * killed), or the run spawned sub-agents.
	 */
	readonly partial: boolean;
}

const NO_TOKENS: CodexTurnUsage = {
	inputTokens: 0,
	cachedInputTokens: 0,
	cacheWriteInputTokens: 0,
	outputTokens: 0,
	reasoningOutputTokens: 0
};

function isSubAgentSpawn(event: CodexExecEvent): boolean {
	if (event.type !== 'item.completed') {
		return false;
	}
	const item = asRecord(event.item);
	return item?.type === 'collab_tool_call' && item.tool === 'spawn_agent' && item.status !== 'failed';
}

/**
 * Folds one `codex exec --json` run's stdout lines into a {@link CodexRunUsage}. Feed it every complete stdout line;
 * lines that are not events (or not JSON) are ignored.
 */
export class CodexUsageCollector {
	private tokens: CodexTurnUsage = NO_TOKENS;
	private turnsStarted = 0;
	private turnsEnded = 0;
	private turnsCompleted = 0;
	private subAgents = 0;

	consume(line: string): void {
		const event = parseExecEvent(line);
		if (!event) {
			return;
		}
		if (event.type === 'turn.started') {
			this.turnsStarted += 1;
		} else if (event.type === 'turn.completed') {
			this.turnsEnded += 1;
			this.turnsCompleted += 1;
			// The running thread total: the latest one replaces, never adds to, the previous.
			this.tokens = readTurnUsage(event.usage);
		} else if (event.type === 'turn.failed') {
			this.turnsEnded += 1;
		} else if (isSubAgentSpawn(event)) {
			this.subAgents += 1;
		}
	}

	/** `undefined` when the run printed no turn event at all, so no usage is claimed (not even zero). */
	summary(): CodexRunUsage | undefined {
		const turns = Math.max(this.turnsStarted, this.turnsEnded);
		if (turns === 0) {
			return undefined;
		}
		return {
			...this.tokens,
			totalTokens: this.tokens.inputTokens + this.tokens.outputTokens,
			turns,
			turnsCompleted: this.turnsCompleted,
			subAgents: this.subAgents,
			partial: this.turnsCompleted < turns || this.subAgents > 0
		};
	}
}

/**
 * The usage of several `codex exec` runs of one job (a generation run and its structured-output recovery run), summed:
 * each run is its own thread, so their totals add up. `undefined` when no run reported usage.
 */
export function sumRunUsage(runs: ReadonlyArray<CodexRunUsage | undefined>): CodexRunUsage | undefined {
	const reported = runs.filter((run): run is CodexRunUsage => run !== undefined);
	if (reported.length === 0) {
		return undefined;
	}
	const sum = (pick: (run: CodexRunUsage) => number) => reported.reduce((total, run) => total + pick(run), 0);
	return {
		inputTokens: sum((run) => run.inputTokens),
		cachedInputTokens: sum((run) => run.cachedInputTokens),
		cacheWriteInputTokens: sum((run) => run.cacheWriteInputTokens),
		outputTokens: sum((run) => run.outputTokens),
		reasoningOutputTokens: sum((run) => run.reasoningOutputTokens),
		totalTokens: sum((run) => run.totalTokens),
		turns: sum((run) => run.turns),
		turnsCompleted: sum((run) => run.turnsCompleted),
		subAgents: sum((run) => run.subAgents),
		partial: reported.some((run) => run.partial)
	};
}

/**
 * Pipeline metrics fields the platform reads (`extractPipelineUsageMetrics` in
 * `packages/agent/src/utils/metrics.util.ts`): `tokenUsage.total.totalTokens` at the metrics root, as the opencode and
 * claude-managed-agent plugins fill it. Omitted when zero, so a run that reported nothing stays "no usage recorded"
 * rather than a hard zero. No `totalCost`: Codex prints no price. The full breakdown, with the partial flag, goes to
 * `custom.usage`.
 */
export interface CodexUsageMetricsFields {
	tokenUsage?: { total: { totalTokens: number } };
}

export function toUsageMetricsFields(usage: CodexRunUsage | undefined): CodexUsageMetricsFields {
	if (!usage || usage.totalTokens <= 0) {
		return {};
	}
	return { tokenUsage: { total: { totalTokens: usage.totalTokens } } };
}

/** The warning attached to a run result whose usage is partial; `undefined` when it is complete. */
export function partialUsageWarning(usage: CodexRunUsage | undefined): string | undefined {
	if (!usage?.partial) {
		return undefined;
	}
	const reasons: string[] = [];
	if (usage.turnsCompleted < usage.turns) {
		reasons.push(
			`${usage.turns - usage.turnsCompleted} of ${usage.turns} turn(s) ended without turn.completed, the only ` +
				'event that carries usage'
		);
	}
	if (usage.subAgents > 0) {
		reasons.push(`${usage.subAgents} sub-agent(s) ran on threads whose usage codex exec does not print`);
	}
	return `Codex usage is partial (${reasons.join('; ')}), so the reported ${usage.totalTokens} tokens are a lower bound.`;
}
