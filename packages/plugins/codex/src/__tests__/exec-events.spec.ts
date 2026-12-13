import { describe, expect, it } from 'vitest';

import { describeExecLine, parseExecEvent, readExecOutcome } from '../utils/exec-events.js';
import {
	AGENT_MESSAGE,
	COMMAND_COMPLETED,
	COMMAND_FAILED,
	COMMAND_STARTED,
	COMPLETED_RUN,
	ERROR_ITEM,
	FAILED_RUN,
	FILE_CHANGE,
	MCP_TOOL_FAILED,
	REASONING,
	STREAM_ERROR,
	SUB_AGENT_SPAWN_COMPLETED,
	THREAD_STARTED,
	TODO_COMPLETED,
	TODO_STARTED,
	TODO_UPDATED,
	TURN_COMPLETED,
	TURN_FAILED,
	TURN_STARTED,
	WEB_SEARCH
} from './fixtures/codex-exec-json.js';

describe('parseExecEvent', () => {
	it('parses a JSONL event and ignores anything that is not one', () => {
		expect(parseExecEvent(TURN_STARTED)).toEqual({ type: 'turn.started' });
		expect(parseExecEvent('Reading additional input from stdin...')).toBeUndefined();
		expect(parseExecEvent('{"type": 7}')).toBeUndefined();
		expect(parseExecEvent('["turn.started"]')).toBeUndefined();
		expect(parseExecEvent('{"type":"turn.started"')).toBeUndefined();
	});
});

describe('describeExecLine', () => {
	it.each([
		[THREAD_STARTED, 'info', 'Codex thread started (0199a213-81c0-7800-8aa1-bbab2a035a53)'],
		[TURN_STARTED, 'info', 'Turn started'],
		[REASONING, 'info', 'Reasoning: **Planning the research**'],
		[COMMAND_STARTED, 'info', "Running: bash -lc 'ls _meta'"],
		[COMMAND_COMPLETED, 'info', "Command finished: bash -lc 'ls _meta'"],
		[COMMAND_FAILED, 'warn', "Command failed (exit 6): bash -lc 'curl https://example.com'"],
		[WEB_SEARCH, 'info', 'Web search: best open source testing tools'],
		[
			FILE_CHANGE,
			'info',
			'Files changed: add /tmp/codex-generator/user1/dir1/vitest.json, add /tmp/codex-generator/user1/dir1/playwright.json'
		],
		[TODO_COMPLETED, 'info', 'Plan: 2 of 2 step(s) done'],
		[AGENT_MESSAGE, 'info', 'Wrote 2 item files to the workspace root.'],
		[
			TURN_COMPLETED,
			'info',
			'Turn completed: 24763 input tokens (24448 cached), 1122 output tokens (640 reasoning)'
		],
		[SUB_AGENT_SPAWN_COMPLETED, 'info', 'Sub-agent spawn_agent completed'],
		[MCP_TOOL_FAILED, 'warn', 'Tool docs.search failed: tool call timed out'],
		[ERROR_ITEM, 'warn', 'Error: Falling back from WebSockets to HTTPS transport.'],
		[STREAM_ERROR, 'warn', expect.stringContaining('Error: stream disconnected before completion')],
		[TURN_FAILED, 'warn', 'Turn failed: unexpected status 401 Unauthorized: Incorrect API key provided']
	])('logs %s readably', (line, level, message) => {
		expect(describeExecLine(line)).toEqual({ level, message });
	});

	it('never logs the command output, only the command', () => {
		expect(describeExecLine(COMMAND_COMPLETED)?.message).not.toContain('existing-items.json');
	});

	it('skips progress updates whose completion is logged instead', () => {
		expect(describeExecLine(TODO_STARTED)).toBeUndefined();
		expect(describeExecLine(TODO_UPDATED)).toBeUndefined();
	});

	it('passes a plain stdout line through and drops a blank one', () => {
		expect(describeExecLine('  plain text  ')).toEqual({ level: 'info', message: 'plain text' });
		expect(describeExecLine('   ')).toBeUndefined();
	});

	// Intentional (AI review of c87f4b2): an unknown event's fields are not logged, only its type.
	it('logs only the type of an event this version does not know, never its fields', () => {
		const line = '{"type":"thread.renamed","name":"secret-looking value"}';
		expect(describeExecLine(line)).toEqual({ level: 'info', message: 'Codex event: thread.renamed' });
	});

	it('does not resolve an event type through the object prototype', () => {
		const line = '{"type":"constructor"}';
		expect(describeExecLine(line)).toEqual({ level: 'info', message: 'Codex event: constructor' });
	});
});

describe('readExecOutcome', () => {
	it('reads the last agent message of a completed run', () => {
		expect(readExecOutcome(COMPLETED_RUN.join('\n'))).toEqual({
			errorMessage: undefined,
			agentMessage: 'Wrote 2 item files to the workspace root.',
			sawEvents: true
		});
	});

	it("prefers the failed turn's own error over an earlier stream error", () => {
		expect(readExecOutcome(FAILED_RUN.join('\n')).errorMessage).toBe(
			'unexpected status 401 Unauthorized: Incorrect API key provided'
		);
	});

	it('falls back to the last stream error when no turn failed', () => {
		expect(readExecOutcome([THREAD_STARTED, TURN_STARTED, STREAM_ERROR].join('\n')).errorMessage).toContain(
			'stream disconnected before completion'
		);
	});

	it('reports no events for plain output', () => {
		expect(readExecOutcome('Research complete\nNo files created')).toEqual({
			errorMessage: undefined,
			agentMessage: undefined,
			sawEvents: false
		});
	});
});
