import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { GOLDEN_SETS, isTestPath, mixedSets, overridden } from './golden-apart.mjs';

const GOLDEN = 'packages/agent/src/app-runtime/__tests__/golden/one-web.your-cluster.json';
const OBJECTS = 'packages/plugins/k8s/src/app/__tests__/fixtures/today/one-web.your-cluster.objects.json';
const BUILDER = 'packages/agent/src/app-runtime/app-render-input.builder.ts';
const RENDERER = 'packages/plugins/k8s/src/app/app-manifest.renderer.ts';

describe('golden-apart', () => {
	it('refuses golden files and the code they prove in one change', () => {
		const mixed = mixedSets([GOLDEN, BUILDER, 'README.md']);

		assert.equal(mixed.length, 1);
		assert.deepEqual(mixed[0].golden, [GOLDEN]);
		assert.deepEqual(mixed[0].code, [BUILDER]);
	});

	it('refuses the k8s side too, on either golden folder', () => {
		assert.equal(mixedSets([OBJECTS, RENDERER]).length, 1);
		assert.equal(mixedSets([GOLDEN, RENDERER]).length, 1);
	});

	it('takes golden files alone, code alone, and tests beside either', () => {
		assert.deepEqual(mixedSets([GOLDEN, OBJECTS]), []);
		assert.deepEqual(mixedSets([BUILDER, RENDERER]), []);
		assert.deepEqual(
			mixedSets([
				GOLDEN,
				'packages/agent/src/app-runtime/__tests__/app-deploy-today.golden.spec.ts',
				'packages/plugins/k8s/src/app/__tests__/app-deploy-today.golden.spec.ts'
			]),
			[]
		);
	});

	it('ignores code outside the set', () => {
		assert.deepEqual(mixedSets([GOLDEN, 'packages/agent/src/works-config/schema/app-spec.validate.ts']), []);
	});

	it('reads Windows separators as git paths', () => {
		assert.equal(mixedSets([GOLDEN.replace(/\//g, '\\'), BUILDER.replace(/\//g, '\\')]).length, 1);
	});

	it('knows a test path', () => {
		assert.equal(isTestPath('packages/x/src/__tests__/a.ts'), true);
		assert.equal(isTestPath('packages/x/src/a.spec.ts'), true);
		assert.equal(isTestPath('packages/x/src/a.test.mjs'), true);
		assert.equal(isTestPath('packages/x/src/a.ts'), false);
	});

	it('lets the label golden-update through, and nothing else', () => {
		assert.equal(overridden('golden-update'), true);
		assert.equal(overridden('bug, golden-update'), true);
		assert.equal(overridden('golden-updates'), false);
		assert.equal(overridden(''), false);
		assert.equal(overridden(undefined), false);
	});

	it('has golden folders that are not code of their own set', () => {
		for (const set of GOLDEN_SETS) {
			for (const golden of set.golden) {
				assert.equal(isTestPath(`${golden}x.json`), true, golden);
			}
		}
	});
});
