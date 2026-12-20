/**
 * APW-15 T3 — the adapter between a deploy input and today's render input (ACC-15-01, FR-6).
 *
 * Every render input recorded by T2 (plan §10.1, the 22 pairs in
 * `packages/plugins/k8s/src/app/__tests__/fixtures/today/`) is split into a
 * deploy input and made back into a render input: the result is deep-equal to
 * the record and its JSON text is byte-equal to the recorded file. The records
 * are only read here.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppDeployInput, AppRenderInput } from '../../contracts/capabilities/index.js';
import { isKubernetesDeployInput, toAppDeployInput, toAppRenderInput } from '../index.js';

// Vitest runs from the package (see vitest.config.ts), so the records resolve off the cwd.
const RECORDS = resolve(process.cwd(), '../plugins/k8s/src/app/__tests__/fixtures/today');

/** The text a record is written with (the T2 golden specs' `textOf`). */
function textOf(value: unknown): string {
	return `${JSON.stringify(value, null, '\t')}\n`;
}

/** A recorded file, with the line ends a checkout may have given it made LF again. */
function readText(file: string): string {
	return readFileSync(join(RECORDS, file), 'utf8').replace(/\r\n/g, '\n');
}

const recorded = readdirSync(RECORDS)
	.filter((file) => file.endsWith('.input.json'))
	.sort()
	.map((file) => {
		const text = readText(file);
		return { name: file.replace(/\.input\.json$/, ''), text, input: JSON.parse(text) as AppRenderInput };
	});

/** Freeze a value and everything in it, so a change of the input throws. */
function deepFreeze<T>(value: T): T {
	if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const inner of Object.values(value)) deepFreeze(inner);
	}
	return value;
}

describe('the adapter between a deploy input and the render input (APW-15 T3)', () => {
	it('reads every recorded case of plan §10.1', () => {
		expect(recorded).toHaveLength(22);
		expect(recorded.some(({ input }) => input.purpose === 'verification')).toBe(true);
		expect(recorded.some(({ input }) => input.preview !== undefined)).toBe(true);
	});

	it.each(recorded.map((item) => [item.name, item]))(
		'%s: the render input made back from the deploy input is the record, deep-equal and byte-equal',
		(_name, { text, input }) => {
			const made = toAppRenderInput(toAppDeployInput(input));
			expect(made).toStrictEqual(input);
			expect(textOf(made)).toBe(text);
		}
	);

	it.each(recorded.map((item) => [item.name, item]))(
		'%s: the neutral part names no object of the cluster, the Kubernetes part holds them',
		(_name, { input }) => {
			const { core, target } = toAppDeployInput(input);
			expect(Object.keys(core)).not.toEqual(expect.arrayContaining(['ref']));
			for (const key of ['ref', 'namespace', 'ingress', 'network', 'policy', 'kubeContext']) {
				expect(core).not.toHaveProperty(key);
			}
			expect(target).toMatchObject({
				kind: 'kubernetes',
				choice: input.ref.target,
				namespace: input.ref.namespace,
				ingress: input.ingress,
				network: input.network,
				policy: input.policy
			});
			expect(core.app).toEqual({ workId: input.ref.workId, slug: input.workSlug });
			expect(core.release.firstOnTarget).toBe(input.isFirstDeploymentOnCluster);
			expect(core.schedules).toBe(input.cron);
			expect(core.tests).toBe(input.smoke);
			expect(core.addresses).toBe(input.hosts);
		}
	);

	it('changes nothing it is given, and gives the same text every time', () => {
		for (const { input, text } of recorded) {
			const frozen = deepFreeze(structuredClone(input));
			const deploy = deepFreeze(toAppDeployInput(frozen));
			expect(textOf(toAppRenderInput(deploy))).toBe(text);
			expect(textOf(toAppRenderInput(deploy))).toBe(text);
		}
	});

	it('keeps the fields a record leaves out absent, never undefined', () => {
		const verification = recorded.find(({ input }) => input.purpose === 'verification');
		expect(verification).toBeDefined();
		const { target } = toAppDeployInput(verification!.input);
		expect('kubeContext' in target).toBe(false);
		expect('clusterFingerprint' in target).toBe(false);
		const made = toAppRenderInput(toAppDeployInput(verification!.input));
		expect(Object.keys(made.ref)).toEqual(['workId', 'namespace', 'target']);
		expect('preview' in made).toBe(false);
	});

	it('makes a render input only from a deploy input for a Kubernetes target', () => {
		const [first] = recorded;
		const kubernetes = toAppDeployInput(first.input);
		const edge: AppDeployInput = { core: kubernetes.core, target: { kind: 'edge-cloud', choice: 'cloud-account' } };
		expect(isKubernetesDeployInput(kubernetes)).toBe(true);
		expect(isKubernetesDeployInput(edge)).toBe(false);
	});
});
