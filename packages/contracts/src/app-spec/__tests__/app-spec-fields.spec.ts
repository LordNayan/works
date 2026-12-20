/**
 * APW-18 T4 (ACC-18-22): the schema and the reader of version 2 have the same fields.
 *
 * The reader gives the document typed by `document.ts`, which the shared rules write from `schema.json`. Both are
 * pinned; this test fails when a field is in one and not in the other, at any depth.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const folder = join(__dirname, '..', '..', 'vendor', 'primitives', 'app-spec');

/** Every property name the schema declares, at any depth. */
function schemaFields(value: unknown, into = new Set<string>()): Set<string> {
	if (Array.isArray(value)) value.forEach((item) => schemaFields(item, into));
	else if (typeof value === 'object' && value !== null) {
		const { properties } = value as { properties?: unknown };
		if (typeof properties === 'object' && properties !== null && !Array.isArray(properties)) {
			Object.keys(properties).forEach((name) => into.add(name));
		}
		Object.values(value).forEach((item) => schemaFields(item, into));
	}
	return into;
}

/** Every field of the typed document. */
function readerFields(source: string): Set<string> {
	const found = source.matchAll(/^\s*readonly\s+(?:'([^']+)'|"([^"]+)"|([A-Za-z0-9_$]+))\??:/gm);
	return new Set([...found].map((match) => match[1] ?? match[2] ?? match[3]!));
}

describe('the schema and the reader of version 2', () => {
	const schema = schemaFields(JSON.parse(readFileSync(join(folder, 'schema.json'), 'utf8')));
	const reader = readerFields(readFileSync(join(folder, 'document.ts'), 'utf8'));

	it('have the same fields', () => {
		expect([...schema].filter((name) => !reader.has(name))).toEqual([]);
		expect([...reader].filter((name) => !schema.has(name))).toEqual([]);
	});

	it('read a real schema', () => {
		expect(schema.size).toBeGreaterThan(100);
		expect(schema.has('appSpecVersion')).toBe(true);
	});
});
