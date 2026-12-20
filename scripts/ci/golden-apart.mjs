#!/usr/bin/env node
/**
 * Golden files and the code they prove never change in the same pull request (APW-15 T2, plan §10.1).
 *
 * A golden record says what the code answered before a change. A pull request that rewrites the record
 * together with the code proves nothing: the record would simply follow the code. So a pull request may
 * change a set's golden files or the code that set proves, not both. A deliberate change of behaviour
 * is two pull requests: the code (its golden test fails and says what changed), then the record — or,
 * when that is not possible, one pull request with the label `golden-update`, which a reviewer gives.
 *
 *   node scripts/ci/golden-apart.mjs <base> [<head>]
 *
 * lists the files changed between `<base>` and `<head>` (default `HEAD`) with git and exits 1 when a
 * set's golden files and its code changed together. `GOLDEN_APART_LABELS` (comma-separated pull
 * request labels) skips the check when it holds `golden-update`.
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** Each set: the golden files, and the code they prove (tests under it are not code). */
export const GOLDEN_SETS = [
	{
		name: 'APW-15: the deploy input and the objects of today',
		golden: [
			'packages/agent/src/app-runtime/__tests__/golden/',
			'packages/plugins/k8s/src/app/__tests__/fixtures/today/'
		],
		code: ['packages/agent/src/app-runtime/', 'packages/plugins/k8s/src/']
	}
];

export const OVERRIDE_LABEL = 'golden-update';

/** A test file or a file under a test folder: never "code" a golden set proves. */
export function isTestPath(file) {
	return /(^|\/)__tests__\//.test(file) || /\.(spec|test)\.[cm]?[jt]sx?$/.test(file);
}

/** The sets whose golden files and code both appear in `files`, with the files of each side. */
export function mixedSets(files, sets = GOLDEN_SETS) {
	const paths = files.map((file) => file.replace(/\\/g, '/'));
	const mixed = [];

	for (const set of sets) {
		const golden = paths.filter((file) => set.golden.some((prefix) => file.startsWith(prefix)));
		const code = paths.filter((file) => !isTestPath(file) && set.code.some((prefix) => file.startsWith(prefix)));
		if (golden.length > 0 && code.length > 0) {
			mixed.push({ name: set.name, golden, code });
		}
	}

	return mixed;
}

/** Whether the comma-separated labels hold the override label. */
export function overridden(labels) {
	return String(labels ?? '')
		.split(',')
		.map((label) => label.trim())
		.includes(OVERRIDE_LABEL);
}

function changedFiles(base, head) {
	const out = execFileSync('git', ['diff', '--name-only', base, head], { encoding: 'utf8' });

	return out.split('\n').filter(Boolean);
}

function main(argv) {
	const [base, head = 'HEAD'] = argv;
	if (!base) {
		console.error('usage: node scripts/ci/golden-apart.mjs <base> [<head>]');
		return 2;
	}
	if (overridden(process.env.GOLDEN_APART_LABELS)) {
		console.log(`Label "${OVERRIDE_LABEL}": golden files and code may change together in this pull request.`);
		return 0;
	}

	const mixed = mixedSets(changedFiles(base, head));
	if (mixed.length === 0) {
		console.log('No golden record changes together with the code it proves.');
		return 0;
	}

	for (const set of mixed) {
		console.error(`${set.name}: golden files and the code they prove changed in the same pull request.`);
		console.error('  golden:');
		for (const file of set.golden) console.error(`    ${file}`);
		console.error('  code:');
		for (const file of set.code) console.error(`    ${file}`);
	}
	console.error(
		`Change the code and the record in two pull requests, or ask a reviewer for the label "${OVERRIDE_LABEL}".`
	);

	return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	process.exitCode = main(process.argv.slice(2));
}
