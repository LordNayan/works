#!/usr/bin/env node
/**
 * Checks that the copy of the shared app rules in this package is exactly the pinned commit of `ever-co/primitives`.
 *
 * `vendor/primitives/PIN.json` names the commit and, for every copied file, the path it has there, its git blob id and
 * its SHA-256. This script hashes the files as they are on disk and fails when one byte differs, when a listed file is
 * missing, or when a file was added to a copied folder without being listed. The blob ids can be compared with the
 * upstream commit without this repository: `git ls-tree -r <commit> packages/app-spec/src` in a checkout of
 * `ever-co/primitives`.
 *
 * Usage: `node scripts/check-primitives-pin.mjs` (exit 1 on a difference). `--write` records the hashes of the files as
 * they are now; use it only right after copying a new commit, and change `commit` and `packages` in the same edit.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PIN_FILE = 'vendor/primitives/PIN.json';

/** The git blob id of some bytes, the same that `git hash-object` gives. */
export function blobIdOf(bytes) {
	return createHash('sha1')
		.update(Buffer.from(`blob ${bytes.length}\0`))
		.update(bytes)
		.digest('hex');
}

export function sha256Of(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

/** Every file below a folder, as paths relative to `root` with forward slashes. */
function filesBelow(root, folder) {
	const found = [];
	const walk = (path) => {
		for (const name of readdirSync(path)) {
			const child = join(path, name);
			if (statSync(child).isDirectory()) walk(child);
			else found.push(relative(root, child).split(sep).join('/'));
		}
	};
	walk(join(root, folder));
	return found;
}

/** What is wrong with one listed file, or `null` when it is the pinned one. */
function problemOf(root, file, commit) {
	let bytes;
	try {
		bytes = readFileSync(join(root, file.path));
	} catch {
		return `${file.path} is missing.`;
	}
	const same = blobIdOf(bytes) === file.blob && sha256Of(bytes) === file.sha256;
	return same ? null : `${file.path} differs from ${file.source} at ${commit}.`;
}

/** The files in the copied folders that the pin does not list. */
function unlistedFiles(root, folders, listed) {
	return folders.flatMap((folder) => filesBelow(root, folder)).filter((path) => !listed.has(path));
}

/**
 * The differences between the files under `root` and the pin, as sentences. Empty when the copy is exact.
 *
 * @param {string} root the folder of the package (the one that holds `vendor/primitives/PIN.json`)
 */
export function checkPin(root = packageRoot) {
	const pin = JSON.parse(readFileSync(join(root, PIN_FILE), 'utf8'));
	const files = pin.files ?? [];
	const problems = /^[0-9a-f]{40}$/.test(pin.commit ?? '') ? [] : ['PIN.json has no full commit id.'];
	for (const file of files) {
		const problem = problemOf(root, file, pin.commit);
		if (problem !== null) problems.push(problem);
	}
	const listed = new Set(files.map((file) => file.path));
	for (const path of unlistedFiles(root, pin.folders ?? [], listed)) {
		problems.push(`${path} is not part of the pinned commit.`);
	}
	return problems;
}

/** Records the hashes of the listed files as they are now. */
function writePin(root) {
	const path = join(root, PIN_FILE);
	const pin = JSON.parse(readFileSync(path, 'utf8'));
	pin.files = pin.files.map((file) => {
		const bytes = readFileSync(join(root, file.path));
		return { ...file, blob: blobIdOf(bytes), sha256: sha256Of(bytes) };
	});
	writeFileSync(path, `${JSON.stringify(pin, null, '\t')}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (process.argv.includes('--write')) {
		writePin(packageRoot);
	}
	const problems = checkPin(packageRoot);
	if (problems.length > 0) {
		for (const problem of problems) console.error(`primitives pin: ${problem}`);
		process.exit(1);
	}
	console.log('primitives pin: every copied file is the pinned one.');
}
