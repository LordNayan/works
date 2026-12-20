/**
 * APW-15 T2 — today's objects, recorded (plan §10.1; ACC-15-01).
 *
 * `fixtures/today/<pair>.input.json` is the render input the agent's builder answers today for one
 * of the 22 pairs of plan §10.1; the agent's `app-runtime/__tests__/app-deploy-today.golden.spec.ts`
 * records it and checks this copy byte for byte. This suite renders each input as the deployer does
 * — the whole plan (`planAppRender`: namespace, policies, secrets, volumes, services, workloads,
 * Ingress, warnings, refusals, names) and every job and schedule (`planAppJobs`) — with a fixed
 * clock, and compares the answer with `fixtures/today/<pair>.objects.json`, byte for byte.
 *
 * `APP_DEPLOY_GOLDEN=write pnpm exec vitest run src/app/__tests__/app-deploy-today.golden.spec.ts`
 * rewrites the objects on the code of today; never in CI, and never in the pull request that changes
 * the code these files prove (`scripts/ci/golden-apart.mjs`).
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import type { AppRenderInput } from '@ever-works/plugin';

import { APP_RUNNER_WINDOW_S, planAppJobs } from '../app-jobs.renderer';
import { planAppRender, type AppRenderOptions } from '../app-manifest.renderer';

const TODAY_DIR = fileURLToPath(new URL('./fixtures/today/', import.meta.url));
const WRITE = process.env.APP_DEPLOY_GOLDEN === 'write';

/**
 * The fixed clock (a verification namespace's expiry is `now + ttlMinutes`), and the claims the
 * deployer read before the render (APW-15, §4.6): none, as on a first Deployment. A claim the read
 * did not find is new, so it takes the target's storage class.
 */
const RENDER_OPTIONS: AppRenderOptions = {
	now: '2030-01-01T00:00:00.000Z',
	existingVolumes: {},
	existingVolumeClasses: {}
};

const PAIRS = readdirSync(TODAY_DIR)
	.filter((file) => file.endsWith('.input.json'))
	.map((file) => file.replace(/\.input\.json$/, ''))
	.sort();

function textOf(value: unknown): string {
	return `${JSON.stringify(value, null, '\t')}\n`;
}

function readText(file: string): string | null {
	return existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
}

/** What the deployer renders for one input (`app-deployer.ts`: `renderOptions()` and `jobOptions()`). */
function objectsOf(input: AppRenderInput): unknown {
	return {
		render: planAppRender(input, RENDER_OPTIONS),
		jobs: planAppJobs(input, {
			windowSeconds: APP_RUNNER_WINDOW_S,
			urlScheme: input?.ingress?.tls === 'none' ? 'http' : 'https',
			render: RENDER_OPTIONS
		})
	};
}

describe('APW-15 T2 — the objects of today, recorded (ACC-15-01)', () => {
	it('has the 22 pairs of plan §10.1, each with its objects', () => {
		if (WRITE && process.env.CI) {
			throw new Error('APP_DEPLOY_GOLDEN=write is refused in CI: record on the code of today.');
		}

		expect(PAIRS).toHaveLength(22);
		if (WRITE) return;

		const recorded = readdirSync(TODAY_DIR)
			.filter((file) => file.endsWith('.objects.json'))
			.map((file) => file.replace(/\.objects\.json$/, ''))
			.sort();
		expect(recorded).toEqual(PAIRS);
	});

	it.each(PAIRS)('%s: the objects are exactly the record', (pair) => {
		const input = JSON.parse(readText(`${TODAY_DIR}${pair}.input.json`) as string) as AppRenderInput;
		const file = `${TODAY_DIR}${pair}.objects.json`;
		const text = textOf(objectsOf(input));

		if (WRITE) {
			writeFileSync(file, text);
			return;
		}

		const recorded = readText(file);
		expect(recorded).not.toBeNull();
		expect(JSON.parse(text)).toEqual(JSON.parse(recorded as string));
		expect(text).toBe(recorded);
	});

	it.each(PAIRS)('%s: a second render is the same', (pair) => {
		const input = JSON.parse(readText(`${TODAY_DIR}${pair}.input.json`) as string) as AppRenderInput;

		expect(textOf(objectsOf(input))).toBe(textOf(objectsOf(input)));
	});
});
