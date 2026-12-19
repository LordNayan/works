import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { checkPin, PIN_FILE } from '../../../scripts/check-primitives-pin.mjs';
import {
	APP_SPEC_RULES_PIN,
	appRules,
	checkDocument,
	describeIssue,
	newestAppSpecVersion,
	type AppFacts,
	type AppIssue
} from '../index.js';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const vectorsDir = join(packageRoot, 'vendor', 'primitives', 'spec', 'app-spec', 'vectors');

interface Pin {
	readonly commit: string;
	readonly packages: Record<string, string>;
	readonly folders: readonly string[];
	readonly files: readonly { readonly path: string }[];
}
const pin = JSON.parse(readFileSync(join(packageRoot, PIN_FILE), 'utf8')) as Pin;

/** A copy of everything the pin names, in a folder of its own. */
function copyOfVendoredFiles(): string {
	const root = mkdtempSync(join(tmpdir(), 'primitives-pin-'));
	for (const folder of [...pin.folders, 'vendor/primitives']) {
		cpSync(join(packageRoot, folder), join(root, folder), { recursive: true });
	}
	return root;
}

describe('the pinned copy of the shared app rules', () => {
	const made: string[] = [];
	afterEach(() => {
		for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
	});

	it('is byte for byte the pinned commit', () => {
		expect(checkPin(packageRoot)).toEqual([]);
		expect(pin.files.length).toBeGreaterThan(30);
	});

	it('names the same commit and versions in code and in PIN.json', () => {
		expect(APP_SPEC_RULES_PIN.commit).toBe(pin.commit);
		expect(APP_SPEC_RULES_PIN.packages).toEqual(pin.packages);
	});

	it('fails when one byte of one file changes', () => {
		const root = copyOfVendoredFiles();
		made.push(root);
		const target = join(root, 'src/vendor/primitives/app-spec/rules.json');
		const bytes = readFileSync(target);
		bytes[bytes.length - 2] = bytes[bytes.length - 2] ^ 1;
		writeFileSync(target, bytes);
		expect(checkPin(root)).toEqual([
			`src/vendor/primitives/app-spec/rules.json differs from packages/app-spec/src/rules.json at ${pin.commit}.`
		]);
	});

	it('fails when a file is added to a copied folder or one is missing', () => {
		const root = copyOfVendoredFiles();
		made.push(root);
		writeFileSync(join(root, 'src/vendor/primitives/app-spec/extra.ts'), 'export {};\n');
		rmSync(join(root, 'src/vendor/primitives/app-route/path.ts'));
		expect(checkPin(root).sort()).toEqual([
			'src/vendor/primitives/app-route/path.ts is missing.',
			'src/vendor/primitives/app-spec/extra.ts is not part of the pinned commit.'
		]);
	});
});

/** One example of the shared test documents: a base document, changes as JSON Pointers, what a product knows. */
interface VectorRow {
	readonly note: string;
	readonly base: string;
	readonly change: readonly (readonly [string, ...unknown[]])[];
	readonly facts?: Record<string, unknown>;
	readonly issues: readonly AppIssue[];
}
const vectors = JSON.parse(readFileSync(join(vectorsDir, 'documents.json'), 'utf8')) as {
	readonly documents: Record<string, unknown>;
	readonly rows: readonly VectorRow[];
};

/** Write a value at a JSON Pointer; without a value the field is removed (the rule of the shared vectors). */
function changed(document: unknown, [pointer, ...value]: readonly [string, ...unknown[]]): unknown {
	if (pointer === '') return value[0];
	const steps = pointer
		.slice(1)
		.split('/')
		.map((step) => step.replaceAll('~1', '/').replaceAll('~0', '~'));
	const last = steps.pop() as string;
	const place = steps.reduce<Record<string, unknown>>(
		(block, step) => block[step] as Record<string, unknown>,
		document as Record<string, unknown>
	);
	if (value.length === 0) delete place[last];
	else Object.defineProperty(place, last, { value: value[0], enumerable: true, configurable: true, writable: true });
	return document;
}

/** What a product would know, from the lists of a row (the rule of the shared vectors). */
function factsOf(facts: Record<string, unknown> = {}): AppFacts {
	const { described, licenses, patterns, secrets, ...rest } = facts as {
		described?: Record<string, string[]>;
		licenses?: Record<string, string>;
		patterns?: Record<string, string[]>;
		secrets?: string[];
	};
	return {
		...rest,
		...(described && { hasDescription: (right: string, name: string) => !!described[right]?.includes(name) }),
		...(licenses && { licenseClass: (spdx: string) => licenses[spdx] }),
		...(patterns && { matchesPattern: (pattern: string, text: string) => patterns[pattern]?.includes(text) }),
		...(secrets && { looksSecret: (text: string) => secrets.includes(text) })
	} as AppFacts;
}

describe('the shared test documents', () => {
	it('knows version 2 as the newest version', () => {
		expect(newestAppSpecVersion).toBe(2);
	});

	it.each(vectors.rows.map((row) => [row.note, row] as const))('%s', (_note, row) => {
		const document = row.change.reduce(changed, structuredClone(vectors.documents[row.base]));
		expect(checkDocument(document, factsOf(row.facts))).toEqual(row.issues);
		for (const issue of row.issues) {
			const rule = appRules.find((candidate) => candidate.code === issue.code);
			expect(rule).toBeDefined();
			expect(describeIssue(issue).length).toBeGreaterThan(0);
		}
	});
});
