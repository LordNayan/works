import { describe, expect, it } from 'vitest';
import {
	OpenCodeUsageCollector,
	partialUsageWarning,
	toUsageMetricsFields,
	type OpenCodeRunUsage
} from '../utils/usage-collector';
import {
	COMPLETE_RUN,
	MISSING_FINAL_STEP_FINISH,
	RETRY,
	RUN_ERROR,
	STEP_1_FINISH,
	STEP_1_START,
	STEP_1_TEXT
} from './fixtures/opencode-run-json';

function collect(lines: readonly string[]): OpenCodeRunUsage | undefined {
	const collector = new OpenCodeUsageCollector();
	for (const line of lines) {
		collector.consume(line);
	}
	return collector.summary();
}

describe('OpenCodeUsageCollector', () => {
	it('sums tokens and cost over every step_finish of a complete run', () => {
		expect(collect(COMPLETE_RUN)).toEqual({
			inputTokens: 2000,
			outputTokens: 450,
			reasoningTokens: 50,
			cacheReadTokens: 9200,
			cacheWriteTokens: 100,
			totalTokens: 11800,
			costUsd: 0.02,
			steps: 2,
			stepsFinished: 2,
			partial: false
		});
	});

	it('flags the usage partial, not zero, when the final step_finish is missing (anomalyco/opencode#26855)', () => {
		const usage = collect(MISSING_FINAL_STEP_FINISH);

		expect(usage).toMatchObject({
			totalTokens: 5650,
			costUsd: 0.0123,
			steps: 2,
			stepsFinished: 1,
			partial: true
		});
	});

	it('flags a run whose only step never finished as partial with what it has', () => {
		expect(collect([STEP_1_START, STEP_1_TEXT])).toMatchObject({
			totalTokens: 0,
			costUsd: 0,
			steps: 1,
			stepsFinished: 0,
			partial: true
		});
	});

	it('flags a step_finish without a numeric cost as partial', () => {
		const withoutCost = JSON.parse(STEP_1_FINISH) as { part: Record<string, unknown> };
		delete withoutCost.part.cost;

		expect(collect([STEP_1_START, JSON.stringify(withoutCost)])).toMatchObject({
			totalTokens: 5650,
			costUsd: 0,
			partial: true
		});
	});

	it('claims no usage for a run that printed no step event', () => {
		expect(collect([RUN_ERROR, RETRY, 'not json', ''])).toBeUndefined();
	});

	it('counts a repeated step_finish part once', () => {
		expect(collect([...COMPLETE_RUN, STEP_1_FINISH])).toMatchObject({ totalTokens: 11800, costUsd: 0.02 });
	});

	// Upstream writes each event with JSON.stringify (noninteractive.ts:367-371 at v2.5.1), so the `type`
	// value always appears as the literal "step_start" / "step_finish" the collector pre-filters on. The
	// filter only looks for `"step_`, so spacing and key order do not matter either.
	it('counts a step_finish however its JSON is spaced or ordered', () => {
		const { type, timestamp, sessionID, part } = JSON.parse(STEP_1_FINISH) as Record<string, unknown>;
		const reordered = JSON.stringify({ part, sessionID, timestamp, type }, null, 1).replace(/\n/g, ' ');

		expect(collect([reordered])).toMatchObject({ totalTokens: 5650, costUsd: 0.0123, partial: false });
	});

	it('ignores non-step events that mention step_ in their text', () => {
		const text = JSON.stringify({ type: 'text', part: { text: '"step_finish" is the event name' } });
		expect(collect([text])).toBeUndefined();
	});
});

describe('toUsageMetricsFields', () => {
	it('writes the root fields the platform reads (tokenUsage.total.totalTokens, totalCost)', () => {
		expect(toUsageMetricsFields(collect(COMPLETE_RUN))).toEqual({
			tokenUsage: { total: { totalTokens: 11800 } },
			totalCost: 0.02
		});
	});

	it('omits zero totals so an unreported run is not a hard zero', () => {
		expect(toUsageMetricsFields(collect([STEP_1_START]))).toEqual({});
		expect(toUsageMetricsFields(undefined)).toEqual({});
	});
});

describe('partialUsageWarning', () => {
	it('names the missing steps and the upstream issue for partial usage', () => {
		const warning = partialUsageWarning(collect(MISSING_FINAL_STEP_FINISH));

		expect(warning).toContain('1 of 2 step(s)');
		expect(warning).toContain('anomalyco/opencode#26855');
		expect(warning).toContain('lower bound');
	});

	it('stays silent for complete usage', () => {
		expect(partialUsageWarning(collect(COMPLETE_RUN))).toBeUndefined();
		expect(partialUsageWarning(undefined)).toBeUndefined();
	});
});
