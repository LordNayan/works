/**
 * APW-15 T3 — the objects of a deploy input, through the adapter (ACC-15-01, FR-6).
 *
 * Each render input T2 recorded (`fixtures/today/<pair>.input.json`) is split
 * into a deploy input and made back into a render input by the plugin's adapter
 * (`toAppDeployInput`, `toAppRenderInput`), then rendered as the deployer does
 * (the same options as `app-deploy-today.golden.spec.ts`). The objects are
 * byte-equal to `fixtures/today/<pair>.objects.json`. This suite only reads the
 * records; it never writes them.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { toAppDeployInput, toAppRenderInput, type AppRenderInput } from '@ever-works/plugin';

import { APP_RUNNER_WINDOW_S, planAppJobs } from '../app-jobs.renderer';
import { planAppRender, type AppRenderOptions } from '../app-manifest.renderer';

const TODAY_DIR = fileURLToPath(new URL('./fixtures/today/', import.meta.url));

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

function readText(file: string): string {
	return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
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

describe('APW-15 T3 — the objects of a deploy input are the objects of today (ACC-15-01)', () => {
	it('reads the 22 pairs of plan §10.1', () => {
		expect(PAIRS).toHaveLength(22);
	});

	it.each(PAIRS)('%s: the input through the adapter renders exactly the recorded objects', (pair) => {
		const recorded = readText(`${TODAY_DIR}${pair}.input.json`);
		const input = JSON.parse(recorded) as AppRenderInput;
		const adapted = toAppRenderInput(toAppDeployInput(input));

		expect(textOf(adapted)).toBe(recorded);
		expect(textOf(objectsOf(adapted))).toBe(readText(`${TODAY_DIR}${pair}.objects.json`));
	});
});
