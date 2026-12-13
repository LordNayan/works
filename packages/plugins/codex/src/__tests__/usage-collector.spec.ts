import { describe, expect, it } from 'vitest';

import {
	CodexUsageCollector,
	partialUsageWarning,
	sumRunUsage,
	toUsageMetricsFields,
	type CodexRunUsage
} from '../utils/usage-collector.js';
import {
	COMPLETED_RUN,
	COMPLETED_RUN_TOTAL_TOKENS,
	FAILED_RUN,
	INTERRUPTED_RUN,
	SUB_AGENT_RUN,
	THREAD_STARTED,
	TURN_COMPLETED,
	TURN_STARTED
} from './fixtures/codex-exec-json.js';

function collect(lines: readonly string[]): CodexRunUsage | undefined {
	const collector = new CodexUsageCollector();
	for (const line of lines) {
		collector.consume(line);
	}
	return collector.summary();
}

describe('codex usage collector (codex exec --json, rust-v0.177.4)', () => {
	it('reads the tokens of a completed run from its turn.completed event', () => {
		expect(collect(COMPLETED_RUN)).toEqual({
			inputTokens: 24763,
			cachedInputTokens: 24448,
			cacheWriteInputTokens: 0,
			outputTokens: 1122,
			reasoningOutputTokens: 640,
			totalTokens: COMPLETED_RUN_TOTAL_TOKENS,
			turns: 1,
			turnsCompleted: 1,
			subAgents: 0,
			partial: false
		});
	});

	it('counts cached input inside input and reasoning inside output, never on top', () => {
		const usage = collect(COMPLETED_RUN);
		expect(usage?.totalTokens).toBe(24763 + 1122);
	});

	it('records no usage when the run printed no event at all', () => {
		expect(collect([])).toBeUndefined();
		expect(collect(['Reading additional input from stdin...', 'not json', '{"no":"type"}'])).toBeUndefined();
	});

	it('records no usage when the run never started a turn', () => {
		expect(collect([THREAD_STARTED])).toBeUndefined();
	});

	it('flags a failed turn as partial: turn.failed carries no usage', () => {
		const usage = collect(FAILED_RUN);
		expect(usage).toMatchObject({ totalTokens: 0, turns: 1, turnsCompleted: 0, partial: true });
	});

	it('flags an interrupted or killed run as partial: it printed turn.started and nothing after', () => {
		const usage = collect(INTERRUPTED_RUN);
		expect(usage).toMatchObject({ totalTokens: 0, turns: 1, turnsCompleted: 0, partial: true });
	});

	it('flags a run that spawned sub-agents as partial: their threads report their own usage', () => {
		const usage = collect(SUB_AGENT_RUN);
		expect(usage).toMatchObject({
			totalTokens: COMPLETED_RUN_TOTAL_TOKENS,
			turnsCompleted: 1,
			subAgents: 1,
			partial: true
		});
	});

	it('treats usage as the running thread total: a later turn.completed replaces an earlier one', () => {
		const later = TURN_COMPLETED.replace('"input_tokens":24763', '"input_tokens":30000');
		const usage = collect([TURN_STARTED, TURN_COMPLETED, TURN_STARTED, later]);
		expect(usage).toMatchObject({ inputTokens: 30000, totalTokens: 30000 + 1122, turns: 2, partial: false });
	});

	it('reads a missing or non-numeric count as zero', () => {
		const usage = collect([
			TURN_STARTED,
			JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 'many', output_tokens: 12 } })
		]);
		expect(usage).toMatchObject({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 12, totalTokens: 12 });
	});

	it('counts a turn.completed without a turn.started as one complete turn', () => {
		expect(collect([TURN_COMPLETED])).toMatchObject({ turns: 1, turnsCompleted: 1, partial: false });
	});
});

describe('sumRunUsage', () => {
	it('adds the generation run and the recovery run, each its own thread', () => {
		const run = collect(COMPLETED_RUN)!;
		const usage = sumRunUsage([run, run]);
		expect(usage).toMatchObject({
			inputTokens: 2 * 24763,
			cachedInputTokens: 2 * 24448,
			outputTokens: 2 * 1122,
			totalTokens: 2 * COMPLETED_RUN_TOTAL_TOKENS,
			turns: 2,
			turnsCompleted: 2,
			partial: false
		});
	});

	it('is partial when any run is partial, and skips runs that reported nothing', () => {
		const usage = sumRunUsage([collect(COMPLETED_RUN), undefined, collect(FAILED_RUN)]);
		expect(usage).toMatchObject({
			totalTokens: COMPLETED_RUN_TOTAL_TOKENS,
			turns: 2,
			turnsCompleted: 1,
			partial: true
		});
	});

	it('records no usage when no run reported any', () => {
		expect(sumRunUsage([])).toBeUndefined();
		expect(sumRunUsage([undefined, undefined])).toBeUndefined();
	});
});

describe('toUsageMetricsFields', () => {
	it('fills tokenUsage.total.totalTokens and no totalCost (Codex prints no price)', () => {
		expect(toUsageMetricsFields(collect(COMPLETED_RUN))).toEqual({
			tokenUsage: { total: { totalTokens: COMPLETED_RUN_TOTAL_TOKENS } }
		});
	});

	it('leaves the metrics untouched when no usage or zero tokens were reported', () => {
		expect(toUsageMetricsFields(undefined)).toEqual({});
		expect(toUsageMetricsFields(collect(FAILED_RUN))).toEqual({});
	});

	it('still reports the tokens of a partial run, as a lower bound', () => {
		expect(toUsageMetricsFields(collect(SUB_AGENT_RUN))).toEqual({
			tokenUsage: { total: { totalTokens: COMPLETED_RUN_TOTAL_TOKENS } }
		});
	});
});

describe('partialUsageWarning', () => {
	it('says nothing for complete or missing usage', () => {
		expect(partialUsageWarning(undefined)).toBeUndefined();
		expect(partialUsageWarning(collect(COMPLETED_RUN))).toBeUndefined();
	});

	it('names the turns that ended without turn.completed', () => {
		const warning = partialUsageWarning(collect(FAILED_RUN));
		expect(warning).toContain('Codex usage is partial');
		expect(warning).toContain('1 of 1 turn(s) ended without turn.completed');
		expect(warning).toContain('0 tokens are a lower bound');
	});

	it('names the sub-agents whose usage is not printed', () => {
		const warning = partialUsageWarning(collect(SUB_AGENT_RUN));
		expect(warning).toContain('1 sub-agent(s)');
		expect(warning).toContain(`${COMPLETED_RUN_TOTAL_TOKENS} tokens are a lower bound`);
		expect(warning).not.toContain('turn(s) ended');
	});
});
