import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPLETE_RUN, MISSING_FINAL_STEP_FINISH } from './fixtures/opencode-run-json';

const { mockSpawn } = vi.hoisted(() => ({ mockSpawn: vi.fn() }));

vi.mock('child_process', () => ({ spawn: mockSpawn }));

import { buildRunArgs, executeOpenCode } from '../utils/process-runner';
import { DEFAULT_CLI_VERSION, isOpenCodeV2OrLater } from '../types';

interface FakeChild extends EventEmitter {
	stdout: PassThrough;
	stderr: PassThrough;
	killed: boolean;
	kill: ReturnType<typeof vi.fn>;
}

function fakeChild(): FakeChild {
	const child = new EventEmitter() as FakeChild;
	child.stdout = new PassThrough();
	child.stderr = new PassThrough();
	child.killed = false;
	child.kill = vi.fn();
	return child;
}

/** Writes `text` in small chunks so JSON lines arrive split across `data` events, as a pipe delivers them. */
async function writeChunked(stream: PassThrough, text: string, size = 37): Promise<void> {
	for (let offset = 0; offset < text.length; offset += size) {
		stream.write(text.slice(offset, offset + size));
		await new Promise((resolve) => setImmediate(resolve));
	}
}

describe('process-runner', () => {
	beforeEach(() => {
		mockSpawn.mockReset();
	});

	describe('buildRunArgs', () => {
		it('runs the pinned v2 CLI with --standalone, JSON output and the provider-qualified model', () => {
			expect(isOpenCodeV2OrLater(DEFAULT_CLI_VERSION)).toBe(true);
			expect(
				buildRunArgs({ prompt: 'Do it', model: 'everworks/gpt-x', cliVersion: DEFAULT_CLI_VERSION })
			).toEqual(['run', '--standalone', '--format', 'json', '--model', 'everworks/gpt-x', 'Do it']);
		});

		it('keeps the v1 argument list for a v1 pin (v1 has no --standalone)', () => {
			expect(buildRunArgs({ prompt: 'Do it', model: 'everworks/gpt-x', cliVersion: 'v1.19.5' })).toEqual([
				'run',
				'--format',
				'json',
				'--model',
				'everworks/gpt-x',
				'Do it'
			]);
		});

		it('treats an unknown or missing version as v1', () => {
			expect(buildRunArgs({ prompt: 'Do it' })).toEqual(['run', '--format', 'json', 'Do it']);
			expect(isOpenCodeV2OrLater('latest')).toBe(false);
			expect(isOpenCodeV2OrLater('2.0.0')).toBe(true);
			expect(isOpenCodeV2OrLater('v10.1.0')).toBe(true);
		});
	});

	describe('executeOpenCode', () => {
		it('passes the run arguments to the binary and sums usage from step_finish lines split across chunks', async () => {
			const child = fakeChild();
			mockSpawn.mockReturnValue(child);
			const lines: string[] = [];

			const { promise } = executeOpenCode({
				binaryPath: '/tmp/opencode',
				prompt: 'Generate items',
				cwd: '/tmp/work',
				env: { OPENCODE_CONFIG_CONTENT: '{}' },
				model: 'everworks/gpt-x',
				cliVersion: DEFAULT_CLI_VERSION,
				onStdoutLine: (line) => lines.push(line)
			});

			await writeChunked(child.stdout, `${COMPLETE_RUN.join('\n')}\n`);
			child.emit('exit', 0);
			const result = await promise;

			expect(mockSpawn.mock.calls[0][1]).toEqual(
				buildRunArgs({ prompt: 'Generate items', model: 'everworks/gpt-x', cliVersion: DEFAULT_CLI_VERSION })
			);
			expect(lines).toEqual([...COMPLETE_RUN]);
			expect(result.usage).toMatchObject({ totalTokens: 11800, costUsd: 0.02, partial: false });
		});

		it('collects usage without an onStdoutLine listener and marks a missing final step_finish partial', async () => {
			const child = fakeChild();
			mockSpawn.mockReturnValue(child);

			const { promise } = executeOpenCode({
				binaryPath: '/tmp/opencode',
				prompt: 'Generate items',
				cwd: '/tmp/work',
				env: {},
				cliVersion: DEFAULT_CLI_VERSION
			});

			// No trailing newline: the last line is flushed on exit.
			await writeChunked(child.stdout, MISSING_FINAL_STEP_FINISH.join('\n'));
			child.emit('exit', 1);
			const result = await promise;

			expect(result.exitCode).toBe(1);
			expect(result.usage).toMatchObject({ costUsd: 0.0123, steps: 2, stepsFinished: 1, partial: true });
		});

		it('reports no usage when the CLI printed no step event', async () => {
			const child = fakeChild();
			mockSpawn.mockReturnValue(child);

			const { promise } = executeOpenCode({
				binaryPath: '/tmp/opencode',
				prompt: 'x',
				cwd: '/tmp/work',
				env: {}
			});
			child.stdout.write('{"type":"error","error":{"type":"unknown","message":"boom"}}\n');
			child.emit('exit', 1);

			expect((await promise).usage).toBeUndefined();
		});
	});
});
