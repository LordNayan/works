#!/usr/bin/env node
// Attach the Ever Works Desktop installers of one build cell to a GitHub release.
//
// Used by .github/workflows/desktop-build.yml after packaging. Each OS cell (linux, windows, macos) runs as its own job, in
// parallel, so this script must be safe to run several times for one tag: it finds the release or creates it, treats
// "already exists" from a parallel cell as found, and replaces an asset of the same name instead of failing on it.
//
//   node scripts/ci/publish-desktop-release.mjs --repo ever-co/works-desktop --tag v0.449.24 [--prerelease] \
//     --source-repo ever-co/works --source-sha <sha> --dir apps/desktop/release
//
// Every installer also gets a `<file>.sha256` beside it, in `sha256sum -c` format, so people can check a download.
//
// The token comes from GH_TOKEN (never an argument: arguments show in process listings). It needs contents: write on --repo.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';

/** Files a cell publishes: installers, their blockmaps and electron-builder's update manifests (latest*.yml). */
export const PUBLISHED_FILE = /(\.(exe|dmg|zip|AppImage|deb|rpm|blockmap)|^latest(-[a-z0-9]+)?\.yml)$/;

export function selectFiles(names) {
	return names.filter((name) => PUBLISHED_FILE.test(name)).sort();
}

/** Files that get a `<file>.sha256` beside them: the installers, not their blockmaps or the update manifests. */
export const CHECKSUMMED_FILE = /\.(exe|dmg|zip|AppImage|deb|rpm)$/;

/** The checksum asset of one installer, in the format `sha256sum -c` reads. */
export function checksumFor(name, hex) {
	return { name: `${name}.sha256`, content: `${hex}  ${name}\n` };
}

/** True when tag `a` (vX.Y.Z) is a higher version than tag `b`; false when either is not a version. */
export function isNewerTag(a, b) {
	const parse = (tag) => /^v(\d+)\.(\d+)\.(\d+)/.exec(tag)?.slice(1).map(Number);
	const [x, y] = [parse(a), parse(b)];
	if (!x || !y) return false;
	for (let i = 0; i < 3; i += 1) {
		if (x[i] !== y[i]) return x[i] > y[i];
	}
	return false;
}

export function parseArgs(argv) {
	const args = { prerelease: false };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--prerelease') {
			args.prerelease = true;
			continue;
		}
		const match = /^--(repo|tag|dir|source-repo|source-sha)$/.exec(arg);
		if (!match || i + 1 >= argv.length) {
			throw new Error(`unknown or incomplete argument: ${arg}`);
		}
		args[match[1].replace('-', '_')] = argv[i + 1];
		i += 1;
	}
	for (const required of ['repo', 'tag', 'dir']) {
		if (!args[required]) throw new Error(`missing --${required.replace('_', '-')}`);
	}
	if (!/^[\w.-]+\/[\w.-]+$/.test(args.repo)) throw new Error(`--repo must be owner/name, got ${args.repo}`);
	if (!/^v\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(args.tag))
		throw new Error(`--tag must look like v1.2.3, got ${args.tag}`);
	return args;
}

export function releaseBody({ tag, sourceRepo, sourceSha }) {
	const lines = [`Ever Works Desktop ${tag}.`, ''];
	if (sourceRepo) {
		lines.push(`Platform release notes: https://github.com/${sourceRepo}/releases/tag/${tag}`);
		if (sourceSha) lines.push(`Built from https://github.com/${sourceRepo}/commit/${sourceSha}`);
		lines.push('');
	}
	lines.push('Downloads: https://ever.works/downloads');
	return lines.join('\n');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class HttpError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

/** Network failures, 5xx and 429 are worth another try; any other HTTP answer is final. */
export function isRetryable(error) {
	return !(error instanceof HttpError) || error.status >= 500 || error.status === 429;
}

async function attemptRequest(method, url, token, { body, headers = {}, accept = [200] }) {
	const res = await fetch(url, {
		method,
		body,
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${token}`,
			'X-GitHub-Api-Version': '2022-11-28',
			'User-Agent': 'ever-works-desktop-publisher',
			...headers
		}
	});
	const text = await res.text();
	if (!accept.includes(res.status)) {
		throw new HttpError(`${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`, res.status);
	}
	return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function request(method, url, token, options = {}) {
	let lastError;
	for (let attempt = 1; attempt <= 4; attempt += 1) {
		try {
			return await attemptRequest(method, url, token, options);
		} catch (error) {
			lastError = error;
			if (!isRetryable(error)) throw error;
		}
		await sleep(2000 * attempt);
	}
	throw lastError;
}

export async function findOrCreateRelease(args, token) {
	const byTag = `${API}/repos/${args.repo}/releases/tags/${encodeURIComponent(args.tag)}`;
	const found = await request('GET', byTag, token, { accept: [200, 404] });
	if (found.status === 200) return found.json;

	const created = await request('POST', `${API}/repos/${args.repo}/releases`, token, {
		accept: [201, 422],
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			tag_name: args.tag,
			name: args.tag,
			body: releaseBody({ tag: args.tag, sourceRepo: args.source_repo, sourceSha: args.source_sha }),
			prerelease: args.prerelease,
			// Never latest on creation: a cell that fails before its uploads finish would leave an empty release as the
			// latest one, which the downloads page and every installed app's update check read (v0.460.5, 2026-12-20).
			// publish() marks it latest once its files are up. The API takes a string here: "true", "false" or "legacy".
			make_latest: 'false'
		})
	});
	if (created.status === 201) return created.json;
	// 422: a parallel cell created it a moment ago.
	for (let attempt = 1; attempt <= 5; attempt += 1) {
		const again = await request('GET', byTag, token, { accept: [200, 404] });
		if (again.status === 200) return again.json;
		await sleep(2000 * attempt);
	}
	throw new Error(`release ${args.tag} could not be created or found on ${args.repo}`);
}

async function deleteAssetNamed(args, release, name, token) {
	const listed = await request('GET', `${API}/repos/${args.repo}/releases/${release.id}/assets?per_page=100`, token);
	for (const asset of listed.json.filter((item) => item.name === name)) {
		await request('DELETE', `${API}/repos/${args.repo}/releases/assets/${asset.id}`, token, { accept: [204, 404] });
	}
}

// Replaces an asset of the same name (a rebuild of the same tag, or what an interrupted upload left behind: GitHub answers
// 422 to an upload whose name is taken, so a retry deletes first).
async function uploadContent(args, release, name, data, token) {
	const url = `${UPLOADS}/repos/${args.repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`;
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		await deleteAssetNamed(args, release, name, token);
		const uploaded = await request('POST', url, token, {
			accept: [201, 422],
			body: data,
			headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(data.length) }
		});
		if (uploaded.status === 201) {
			console.log(`[publish-desktop-release] uploaded ${name} (${(data.length / 1048576).toFixed(1)} MiB)`);
			return;
		}
	}
	throw new Error(`upload of ${name} kept answering 422 (name taken)`);
}

/** Make the release GitHub's latest one (what /releases/latest, the downloads page and electron-updater read). */
// A re-run of an older build (its tag already superseded) must not take latest back from the newer release.
export async function markLatest(args, release, token) {
	const current = await request('GET', `${API}/repos/${args.repo}/releases/latest`, token, { accept: [200, 404] });
	if (current.status === 200 && isNewerTag(current.json.tag_name, args.tag)) {
		console.log(`[publish-desktop-release] ${current.json.tag_name} is newer and stays the latest release`);
		return;
	}
	await request('PATCH', `${API}/repos/${args.repo}/releases/${release.id}`, token, {
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ make_latest: 'true' })
	});
}

/** Attach the files to the release of args.tag (found or created), each installer followed by its checksum file. */
export async function publish(args, files, token) {
	const release = await findOrCreateRelease(args, token);
	console.log(`[publish-desktop-release] ${args.repo} ${args.tag}: ${release.html_url}`);
	for (const file of files) {
		const name = path.basename(file);
		const data = readFileSync(file);
		if (!CHECKSUMMED_FILE.test(name)) {
			await uploadContent(args, release, name, data, token);
			continue;
		}
		// Hash the bytes that are uploaded. The old checksum goes first, so a run that stops between the installer and
		// its checksum never leaves a previous build's checksum beside a new installer.
		const checksum = checksumFor(name, createHash('sha256').update(data).digest('hex'));
		await deleteAssetNamed(args, release, checksum.name, token);
		await uploadContent(args, release, name, data, token);
		await uploadContent(args, release, checksum.name, Buffer.from(checksum.content), token);
	}
	// Only once every file of this cell is up: the first cell to finish makes a main release the latest one.
	if (!args.prerelease) await markLatest(args, release, token);
	return release;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const token = process.env.GH_TOKEN || '';
	if (!token) throw new Error('GH_TOKEN is not set');

	const files = selectFiles(readdirSync(args.dir))
		.map((name) => path.join(args.dir, name))
		.filter((file) => statSync(file).isFile());
	if (files.length === 0) throw new Error(`no installer files in ${args.dir}`);

	await publish(args, files, token);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(`::error title=Desktop release::${error.message}`);
		process.exit(1);
	});
}
