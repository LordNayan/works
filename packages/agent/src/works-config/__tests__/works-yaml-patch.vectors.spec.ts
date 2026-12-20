import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseWorksYaml } from '../works-yaml';
import {
    patchWorksYamlText,
    WORKS_YAML_ALIASED_VALUE,
    WorksYamlAliasedValueError,
    type WorksYamlPathSegment,
} from '../works-yaml-patch';

/**
 * The round trip of APW-18 (S1 §8, spike 4): read, change one value, write, and every byte outside the changed node
 * stays. `works-yaml-patch.vectors.json` holds the 234 splice vectors of spike 4: five forms of one document with
 * comments everywhere (plain, CRLF, four-space indentation, byte order mark, `---`/`...` markers), each row a change and
 * the exact text written. The copy in the shared rules (`spec/app-spec/vectors/patch.json`) replaces this file at the
 * next pin.
 */

interface VectorRow {
    readonly document: string;
    readonly note: string;
    readonly path: readonly string[];
    readonly value: unknown;
    readonly remove: boolean;
    readonly written: string;
}

const vectors = JSON.parse(
    readFileSync(join(__dirname, 'works-yaml-patch.vectors.json'), 'utf8'),
) as { documents: Record<string, string>; rows: VectorRow[] };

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

function write(text: string, path: readonly WorksYamlPathSegment[], value: unknown): string {
    return patchWorksYamlText(text, [{ path, value }], setIn(parseWorksYaml(text), path, value));
}

describe('the splice vectors of spike 4', () => {
    it('holds every row and document', () => {
        expect(vectors.rows).toHaveLength(234);
        expect(Object.keys(vectors.documents).sort()).toEqual([
            'shapes',
            'shapes-bom',
            'shapes-crlf',
            'shapes-indent4',
            'shapes-markers',
        ]);
    });

    it.each(
        vectors.rows.map((row, index) => [
            `${String(index).padStart(3, '0')} ${row.document}: ${row.note}`,
            row,
        ]),
    )('%s', (_name, row) => {
        const text = vectors.documents[row.document];
        expect(write(text, row.path, row.remove ? undefined : row.value)).toBe(row.written);
    });
});

describe('a change through a YAML alias (aliased_value)', () => {
    const text = vectors.documents['shapes'];

    it.each([
        ['a value the alias stands for', ['spec', 'x-copy', 'retries'], 4],
        ['a new key under the alias', ['spec', 'x-copy', 'other'], 1],
        ['a removed key under the alias', ['spec', 'x-copy', 'retries'], undefined],
    ])('is refused for %s, and the text is left as it is', (_name, path, value) => {
        let error: unknown;
        try {
            write(text, path, value);
        } catch (thrown) {
            error = thrown;
        }
        expect(error).toBeInstanceOf(WorksYamlAliasedValueError);
        expect((error as WorksYamlAliasedValueError).code).toBe(WORKS_YAML_ALIASED_VALUE);
        expect(WORKS_YAML_ALIASED_VALUE).toBe('aliased_value');
        expect((error as WorksYamlAliasedValueError).path).toEqual(path);
    });

    it('is refused through an alias that is a list item', () => {
        const list = 'a: &a { b: 1 }\nl:\n  - *a\n';
        expect(() => write(list, ['l', 0, 'b'], 2)).toThrow(WorksYamlAliasedValueError);
    });

    it('is refused in every form of the document', () => {
        for (const form of Object.values(vectors.documents)) {
            expect(() => write(form, ['spec', 'x-copy', 'retries'], 4)).toThrow(
                WorksYamlAliasedValueError,
            );
        }
    });

    it('still writes a change of the value under the anchor (every alias reads it)', () => {
        const written = write(text, ['spec', 'x-defaults', 'retries'], 5);
        expect(written).toBe(text.replace('    retries: 3\n', '    retries: 5\n'));
    });

    it('still replaces the alias itself', () => {
        const written = write(text, ['spec', 'x-copy'], 'plain');
        expect(written).toBe(text.replace('x-copy: *defaults', 'x-copy: plain'));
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
