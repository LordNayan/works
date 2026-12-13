/**
 * Hand-written `opencode run --format json` stdout, shaped after the pinned tag anomalyco/opencode v2.5.1 (no
 * binary was run to record these):
 *
 * - every line: `{ type, timestamp, sessionID, ...data }` (`packages/cli/src/run/noninteractive.ts:367-371`);
 * - `step_start` / `step_finish`: `part = { id, sessionID, messageID, type: 'step-start' | 'step-finish', ...rest }`
 *   (`:461-464`); a live `step_start` carries `rest = { snapshot }` (`:499-502`), a live `step_finish`
 *   `rest = { reason, snapshot, cost, tokens }` (`:505-508`);
 * - `text`: `part = { id, sessionID, messageID, type: 'text', text, time: { start, end } }` (`:397-406`);
 * - `tool_use`: `part = { partID, sessionID, messageID, type: 'tool', id, tool, state }`, `state.status` `completed`
 *   (`input, output, title, metadata, time`) or `error` (`input, error, metadata, time`) (`:414-445`);
 * - `retry`: `{ messageID, attempt, nextRetryAt, error }` (`:484-491`);
 * - `error`: `{ error: { type, message } }` (`:468-470`, and `packages/cli/src/run/run.ts:224-233`);
 * - `tokens` = `{ input, output, reasoning, cache: { read, write } }` (`packages/schema/src/token-usage.ts:5-14`),
 *   `cost` a finite USD number (`packages/schema/src/money.ts:6-10`), `reason` a `FinishReason`
 *   (`packages/schema/src/llm.ts:5`).
 */

const SESSION_ID = 'ses_4f2a1c0de1';
const MESSAGE_1 = 'msg_e15aaef93001';
const MESSAGE_2 = 'msg_e15ab07df002';

function line(value: Record<string, unknown>): string {
	return JSON.stringify(value);
}

export const STEP_1_START = line({
	type: 'step_start',
	timestamp: 1765300000000,
	sessionID: SESSION_ID,
	part: { id: 'prt_0001', sessionID: SESSION_ID, messageID: MESSAGE_1, type: 'step-start', snapshot: 'snap_a' }
});

export const STEP_1_TEXT = line({
	type: 'text',
	timestamp: 1765300000900,
	sessionID: SESSION_ID,
	part: {
		id: 'prt_0002',
		sessionID: SESSION_ID,
		messageID: MESSAGE_1,
		type: 'text',
		text: 'Searching for sources',
		time: { start: 1765300000100, end: 1765300000900 }
	}
});

export const STEP_1_TOOL = line({
	type: 'tool_use',
	timestamp: 1765300002000,
	sessionID: SESSION_ID,
	part: {
		partID: 'prt_0003',
		sessionID: SESSION_ID,
		messageID: MESSAGE_1,
		type: 'tool',
		id: 'call_websearch_1',
		tool: 'websearch',
		state: {
			status: 'completed',
			input: { query: 'open source time trackers' },
			output: '8 results',
			title: 'websearch',
			metadata: {},
			time: { start: 1765300001000, end: 1765300002000 }
		}
	}
});

export const STEP_1_FINISH = line({
	type: 'step_finish',
	timestamp: 1765300002100,
	sessionID: SESSION_ID,
	part: {
		id: 'prt_0004',
		sessionID: SESSION_ID,
		messageID: MESSAGE_1,
		type: 'step-finish',
		reason: 'tool-calls',
		snapshot: 'snap_b',
		cost: 0.0123,
		tokens: { input: 1200, output: 300, reasoning: 50, cache: { read: 4000, write: 100 } }
	}
});

export const STEP_2_START = line({
	type: 'step_start',
	timestamp: 1765300002200,
	sessionID: SESSION_ID,
	part: { id: 'prt_0005', sessionID: SESSION_ID, messageID: MESSAGE_2, type: 'step-start', snapshot: 'snap_b' }
});

export const STEP_2_TOOL_ERROR = line({
	type: 'tool_use',
	timestamp: 1765300003000,
	sessionID: SESSION_ID,
	part: {
		partID: 'prt_0006',
		sessionID: SESSION_ID,
		messageID: MESSAGE_2,
		type: 'tool',
		id: 'call_shell_1',
		tool: 'shell',
		state: {
			status: 'error',
			input: { command: 'ls' },
			error: 'Permission denied: shell',
			metadata: {},
			time: { start: 1765300002900, end: 1765300003000 }
		}
	}
});

export const STEP_2_FINISH = line({
	type: 'step_finish',
	timestamp: 1765300004000,
	sessionID: SESSION_ID,
	part: {
		id: 'prt_0007',
		sessionID: SESSION_ID,
		messageID: MESSAGE_2,
		type: 'step-finish',
		reason: 'stop',
		snapshot: 'snap_c',
		cost: 0.0077,
		tokens: { input: 800, output: 150, reasoning: 0, cache: { read: 5200, write: 0 } }
	}
});

export const RETRY = line({
	type: 'retry',
	timestamp: 1765300002500,
	sessionID: SESSION_ID,
	messageID: MESSAGE_2,
	attempt: 2,
	nextRetryAt: 1765300004500,
	error: { type: 'api', message: 'Rate limited' }
});

export const RUN_ERROR = line({
	type: 'error',
	timestamp: 1765300005000,
	sessionID: SESSION_ID,
	error: { type: 'unknown', message: 'Session failed' }
});

/** A complete two-step run: 0.0123 + 0.0077 = $0.02; 5650 + 6150 = 11800 tokens. */
export const COMPLETE_RUN: readonly string[] = [
	STEP_1_START,
	STEP_1_TEXT,
	STEP_1_TOOL,
	STEP_1_FINISH,
	STEP_2_START,
	STEP_2_TOOL_ERROR,
	STEP_2_FINISH
];

/**
 * The same run cut off before its final `step_finish`, as reported in anomalyco/opencode#26855 (the stdout held a
 * `step_start` and a `text` event, while the stored session had the `step-finish` part with tokens and cost).
 */
export const MISSING_FINAL_STEP_FINISH: readonly string[] = [
	STEP_1_START,
	STEP_1_TEXT,
	STEP_1_TOOL,
	STEP_1_FINISH,
	STEP_2_START,
	STEP_2_TOOL_ERROR
];
