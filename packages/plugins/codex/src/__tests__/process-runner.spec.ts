import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { executeCodex } from '../utils/process-runner.js';
import {
	COMPLETED_RUN,
	COMPLETED_RUN_TOTAL_TOKENS,
	FAILED_RUN,
	THREAD_STARTED,
	TURN_COMPLETED,
	TURN_STARTED
} from './fixtures/codex-exec-json.js';

const spawnMock = vi.fn();

vi.mock('child_process', () => ({
	spawn: (...args: unknown[]) => spawnMock(...args)
}));

class MockStream extends EventEmitter {
	emitData(value: string): void {
		this.emit('data', Buffer.from(value, 'utf-8'));
	}
}

class MockChildProcess extends EventEmitter {
	readonly stdout = new MockStream();
	readonly stderr = new MockStream();
	killed = false;
	/** Node fires `close` once the stdio pipes drain after `exit`; the runner resolves on it. */
	autoClose = true;
	kill = vi.fn((signal?: string) => {
		this.killed = true;
		this.emit('killed', signal);
		return true;
	});

	override emit(event: string | symbol, ...args: unknown[]): boolean {
		const handled = super.emit(event, ...args);
		if (event === 'exit' && this.autoClose) {
			super.emit('close', ...args);
		}
		return handled;
	}
}

describe('process-runner', () => {
	let child: MockChildProcess;

	beforeEach(() => {
		child = new MockChildProcess();
		spawnMock.mockReset();
		spawnMock.mockReturnValue(child);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	// Intentional spec change (models refresh 2026-11-05): this case used to pin `--full-auto`,
	// which `codex exec` removed in CLI 0.147.0 (openai/codex#36054). The documented successor
	// is `--sandbox workspace-write`.
	// Intentional spec change (Ever Works #56 / T-02, 2026-12-13): the pinned args gained
	// `--ignore-user-config` (the host's `~/.codex/config.toml` must not loosen the approval or sandbox
	// policy, which exec stopped forcing to `never` in 0.174.0, openai/codex#63515) and `--json` (token
	// usage), and the key travels as `CODEX_API_KEY`, the only API-key variable `codex exec` reads.
	it('spawns codex with the workspace-write sandbox and model args', async () => {
		const run = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: { CODEX_API_KEY: 'sk-test' },
			model: 'codex-mini-latest'
		});

		expect(spawnMock).toHaveBeenCalledWith(
			'codex',
			[
				'exec',
				'--sandbox',
				'workspace-write',
				'--skip-git-repo-check',
				'--ignore-user-config',
				'--json',
				'--model',
				'codex-mini-latest',
				'--',
				'Generate items'
			],
			expect.objectContaining({
				cwd: '/tmp/workspace',
				env: expect.objectContaining({ CODEX_API_KEY: 'sk-test' }),
				stdio: ['ignore', 'pipe', 'pipe']
			})
		);

		child.emit('exit', 0);
		const result = await run.promise;
		expect(result.exitCode).toBe(0);
		expect(result.killed).toBe(false);
	});

	// Intentional spec change (Ever Works #56 / T-02): `--ignore-user-config` and `--json` added to the pinned args.
	it('passes output schema and last-message paths when provided', async () => {
		const run = executeCodex({
			prompt: 'Return JSON items',
			cwd: '/tmp/workspace',
			env: {},
			outputSchemaPath: '/tmp/workspace/_meta/schema.json',
			outputLastMessagePath: '/tmp/workspace/_meta/output.json'
		});

		expect(spawnMock).toHaveBeenCalledWith(
			'codex',
			[
				'exec',
				'--sandbox',
				'workspace-write',
				'--skip-git-repo-check',
				'--ignore-user-config',
				'--json',
				'--output-schema',
				'/tmp/workspace/_meta/schema.json',
				'--output-last-message',
				'/tmp/workspace/_meta/output.json',
				'--',
				'Return JSON items'
			],
			expect.any(Object)
		);

		child.emit('exit', 0);
		await run.promise;
	});

	it('streams stdout and stderr lines to callbacks', async () => {
		const stdoutLines: string[] = [];
		const stderrLines: string[] = [];

		const run = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			onStdoutLine: (line) => stdoutLines.push(line),
			onStderrLine: (line) => stderrLines.push(line)
		});

		child.stdout.emitData('line one\nline');
		child.stdout.emitData(' two\n');
		child.stderr.emitData('warn one\nwarn two\n');
		child.emit('exit', 0);

		await run.promise;

		expect(stdoutLines).toEqual(['line one', 'line two']);
		expect(stderrLines).toEqual(['warn one', 'warn two']);
	});

	// Intentional spec change (Ever Works #56 / T-02): `--ignore-user-config` and `--json` added to the pinned args.
	it('supports a custom codex command path', async () => {
		const run = executeCodex({
			command: '/usr/local/bin/codex',
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {}
		});

		expect(spawnMock).toHaveBeenCalledWith(
			'/usr/local/bin/codex',
			[
				'exec',
				'--sandbox',
				'workspace-write',
				'--skip-git-repo-check',
				'--ignore-user-config',
				'--json',
				'--',
				'Generate items'
			],
			expect.any(Object)
		);

		child.emit('exit', 0);
		await run.promise;
	});

	// Intentional spec change (Ever Works #56 / T-02): `--ignore-user-config` and `--json` added to the pinned args.
	it('adds the dangerous bypass flag only when explicitly enabled', async () => {
		const run = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			bypassApprovalsAndSandbox: true
		});

		expect(spawnMock).toHaveBeenCalledWith(
			'codex',
			[
				'exec',
				'--dangerously-bypass-approvals-and-sandbox',
				'--skip-git-repo-check',
				'--ignore-user-config',
				'--json',
				'--',
				'Generate items'
			],
			expect.any(Object)
		);

		child.emit('exit', 0);
		await run.promise;
	});

	it('never passes the removed --full-auto flag and keeps the sandbox off the bypass path', async () => {
		const sandboxed = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {} });
		child.emit('exit', 0);
		await sandboxed.promise;

		const bypassChild = new MockChildProcess();
		spawnMock.mockReturnValueOnce(bypassChild);
		const bypassed = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			bypassApprovalsAndSandbox: true
		});
		bypassChild.emit('exit', 0);
		await bypassed.promise;

		const sandboxedArgs = spawnMock.mock.calls[0][1] as string[];
		const bypassedArgs = spawnMock.mock.calls[1][1] as string[];
		expect(sandboxedArgs).not.toContain('--full-auto');
		expect(bypassedArgs).not.toContain('--full-auto');
		expect(sandboxedArgs.slice(1, 3)).toEqual(['--sandbox', 'workspace-write']);
		// `codex exec` has no `-a` / `--ask-for-approval` flag. Since 0.174.0 (openai/codex#63515) it no longer forces
		// approvals to never on the sandboxed path; it rejects every approval request instead.
		expect(sandboxedArgs).not.toContain('-a');
		expect(sandboxedArgs).not.toContain('--ask-for-approval');
		// The bypass flag already disables the sandbox, so `--sandbox` must not be combined with it.
		expect(bypassedArgs).toContain('--dangerously-bypass-approvals-and-sandbox');
		expect(bypassedArgs).not.toContain('--sandbox');
	});

	it.each(['codex-mini-latest', 'gpt-5.4', 'gpt-5.2-codex'])(
		'passes a previously shipped model id (%s) to the CLI unchanged',
		async (model) => {
			const run = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {}, model });
			child.emit('exit', 0);
			await run.promise;

			const args = spawnMock.mock.calls[0][1] as string[];
			expect(args[args.indexOf('--model') + 1]).toBe(model);
		}
	);

	it('passes the prompt after an end-of-options separator so a flag-like prompt is not parsed as an option', async () => {
		const run = executeCodex({
			prompt: '--help me build items',
			cwd: '/tmp/workspace',
			env: {}
		});

		const args = spawnMock.mock.calls[0][1] as string[];
		const promptIndex = args.indexOf('--help me build items');
		expect(promptIndex).toBeGreaterThan(0);
		// The prompt must be immediately preceded by the `--` end-of-options marker.
		expect(args[promptIndex - 1]).toBe('--');

		child.emit('exit', 0);
		await run.promise;
	});

	it('kills the child process when aborted', async () => {
		const controller = new AbortController();

		const run = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			signal: controller.signal
		});

		controller.abort();
		expect(child.kill).toHaveBeenCalledWith('SIGTERM');

		child.emit('exit', null);
		const result = await run.promise;
		expect(result.killed).toBe(true);
	});

	// Ever Works #56 / T-02: every flag below exists at rust-v0.177.4 (`codex-rs/exec/src/cli.rs`,
	// `codex-rs/utils/cli/src/shared_options.rs`); none of them loosens the approval or sandbox policy.
	it('passes --ignore-user-config and --json on both paths and never an approval or config override', async () => {
		const sandboxed = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {} });
		child.emit('exit', 0);
		await sandboxed.promise;

		const bypassChild = new MockChildProcess();
		spawnMock.mockReturnValueOnce(bypassChild);
		const bypassed = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			bypassApprovalsAndSandbox: true
		});
		bypassChild.emit('exit', 0);
		await bypassed.promise;

		for (const args of [spawnMock.mock.calls[0][1], spawnMock.mock.calls[1][1]] as string[][]) {
			const options = args.slice(0, args.indexOf('--'));
			expect(options).toContain('--ignore-user-config');
			expect(options).toContain('--json');
			expect(options).not.toContain('--full-auto');
			expect(options).not.toContain('--approve-for-me');
			expect(options).not.toContain('-c');
			expect(options).not.toContain('--config');
		}
	});

	it('reports the token usage of a run from its turn.completed event, even without a line callback', async () => {
		const run = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {} });

		const stdout = COMPLETED_RUN.join('\n') + '\n';
		// Arbitrary chunk boundaries, as a pipe delivers them.
		child.stdout.emitData(stdout.slice(0, 101));
		child.stdout.emitData(stdout.slice(101, 777));
		child.stdout.emitData(stdout.slice(777));
		child.emit('exit', 0);

		const result = await run.promise;
		expect(result.usage).toMatchObject({
			inputTokens: 24763,
			cachedInputTokens: 24448,
			outputTokens: 1122,
			reasoningOutputTokens: 640,
			totalTokens: COMPLETED_RUN_TOTAL_TOKENS,
			partial: false
		});
	});

	it('records no usage when the run printed no event', async () => {
		const run = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {} });
		child.stderr.emitData('Error: config failed to load\n');
		child.emit('exit', 1);

		const result = await run.promise;
		expect(result.usage).toBeUndefined();
	});

	it('reports a failed turn as partial usage', async () => {
		const run = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {} });
		child.stdout.emitData(FAILED_RUN.join('\n') + '\n');
		child.emit('exit', 1);

		const result = await run.promise;
		expect(result.usage).toMatchObject({ totalTokens: 0, turns: 1, turnsCompleted: 0, partial: true });
	});

	it('reads stdout that arrives after exit and before close, where the turn.completed line usually is', async () => {
		child.autoClose = false;
		const lines: string[] = [];
		const run = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			onStdoutLine: (line) => lines.push(line)
		});
		child.stdout.emitData([THREAD_STARTED, TURN_STARTED].join('\n') + '\n');
		child.emit('exit', 0);
		child.stdout.emitData(TURN_COMPLETED + '\n');
		child.emit('close', 0);

		const result = await run.promise;
		expect(lines).toEqual([THREAD_STARTED, TURN_STARTED, TURN_COMPLETED]);
		expect(result.exitCode).toBe(0);
		expect(result.usage).toMatchObject({ totalTokens: COMPLETED_RUN_TOTAL_TOKENS, partial: false });
	});

	it('stops waiting for the pipes to close a bounded time after exit', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			child.autoClose = false;
			const run = executeCodex({ prompt: 'Generate items', cwd: '/tmp/workspace', env: {} });
			child.stdout.emitData([THREAD_STARTED, TURN_STARTED].join('\n') + '\n');
			child.emit('exit', 0);

			let settled = false;
			void run.promise.then(() => {
				settled = true;
			});
			await vi.advanceTimersByTimeAsync(1999);
			expect(settled).toBe(false);
			await vi.advanceTimersByTimeAsync(1);

			const result = await run.promise;
			expect(settled).toBe(true);
			expect(result.exitCode).toBe(0);
			expect(result.usage).toMatchObject({ turns: 1, turnsCompleted: 0, partial: true });
		} finally {
			vi.useRealTimers();
		}
	});

	it('reads a last stdout line that ends without a newline', async () => {
		const lines: string[] = [];
		const run = executeCodex({
			prompt: 'Generate items',
			cwd: '/tmp/workspace',
			env: {},
			onStdoutLine: (line) => lines.push(line)
		});
		child.stdout.emitData(`${TURN_STARTED}\n${TURN_COMPLETED}`);
		child.emit('exit', 0);

		const result = await run.promise;
		expect(lines).toEqual([TURN_STARTED, TURN_COMPLETED]);
		expect(result.usage?.partial).toBe(false);
	});
});
