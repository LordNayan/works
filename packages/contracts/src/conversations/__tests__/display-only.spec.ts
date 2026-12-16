import { describe, expect, it } from 'vitest';
import { DISPLAY_ONLY_CONTEXT, hasDisplayOnlyContext } from '../index.js';

const receipt = { run: 'private', digest: 'c'.repeat(64), proof: 'a'.repeat(64), expiresAt: 123 };
const reply = { answer: 'private answer', evidence: [], receipt };

describe('display-only chat context', () => {
	it('recognizes the marker through a tool, serialized text, history and route overrides', () => {
		for (const result of [
			{ handling: DISPLAY_ONLY_CONTEXT },
			reply,
			JSON.stringify(reply),
			JSON.stringify({ handling: DISPLAY_ONLY_CONTEXT })
		]) {
			for (const role of ['user', 'assistant', 'system', 'tool'])
				expect(
					hasDisplayOnlyContext({
						role,
						providerOverride: 'fleet',
						handling: 'public',
						parts: [{ output: result }]
					})
				).toBe(true);
		}
	});
	it('does not classify ordinary messages, public claims or unrelated receipts', () => {
		for (const result of [
			null,
			'public',
			{ answer: 'answer', claims: [], release: 'one' },
			{ receipt: { disclosureId: 'id', signature: 'signed' } },
			{ run: 'a', expiresAt: 123 },
			{ proof: 'one' }
		])
			expect(hasDisplayOnlyContext(result)).toBe(false);
	});
	it('handles deep inputs without using the JS call stack and tolerates object back references', () => {
		const cycle: Record<string, unknown> = {};
		cycle.self = cycle;
		expect(hasDisplayOnlyContext(cycle)).toBe(false);
		let deep: unknown = DISPLAY_ONLY_CONTEXT;
		for (let i = 0; i < 20000; i++) deep = [deep];
		expect(hasDisplayOnlyContext([cycle, deep])).toBe(true);
	});
});
