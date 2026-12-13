#!/usr/bin/env node

import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

function runCommand(command, args, options = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			...options
		});

		let stdout = '';
		let stderr = '';

		child.stdout?.on('data', (chunk) => {
			stdout += chunk.toString('utf-8');
		});

		child.stderr?.on('data', (chunk) => {
			stderr += chunk.toString('utf-8');
		});

		child.on('error', reject);
		// `close`, not `exit`: with `--json` the last stdout line is `turn.completed`, and `exit` can fire before it is read.
		child.on('close', (code) => {
			resolve({ code, stdout, stderr });
		});
	});
}

/**
 * The `usage` of the last `turn.completed` event in `codex exec --json` stdout, or null when none was printed. Each
 * `turn.completed` carries the thread's running total, not the turn's own tokens, so the last one is the run's total
 * (as in src/utils/usage-collector.ts).
 */
function lastTurnUsage(stdout) {
	let usage = null;
	for (const line of stdout.split('\n')) {
		try {
			const event = JSON.parse(line);
			if (event?.type === 'turn.completed' && event.usage) {
				usage = event.usage;
			}
		} catch {
			// not an event line
		}
	}
	return usage;
}

async function main() {
	const authPath = process.env.CODEX_HOME
		? path.join(process.env.CODEX_HOME, 'auth.json')
		: path.join(process.env.HOME ?? '', '.codex', 'auth.json');

	const which = await runCommand('bash', ['-lc', 'command -v codex']);
	if (which.code !== 0) {
		throw new Error('Codex CLI is not installed or not on PATH.');
	}

	// `codex exec` reads an API key from CODEX_API_KEY only, never OPENAI_API_KEY (rust-v0.177.4:
	// codex-rs/exec/src/lib.rs:878, codex-rs/login/src/auth/manager.rs:1659-1665). Accept either, as the plugin does.
	const apiKey = process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY;
	if (!apiKey && !process.env.CODEX_ACCESS_TOKEN) {
		try {
			await readFile(authPath, 'utf-8');
		} catch {
			throw new Error(
				`No CODEX_API_KEY / OPENAI_API_KEY, no CODEX_ACCESS_TOKEN and no local Codex auth found at ${authPath}. Run \`codex login\` or export CODEX_API_KEY first.`
			);
		}
	}
	const env = apiKey ? { ...process.env, CODEX_API_KEY: apiKey } : process.env;

	const workspace = await mkdtemp(path.join(tmpdir(), 'codex-smoke-'));
	try {
		await mkdir(path.join(workspace, '_meta'), { recursive: true });
		await writeFile(
			path.join(workspace, '_meta', 'request.json'),
			JSON.stringify({ name: 'Smoke Test', prompt: 'Create one test item file' }, null, 2),
			'utf-8'
		);

		const prompt = [
			'Work only in the current workspace.',
			'Create exactly one JSON file named smoke-test-item.json in the workspace root.',
			'The JSON must include: name, description, source_url, category, tags.',
			'Use https://example.com as source_url.',
			'Do not modify files under _meta/.'
		].join(' ');

		const result = await runCommand(
			'codex',
			[
				'exec',
				// `--full-auto` was removed from `codex exec` in CLI 0.147.0; `--sandbox workspace-write` replaces it.
				...(process.env.CODEX_SMOKE_BYPASS_SANDBOX
					? ['--dangerously-bypass-approvals-and-sandbox']
					: ['--sandbox', 'workspace-write']),
				'--skip-git-repo-check',
				// The same flags the plugin passes (src/utils/process-runner.ts `buildExecArgs`).
				'--ignore-user-config',
				'--json',
				'--',
				prompt
			],
			{
				cwd: workspace,
				env
			}
		);

		if (result.code !== 0) {
			throw new Error(`Codex smoke run failed with exit code ${result.code}\n${result.stderr || result.stdout}`);
		}

		const expectedFile = path.join(workspace, 'smoke-test-item.json');
		let generated;
		try {
			generated = await readFile(expectedFile, 'utf-8');
		} catch (error) {
			// Security: replaced bash -lc string interpolation of `workspace` path (command injection via TMPDIR)
			// with a pure Node.js readdir walk — no shell metacharacter exposure.
			const listFiles = async (dir, depth) => {
				if (depth > 2) return [];
				const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
				const results = [];
				for (const entry of entries) {
					const full = path.join(dir, entry.name);
					if (entry.isDirectory()) {
						results.push(...(await listFiles(full, depth + 1)));
					} else {
						results.push(full);
					}
				}
				return results;
			};
			const files = await listFiles(workspace, 1);
			const listing = { stdout: files.sort().join('\n') };
			throw new Error(
				[
					`Expected generated file was not created: ${expectedFile}`,
					'',
					'Codex stdout:',
					result.stdout || '(empty)',
					'',
					'Codex stderr:',
					result.stderr || '(empty)',
					'',
					'Workspace files:',
					listing.stdout || '(none)',
					'',
					`Workspace preserved at: ${workspace}`
				].join('\n')
			);
		}
		const parsed = JSON.parse(generated);

		for (const required of ['name', 'description', 'source_url', 'category']) {
			if (!parsed[required]) {
				throw new Error(`Generated item is missing required field: ${required}`);
			}
		}

		console.log('Codex smoke test passed.');
		console.log(`Workspace: ${workspace}`);
		console.log(parsed);
		// What the plugin reports as metrics.tokenUsage (src/utils/usage-collector.ts): input + output.
		const usage = lastTurnUsage(result.stdout);
		if (usage) {
			console.log('Token usage (turn.completed):', usage);
		} else {
			console.warn('No turn.completed event in the --json output: the plugin would report partial or no usage.');
		}
	} finally {
		if (!process.env.KEEP_CODEX_SMOKE_WORKSPACE) {
			await rm(workspace, { recursive: true, force: true });
		}
	}
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
});
