import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseWorksYaml } from '../works-yaml';
import {
    patchWorksYamlText,
    WORKS_YAML_ALIASED_VALUE,
    WORKS_YAML_NOT_SPLICEABLE,
    WorksYamlNotWritableError,
    type WorksYamlPathSegment,
} from '../works-yaml-patch';

/**
 * The round trip of APW-18 (S1 §8): read, change one value, write, and every byte outside the changed node stays. The
 * vectors are the shared rules' own (`spec/app-spec/vectors/patch.json`, pinned in `vendor/primitives/PIN.json`): five
 * forms of one document with comments everywhere (plain, CRLF, four-space indentation, byte order mark, `---`/`...`
 * markers), each row a change and either the exact text written or the reason it is refused.
 */

interface VectorRow {
    readonly document: string;
    readonly note: string;
    readonly path: readonly string[];
    readonly value: unknown;
    readonly written?: string;
    readonly refused?: string;
}

const vectorsDir = join(
    __dirname,
    '..',
    '..',
    '..',
    '..',
    'contracts/vendor/primitives/spec/app-spec/vectors',
);

const vectors = JSON.parse(readFileSync(join(vectorsDir, 'patch.json'), 'utf8')) as {
    documents: Record<string, string>;
    rows: VectorRow[];
};

/** `value` set at `path` in a copy of `document`: what a caller computes the old way. */
function setIn(document: unknown, path: readonly WorksYamlPathSegment[], value: unknown): unknown {
    const copy = structuredClone(document) as Record<string, unknown>;
    let place: Record<string, unknown> = copy;
    for (const step of path.slice(0, -1)) {
        const key = String(step);
        if (place[key] === null || typeof place[key] !== 'object') place[key] = {};
        place = place[key] as Record<string, unknown>;
    }
    const last = path[path.length - 1];
    if (value === undefined) {
        if (Array.isArray(place)) place.splice(Number(last), 1);
        else delete place[String(last)];
    } else {
        place[String(last)] = value;
    }
    return copy;
}

/** The switch off unless a test says otherwise, so no test reads the environment. */
function write(
    text: string,
    path: readonly WorksYamlPathSegment[],
    value: unknown,
    appSpecV2 = false,
): string {
    return patchWorksYamlText(text, [{ path, value }], setIn(parseWorksYaml(text), path, value), {
        appSpecV2,
    });
}

/** The refusal `write` throws, or a failure when it writes. */
function refusalOf(call: () => string): WorksYamlNotWritableError {
    let error: unknown;
    let written: string | undefined;
    try {
        written = call();
    } catch (thrown) {
        error = thrown;
    }
    expect(written).toBeUndefined();
    expect(error).toBeInstanceOf(WorksYamlNotWritableError);
    return error as WorksYamlNotWritableError;
}

const written = vectors.rows.filter((row) => row.refused === undefined);
const refused = vectors.rows.filter((row) => row.refused !== undefined);

describe('the shared write-back vectors (patch.json)', () => {
    it('holds every row and document', () => {
        expect(vectors.rows).toHaveLength(239);
        expect(written).toHaveLength(234);
        expect(refused).toHaveLength(5);
        expect(Object.keys(vectors.documents).sort()).toEqual([
            'shapes',
            'shapes-bom',
            'shapes-crlf',
            'shapes-indent4',
            'shapes-markers',
        ]);
    });

    // The documents state `appSpecVersion: 2`: with the switch on, nothing but a splice may write them, so every row
    // is written by the splice alone; with it off they are read as today and must give the same bytes.
    describe.each([
        ['the switch on (version 2: splice only)', true],
        ['the switch off', false],
    ])('%s', (_name, appSpecV2) => {
        it.each(
            written.map((row) => [
                `${String(vectors.rows.indexOf(row)).padStart(3, '0')} ${row.document}: ${row.note}`,
                row,
            ]),
        )('%s', (_label, row) => {
            const text = vectors.documents[row.document];
            expect(write(text, row.path, row.value, appSpecV2)).toBe(row.written);
        });

        it.each(
            refused.map((row) => [
                `${String(vectors.rows.indexOf(row)).padStart(3, '0')} ${row.document}: ${row.note}`,
                row,
            ]),
        )('%s is refused with its reason, the text untouched', (_label, row) => {
            const text = vectors.documents[row.document];
            const before = `${text}`;
            const error = refusalOf(() => write(text, row.path, row.value, appSpecV2));
            expect(error.reason).toBe(row.refused);
            expect(error.path).toEqual(row.path);
            expect(error.value).toEqual(row.value);
            expect(text).toBe(before);
        });
    });
});

describe('a change through a YAML alias (aliased_value)', () => {
    const text = vectors.documents['shapes'];

    it.each([
        ['a value the alias stands for', ['spec', 'x-copy', 'retries'], 4],
        ['a new key under the alias', ['spec', 'x-copy', 'other'], 1],
        ['a removed key under the alias', ['spec', 'x-copy', 'retries'], undefined],
    ])('is refused for %s, naming the change', (_name, path, value) => {
        const error = refusalOf(() => write(text, path, value));
        expect(WORKS_YAML_ALIASED_VALUE).toBe('aliased_value');
        expect(error.reason).toBe(WORKS_YAML_ALIASED_VALUE);
        expect(error.path).toEqual(path);
        expect(error.value).toEqual(value);
    });

    it('is refused through an alias that is a list item', () => {
        const list = 'a: &a { b: 1 }\nl:\n  - *a\n';
        expect(refusalOf(() => write(list, ['l', 0, 'b'], 2)).reason).toBe(
            WORKS_YAML_ALIASED_VALUE,
        );
    });

    it('still writes a change of the value under the anchor (every alias reads it)', () => {
        const out = write(text, ['spec', 'x-defaults', 'retries'], 5);
        expect(out).toBe(text.replace('    retries: 3\n', '    retries: 5\n'));
    });

    it('still replaces the alias itself', () => {
        const out = write(text, ['spec', 'x-copy'], 'plain');
        expect(out).toBe(text.replace('x-copy: *defaults', 'x-copy: plain'));
    });
});

describe('a change only writing the file anew could make (not_spliceable)', () => {
    const v1 = 'name: n\nspec:\n  x-a:\n    only: 1   # the one key\n  x-b: 2\n';
    const v2 =
        'name: n\nspec:\n  appSpecVersion: 2\n  x-a:\n    only: 1   # the one key\n  x-b: 2\n';

    it('in version 1, keeps the Document fallback of today: the change is written, the comments kept', () => {
        const out = write(v1, ['spec', 'x-a', 'only'], undefined);
        expect(parseWorksYaml(out)).toEqual({ name: 'n', spec: { 'x-a': {}, 'x-b': 2 } });
        expect(write(v2, ['spec', 'x-a', 'only'], undefined, false)).toContain('appSpecVersion: 2');
    });

    it('in version 2, refuses what reaches the Document fallback, and the text is left as it was', () => {
        expect(WORKS_YAML_NOT_SPLICEABLE).toBe('not_spliceable');
        const error = refusalOf(() => write(v2, ['spec', 'x-a', 'only'], undefined, true));
        expect(error.reason).toBe(WORKS_YAML_NOT_SPLICEABLE);
        expect(error.path).toEqual(['spec', 'x-a', 'only']);
        expect(error.value).toBeUndefined();
    });

    it('reads the version as the gate does: a statement that is no version is version 2 with the switch on', () => {
        const stated = v2.replace('appSpecVersion: 2', 'appSpecVersion: "2"');
        expect(
            refusalOf(() => write(stated, ['spec', 'x-a', 'only'], undefined, true)).reason,
        ).toBe(WORKS_YAML_NOT_SPLICEABLE);
        // No statement at all is version 1, the switch on or off.
        expect(parseWorksYaml(write(v1, ['spec', 'x-a', 'only'], undefined, true))).toEqual({
            name: 'n',
            spec: { 'x-a': {}, 'x-b': 2 },
        });
    });

    it('in version 2, never splices a document with a prototype-polluting key', () => {
        const polluted = `${v2}  __proto__:\n    polluted: true\n`;
        expect(refusalOf(() => write(polluted, ['spec', 'x-b'], 3, true)).reason).toBe(
            WORKS_YAML_NOT_SPLICEABLE,
        );
    });

    it.each([
        ['a key under a list item that is text', 'a:\n  - one\n', ['a', 0, 'b'], 1],
        ['an index past the end of a list', 'a:\n  - one\n', ['a', 3], 'x'],
    ])(
        'refuses %s in every version: the file is never written anew',
        (_name, text, path, value) => {
            for (const appSpecV2 of [false, true]) {
                const error = refusalOf(() => write(text, path, value, appSpecV2));
                expect(error.reason).toBe(WORKS_YAML_NOT_SPLICEABLE);
                expect(error.path).toEqual(path);
                expect(error.value).toEqual(value);
            }
        },
    );

    it('refuses a text that does not parse, in every version', () => {
        for (const appSpecV2 of [false, true]) {
            const error = refusalOf(() =>
                patchWorksYamlText(
                    'just: [unclosed',
                    [{ path: ['spec', 'x'], value: 1 }],
                    {},
                    { appSpecV2 },
                ),
            );
            expect(error.reason).toBe(WORKS_YAML_NOT_SPLICEABLE);
            expect(error.path).toEqual(['spec', 'x']);
            expect(error.value).toBe(1);
        }
    });

    it('names the change whose splice failed when there are several', () => {
        const error = refusalOf(() =>
            patchWorksYamlText(
                v2,
                [
                    { path: ['spec', 'x-b'], value: 3 },
                    { path: ['spec', 'x-a', 'only'], value: undefined },
                ],
                { name: 'n', spec: { appSpecVersion: 2, 'x-a': {}, 'x-b': 3 } },
                { appSpecV2: true },
            ),
        );
        expect(error.path).toEqual(['spec', 'x-a', 'only']);
    });
});

/** Every byte before and after the node that changed is kept. */
function expectOnly(text: string, written: string, before: string, after: string): void {
    expect(written).toBe(text.replace(before, after));
}

describe('splices inside lists and block texts', () => {
    const text = vectors.documents['shapes'];
    const crlf = vectors.documents['shapes-crlf'];
    const indent4 = vectors.documents['shapes-indent4'];

    it('changes a value in a flow list inside a list', () => {
        expectOnly(
            text,
            write(text, ['spec', 'needs', 0, 'engines', 1], 'mysql'),
            '[sqlite, postgres]',
            '[sqlite, mysql]',
        );
    });

    it('changes a value of a block inside a list, digits as an index too', () => {
        expectOnly(
            text,
            write(text, ['spec', 'needs', '1', 'type'], 'sql'),
            'type: files',
            'type: sql',
        );
    });

    it('changes the first key of a block inside a list, keeping its comment', () => {
        expectOnly(
            text,
            write(text, ['spec', 'needs', 1, 'name'], 'files'),
            '- name: uploads   # files of people',
            '- name: files   # files of people',
        );
    });

    it('keeps the comment after a value in a list', () => {
        expectOnly(
            text,
            write(text, ['spec', 'access', 'roles', 0, 'description'], 'May read'),
            'description: May change every note # a role',
            'description: May read # a role',
        );
    });

    it('writes a literal block text as a literal block text', () => {
        expectOnly(
            text,
            write(text, ['spec', 'env', 0, 'value'], 'Hi,\nthere\n'),
            '|\n        Hello,\n        world\n',
            '|\n        Hi,\n        there\n',
        );
    });

    it('writes a folded block text as a folded one, with the chomping of the value', () => {
        expectOnly(
            text,
            write(text, ['spec', 'env', 1, 'value'], 'other'),
            '>-\n        folded\n        text\n',
            '>-\n        other\n',
        );
        expectOnly(
            text,
            write(text, ['spec', 'env', 1, 'value'], 'one\ntwo\n'),
            '>-\n        folded\n        text\n',
            '|\n        one\n        two\n',
        );
    });

    it('keeps CRLF and four-space indentation in a block text', () => {
        expectOnly(
            crlf,
            write(crlf, ['spec', 'env', 0, 'value'], 'Hi\n'),
            '|\r\n        Hello,\r\n        world\r\n',
            '|\r\n        Hi\r\n',
        );
        expect(parseWorksYaml(write(indent4, ['spec', 'env', 0, 'value'], 'Hi\n'))).toMatchObject({
            spec: { env: [{ value: 'Hi\n' }, { value: 'folded text' }] },
        });
    });

    it('adds a key to a flow mapping inside a list, the other pairs untouched', () => {
        expectOnly(
            text,
            write(text, ['spec', 'needs', 0, 'x-new'], 1),
            'migrations: { dir: migrations } }',
            'migrations: { dir: migrations }, x-new: 1 }',
        );
    });

    it('adds a list entry after the last one', () => {
        expectOnly(
            text,
            write(text, ['spec', 'needs', 2], { name: 'cache', type: 'cache' }),
            '      x-note: keep\n',
            '      x-note: keep\n    - name: cache\n      type: cache\n',
        );
        expectOnly(
            indent4,
            write(indent4, ['spec', 'needs', 2], { name: 'cache', type: 'cache' }),
            '            x-note: keep\n',
            '            x-note: keep\n        -   name: cache\n            type: cache\n',
        );
        expectOnly(
            crlf,
            write(crlf, ['spec', 'needs', 2], 'cache'),
            '      x-note: keep\r\n',
            '      x-note: keep\r\n    - cache\r\n',
        );
    });

    it('adds and removes an item of a flow list', () => {
        expectOnly(
            text,
            write(text, ['spec', 'needs', 0, 'engines', 2], 'mysql'),
            '[sqlite, postgres]',
            '[sqlite, postgres, mysql]',
        );
        expectOnly(
            text,
            write(text, ['spec', 'needs', 0, 'engines', 0], undefined),
            '[sqlite, postgres]',
            '[postgres]',
        );
    });

    it('removes a list entry with the comment lines above it', () => {
        const list = 'a:\n  - one\n  # about two\n  - two # second\n  - three\n';
        expect(write(list, ['a', 1], undefined)).toBe('a:\n  - one\n  - three\n');
    });

    it('removes the first key of a block inside a list', () => {
        const list = 'a:\n  - name: x   # the name\n    type: y\n';
        expect(write(list, ['a', 0, 'name'], undefined)).toBe('a:\n  - type: y\n');
    });

    it('sets a block list item by item, so the comments of the items that stay are kept', () => {
        const list = 'a:\n  - one   # first\n  - two   # second\n  - three\n';
        expect(write(list, ['a'], ['one', 'TWO'])).toBe(
            'a:\n  - one   # first\n  - TWO   # second\n',
        );
    });

    it('writes a text with a line break in a single-quoted place in double quotes', () => {
        expectOnly(
            text,
            write(text, ['spec', 'title'], 'two\nlines'),
            "title: 'Notes for teams'",
            'title: "two\\nlines"',
        );
    });

    it('quotes a text with a comma in a flow mapping', () => {
        expectOnly(
            text,
            write(text, ['spec', 'display', 'name'], 'a, b'),
            'name: Notes,',
            'name: "a, b",',
        );
    });
});
