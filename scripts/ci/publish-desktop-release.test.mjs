import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import {
	CHECKSUMMED_FILE,
	HttpError,
	checksumFor,
	findOrCreateRelease,
	isRetryable,
	parseArgs,
	publish,
	releaseBody,
	isNewerTag,
	selectFiles
} from './publish-desktop-release.mjs';

test('selectFiles keeps installers, blockmaps and update manifests only', () => {
	const names = [
		'ever-works-desktop-x64-0.449.24.exe',
		'ever-works-desktop-x64-0.449.24.exe.blockmap',
		'ever-works-desktop-x86_64-0.449.24.AppImage',
		'ever-works-desktop-amd64-0.449.24.deb',
		'ever-works-desktop-arm64-0.449.24.dmg',
		'ever-works-desktop-arm64-0.449.24.zip',
		'latest.yml',
		'latest-linux.yml',
		'latest-mac.yml',
		'builder-debug.yml',
		'builder-effective-config.yaml',
		'linux-unpacked',
		'win-unpacked'
	];
	assert.deepEqual(selectFiles(names), [
		'ever-works-desktop-amd64-0.449.24.deb',
		'ever-works-desktop-arm64-0.449.24.dmg',
		'ever-works-desktop-arm64-0.449.24.zip',
		'ever-works-desktop-x64-0.449.24.exe',
		'ever-works-desktop-x64-0.449.24.exe.blockmap',
		'ever-works-desktop-x86_64-0.449.24.AppImage',
		'latest-linux.yml',
		'latest-mac.yml',
		'latest.yml'
	]);
});

test('parseArgs reads the release coordinates', () => {
	const args = parseArgs([
		'--repo',
		'ever-co/works-desktop',
		'--tag',
		'v0.449.24',
		'--prerelease',
		'--source-repo',
		'ever-co/works',
		'--source-sha',
		'abc123',
		'--dir',
		'apps/desktop/release'
	]);
	assert.deepEqual(args, {
		prerelease: true,
		repo: 'ever-co/works-desktop',
		tag: 'v0.449.24',
		source_repo: 'ever-co/works',
		source_sha: 'abc123',
		dir: 'apps/desktop/release'
	});
});

test('parseArgs rejects a missing or malformed tag and repo', () => {
	assert.throws(() => parseArgs(['--repo', 'ever-co/works-desktop', '--dir', 'x']), /missing --tag/);
	assert.throws(() => parseArgs(['--repo', 'ever-co/works-desktop', '--tag', 'latest', '--dir', 'x']), /--tag must/);
	assert.throws(() => parseArgs(['--repo', 'works-desktop', '--tag', 'v1.2.3', '--dir', 'x']), /--repo must/);
	assert.throws(() => parseArgs(['--token', 'x']), /unknown or incomplete/);
});

test('releaseBody links the platform release, the commit and the downloads page', () => {
	const body = releaseBody({ tag: 'v0.449.24', sourceRepo: 'ever-co/works', sourceSha: 'abc123' });
	assert.match(body, /releases\/tag\/v0\.449\.24/);
	assert.match(body, /commit\/abc123/);
	assert.match(body, /ever\.works\/downloads/);
});

test('isRetryable retries network errors, 5xx and 429 only', () => {
	assert.equal(isRetryable(new TypeError('fetch failed')), true);
	assert.equal(isRetryable(new HttpError('x', 502)), true);
	assert.equal(isRetryable(new HttpError('x', 429)), true);
	assert.equal(isRetryable(new HttpError('x', 404)), false);
	assert.equal(isRetryable(new HttpError('x', 422)), false);
});

function fakeFetch(answers) {
	const calls = [];
	const fetchStub = async (url, init) => {
		calls.push(`${init.method} ${url.replace('https://api.github.com', '')}`);
		const [status, body] = answers.shift();
		return { status, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
	};
	return { calls, fetchStub };
}

async function withFetch(answers, run) {
	const { calls, fetchStub } = fakeFetch(answers);
	const original = globalThis.fetch;
	globalThis.fetch = fetchStub;
	try {
		return { result: await run(), calls };
	} finally {
		globalThis.fetch = original;
	}
}

const ARGS = { repo: 'ever-co/works-desktop', tag: 'v0.449.24', prerelease: true };

test('findOrCreateRelease returns the release that already exists', async () => {
	const { result, calls } = await withFetch([[200, { id: 7 }]], () => findOrCreateRelease(ARGS, 't'));
	assert.equal(result.id, 7);
	assert.deepEqual(calls, ['GET /repos/ever-co/works-desktop/releases/tags/v0.449.24']);
});

test('findOrCreateRelease creates a prerelease that is not marked latest', async () => {
	let sent;
	const { result } = await withFetch(
		[
			[404, {}],
			[201, { id: 8 }]
		],
		async () => {
			const original = globalThis.fetch;
			globalThis.fetch = async (url, init) => {
				if (init.method === 'POST') sent = JSON.parse(init.body);
				return original(url, init);
			};
			return findOrCreateRelease(ARGS, 't');
		}
	);
	assert.equal(result.id, 8);
	assert.equal(sent.prerelease, true);
	assert.equal(sent.make_latest, 'false');
});

test('findOrCreateRelease treats 422 as a parallel cell having created it', async () => {
	const { result, calls } = await withFetch(
		[
			[404, {}],
			[422, {}],
			[200, { id: 9 }]
		],
		() => findOrCreateRelease(ARGS, 't')
	);
	assert.equal(result.id, 9);
	assert.deepEqual(calls, [
		'GET /repos/ever-co/works-desktop/releases/tags/v0.449.24',
		'POST /repos/ever-co/works-desktop/releases',
		'GET /repos/ever-co/works-desktop/releases/tags/v0.449.24'
	]);
});

test('findOrCreateRelease stops at once on 403 (token cannot write the repo)', async () => {
	await assert.rejects(
		withFetch(
			[
				[404, {}],
				[403, { message: 'Resource not accessible' }]
			],
			() => findOrCreateRelease(ARGS, 't')
		),
		(error) => error instanceof HttpError && error.status === 403
	);
});

test('checksumFor writes the sha256sum -c format', () => {
	assert.deepEqual(checksumFor('a-x64-1.0.0.exe', 'ab12'), {
		name: 'a-x64-1.0.0.exe.sha256',
		content: 'ab12  a-x64-1.0.0.exe\n'
	});
});

const tempDirs = [];
after(() => {
	for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempFiles(contents) {
	const dir = mkdtempSync(path.join(os.tmpdir(), 'publish-desktop-'));
	tempDirs.push(dir);
	return Object.entries(contents).map(([name, content]) => {
		const file = path.join(dir, name);
		writeFileSync(file, content);
		return file;
	});
}

/**
 * A fake GitHub for publish(): the release (id 7) exists, `existing` lists the assets already on it, `uploadStatus`
 * answers every upload, and `latestTag` names the current latest release (none when absent). Records each request as `METHOD path` plus the body of uploads and edits.
 */
async function withGitHub({ existing = [], uploadStatus = 201, latestTag } = {}, run) {
	const requests = [];
	const original = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		const target = url.replace(/^https:\/\/(api|uploads)\.github\.com/, '');
		requests.push({ call: `${init.method} ${target}`, body: init.body });
		const answer = (status, body) => ({
			status,
			text: async () => (body === undefined ? '' : JSON.stringify(body))
		});
		if (init.method === 'GET' && target.endsWith('/releases/latest'))
			return latestTag ? answer(200, { tag_name: latestTag }) : answer(404, { message: 'Not Found' });
		if (init.method === 'GET' && target.includes('/releases/tags/')) return answer(200, { id: 7 });
		if (init.method === 'GET' && target.includes('/releases/7/assets')) return answer(200, existing);
		if (init.method === 'DELETE') return answer(204);
		if (init.method === 'POST') return answer(uploadStatus, { message: 'upload answer' });
		if (init.method === 'PATCH') return answer(200, { id: 7 });
		throw new Error(`unexpected request ${init.method} ${target}`);
	};
	try {
		return { result: await run(), requests };
	} catch (error) {
		error.requests = requests;
		throw error;
	} finally {
		globalThis.fetch = original;
	}
}

const uploadedNames = (requests) =>
	requests
		.filter((r) => r.call.startsWith('POST'))
		.map((r) => new URL(`https://x${r.call.slice(5)}`).searchParams.get('name'));

test('publish uploads a checksum file for installers only', async () => {
	const files = tempFiles({ 'x.exe': 'exe-bytes', 'x.exe.blockmap': 'map', 'latest.yml': 'version: 1' });
	const { requests } = await withGitHub({}, () => publish({ ...ARGS, prerelease: true }, files, 't'));
	assert.deepEqual(uploadedNames(requests), ['x.exe', 'x.exe.sha256', 'x.exe.blockmap', 'latest.yml']);
	const sidecar = requests.find((r) => r.call.includes('name=x.exe.sha256'));
	const hex = createHash('sha256').update('exe-bytes').digest('hex');
	assert.equal(Buffer.from(sidecar.body).toString(), `${hex}  x.exe\n`);
});

test('publish replaces an existing checksum asset', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	const { requests } = await withGitHub({ existing: [{ id: 5, name: 'x.exe.sha256' }] }, () =>
		publish({ ...ARGS, prerelease: true }, [file], 't')
	);
	const calls = requests.map((r) => r.call);
	const deleted = calls.indexOf('DELETE /repos/ever-co/works-desktop/releases/assets/5');
	const uploaded = calls.findIndex((call) => call.includes('name=x.exe.sha256'));
	assert.ok(deleted !== -1 && deleted < uploaded, calls.join('\n'));
});

test('findOrCreateRelease creates a main release that is not latest yet', async () => {
	let sent;
	await withFetch(
		[
			[404, {}],
			[201, { id: 8 }]
		],
		async () => {
			const original = globalThis.fetch;
			globalThis.fetch = async (url, init) => {
				if (init.method === 'POST') sent = JSON.parse(init.body);
				return original(url, init);
			};
			return findOrCreateRelease({ ...ARGS, prerelease: false }, 't');
		}
	);
	assert.equal(sent.prerelease, false);
	assert.equal(sent.make_latest, 'false');
});

test('publish marks a main release latest after its uploads', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	const { requests } = await withGitHub({}, () => publish({ ...ARGS, prerelease: false }, [file], 't'));
	const last = requests.at(-1);
	assert.equal(last.call, 'PATCH /repos/ever-co/works-desktop/releases/7');
	assert.deepEqual(JSON.parse(last.body), { make_latest: 'true' });
	assert.equal(requests.filter((r) => r.call.startsWith('PATCH')).length, 1);
});

test('publish never marks a prerelease latest', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	const { requests } = await withGitHub({}, () => publish({ ...ARGS, prerelease: true }, [file], 't'));
	assert.equal(requests.filter((r) => r.call.startsWith('PATCH')).length, 0);
});

test('publish does not mark latest when an upload fails', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	await assert.rejects(
		withGitHub({ uploadStatus: 403 }, () => publish({ ...ARGS, prerelease: false }, [file], 't')),
		(error) =>
			error instanceof HttpError &&
			error.status === 403 &&
			!error.requests.some((request) => request.call.startsWith('PATCH'))
	);
});

test('CHECKSUMMED_FILE covers every installer type and nothing else', () => {
	for (const ext of ['exe', 'dmg', 'zip', 'AppImage', 'deb', 'rpm'])
		assert.ok(CHECKSUMMED_FILE.test(`a.${ext}`), ext);
	for (const name of ['a.exe.blockmap', 'latest.yml', 'latest-mac.yml', 'a.exe.sha256']) {
		assert.ok(!CHECKSUMMED_FILE.test(name), name);
	}
});

test('publish removes the old checksum before uploading the installer', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	const { requests } = await withGitHub({ existing: [{ id: 5, name: 'x.exe.sha256' }] }, () =>
		publish({ ...ARGS, prerelease: true }, [file], 't')
	);
	const calls = requests.map((r) => r.call);
	const deleted = calls.indexOf('DELETE /repos/ever-co/works-desktop/releases/assets/5');
	const installer = calls.findIndex((call) => call.includes('name=x.exe') && !call.includes('.sha256'));
	assert.ok(deleted !== -1 && deleted < installer, calls.join('\n'));
});

test('isNewerTag compares version numbers, not text', () => {
	assert.equal(isNewerTag('v0.460.10', 'v0.460.9'), true);
	assert.equal(isNewerTag('v1.0.0', 'v0.999.999'), true);
	assert.equal(isNewerTag('v0.460.5', 'v0.460.5'), false);
	assert.equal(isNewerTag('v0.460.4', 'v0.460.5'), false);
	assert.equal(isNewerTag('not-a-version', 'v0.460.5'), false);
});

test('publish does not take latest away from a newer release (a re-run of an older build)', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	const { requests } = await withGitHub({ latestTag: 'v0.449.25' }, () =>
		publish({ ...ARGS, prerelease: false }, [file], 't')
	);
	assert.equal(requests.filter((r) => r.call.startsWith('PATCH')).length, 0);
});

test('publish marks latest when the current latest release is older', async () => {
	const [file] = tempFiles({ 'x.exe': 'exe-bytes' });
	const { requests } = await withGitHub({ latestTag: 'v0.449.23' }, () =>
		publish({ ...ARGS, prerelease: false }, [file], 't')
	);
	assert.equal(requests.at(-1).call, 'PATCH /repos/ever-co/works-desktop/releases/7');
});
