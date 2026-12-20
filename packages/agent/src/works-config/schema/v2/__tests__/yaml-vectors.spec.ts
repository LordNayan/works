/**
 * The text examples of the shared rules (`vectors/yaml.json` of the pinned copy, "The text" of its README): every row
 * read through this product's real text entry, `validateAppSpecDocument`, with the switch on. A row with `refused` is
 * refused whole with exactly that code at exactly that path, the rules not run; a row with `read` (or `levels`) passes
 * the YAML step to the rules of version 2, and the value the step makes of the text is the row's. The rows of 128 and
 * 129 levels also go through the loader, `parseWorksYaml`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';

import { MAX_WORKS_YAML_DEPTH, parseWorksYaml, WorksYamlRefusedError } from '../../../works-yaml';
import { validateAppSpecDocument } from '../../app-spec.validate';
import { appSpecV2YamlValueOf } from '../app-spec-v2.yaml-step';

const vectorsDir = join(
    __dirname,
    '..',
    '..',
    '..',
    '..',
    '..',
    '..',
    'contracts/vendor/primitives/spec/app-spec/vectors',
);

interface YamlRow {
    readonly id: string;
    readonly note?: string;
    readonly text: string;
    readonly read?: unknown;
    readonly refused?: { readonly code: string; readonly path: string };
    readonly levels?: number;
    readonly size?: number;
}

const rows = JSON.parse(readFileSync(join(vectorsDir, 'yaml.json'), 'utf8')) as readonly YamlRow[];

const PAD = '@@PAD@@';

/** A row with `size`: `@@PAD@@` filled with as many `a` as make the text that many bytes long in UTF-8. */
function filled(row: YamlRow): { readonly text: string; readonly read: unknown } {
    if (row.size === undefined) return { text: row.text, read: row.read };
    const fill = 'a'.repeat(row.size - Buffer.byteLength(row.text.replace(PAD, ''), 'utf8'));
    const read =
        row.read === undefined
            ? undefined
            : JSON.parse(JSON.stringify(row.read).replace(PAD, () => fill));
    return { text: row.text.replace(PAD, () => fill), read };
}

/** The levels of a value: a block or a list is one, a value none. */
function levelsOf(value: unknown): number {
    let deepest = 0;
    const stack: { readonly value: unknown; readonly level: number }[] = [{ value, level: 1 }];
    while (stack.length > 0) {
        const top = stack.pop() as { readonly value: unknown; readonly level: number };
        if (top.value === null || typeof top.value !== 'object') continue;
        deepest = Math.max(deepest, top.level);
        for (const child of Object.values(top.value))
            stack.push({ value: child, level: top.level + 1 });
    }
    return deepest;
}

const read = (text: string) =>
    validateAppSpecDocument(text, { appSpecV2: true, mode: 'blueprint' });

describe('the text examples of the shared rules (vectors/yaml.json)', () => {
    it('holds every row, each with one answer', () => {
        expect(rows).toHaveLength(191);
        for (const row of rows) {
            const answers = [
                row.read !== undefined,
                row.refused !== undefined,
                row.levels !== undefined,
            ];
            expect([row.id, answers.filter(Boolean).length]).toEqual([row.id, 1]);
        }
    });

    it.each(rows.filter((row) => row.refused !== undefined).map((row) => [row.id, row] as const))(
        '%s is refused whole',
        (_id, row) => {
            const result = read(filled(row).text);
            expect({
                rulesRan: result.rulesRan,
                issues: result.issues.map((issue) => ({
                    code: issue.code,
                    pointer: issue.pointer,
                })),
            }).toEqual({
                rulesRan: false,
                issues: [{ code: row.refused?.code, pointer: row.refused?.path }],
            });
        },
    );

    it.each(rows.filter((row) => row.refused === undefined).map((row) => [row.id, row] as const))(
        '%s is read',
        (_id, row) => {
            const { text, read: expected } = filled(row);
            const result = read(text);
            // Through the YAML step to the rules of version 2 (whatever they say of the document).
            expect(result.rulesRan).toBe(true);
            expect(result.appSpecV2).toBeDefined();
            const value = appSpecV2YamlValueOf(parseDocument(text, { uniqueKeys: true }));
            if (row.levels !== undefined) expect(levelsOf(value)).toBe(row.levels);
            else expect(value).toStrictEqual(expected);
        },
    );
});

describe('the rows of 128 and 129 levels through the loader', () => {
    const byId = (id: string) => rows.find((row) => row.id === id) as YamlRow;

    it(`reads ${MAX_WORKS_YAML_DEPTH} levels, the root being level 1`, () => {
        expect(MAX_WORKS_YAML_DEPTH).toBe(128);
        expect(levelsOf(parseWorksYaml(byId('levels_128').text))).toBe(128);
    });

    it.each(['levels_129', 'depth_flow_200'])('refuses %s as too deep', (id) => {
        let error: unknown;
        try {
            parseWorksYaml(byId(id).text);
        } catch (thrown) {
            error = thrown;
        }
        expect(error).toBeInstanceOf(WorksYamlRefusedError);
        expect((error as WorksYamlRefusedError).code).toBe('TOO_DEEP');
    });
});
