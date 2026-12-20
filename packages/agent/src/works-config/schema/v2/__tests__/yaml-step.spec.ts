/**
 * The YAML step of S1 §1 for a file of version 2 and newer (APW-18, decided by the lead on 2026-12-20 from spike 4).
 *
 * Every case is read twice: as a version 2 file with the switch on, where the step refuses it, and as a version 1
 * file, which reads exactly as today (the same result as with the switch off).
 */
import { parseDocument } from 'yaml';

import { validateAppSpecDocument, validateAppSpecObject } from '../../app-spec.validate';
import {
    APP_SPEC_V2_YAML_MAX_ALIAS_NODES,
    APP_SPEC_V2_YAML_MAX_DEPTH,
    appSpecV2YamlValueOf,
} from '../app-spec-v2.yaml-step';

const SPEC_V2 = 'spec:\n  appSpecVersion: 2\n  runtime:\n    form: container\n';
const SPEC_V1 =
    'spec:\n  appSpecVersion: 1\n  components:\n    - name: web\n      role: web\n      port: 3000\n';

/** A version 2 file: `before` comes first in the text (directives), `after` follows the `spec` block at the root. */
function v2(after = '', before = ''): string {
    return `${before}kind: app\nname: notes\n${SPEC_V2}${after}`;
}

function v1(after = '', before = ''): string {
    return `${before}kind: app\nname: notes\n${SPEC_V1}${after}`;
}

function read(text: string) {
    return validateAppSpecDocument(text, { appSpecV2: true, mode: 'blueprint' });
}

function today(text: string) {
    return validateAppSpecDocument(text, { appSpecV2: false, mode: 'blueprint' });
}

/** The one problem of a file the step refused, as data. */
function refusalOf(text: string) {
    const result = read(text);
    expect(result.status).toBe('invalid');
    expect(result.rulesRan).toBe(false);
    expect(result.spec).toBeNull();
    expect(result.appSpecVersion).toBe(2);
    expect(result.issues).toHaveLength(1);
    expect(result.appSpecV2?.issues.map((issue) => issue.code)).toEqual([result.issues[0].code]);
    expect(result.appSpecV2?.document).toBeNull();
    const [issue] = result.issues;
    return { code: issue.code, pointer: issue.pointer, params: issue.params ?? {} };
}

/** A version 2 file the step lets through: the version 2 reader read it. */
function expectRead(text: string): void {
    const result = read(text);
    expect(result.appSpecV2).toBeDefined();
    expect(result.rulesRan).toBe(true);
    const codes = result.issues.map((issue) => issue.code);
    for (const code of ['yaml_syntax', 'yaml_alias_limit', 'duplicate_key', 'out_of_range']) {
        expect(codes).not.toContain(code);
    }
}

/** A version 1 file reads as today: the switch changes nothing. */
function expectToday(text: string) {
    const result = read(text);
    expect(result).toEqual(today(text));
    expect(result.appSpecV2).toBeUndefined();
    return result;
}

const codesOf = (result: { issues: readonly { code: string }[] }) =>
    result.issues.map((issue) => issue.code);

describe('the version 2 YAML step (S1 §1)', () => {
    it('reads the base files', () => {
        expectRead(v2());
        expect(codesOf(expectToday(v1()))).not.toContain('yaml_syntax');
    });

    describe('a directive other than %YAML 1.2', () => {
        it.each([
            ['%YAML 1.1', '%YAML 1.1\n---\n'],
            ['%TAG', '%TAG !e! tag:example.com,2000:\n---\n'],
            ['a reserved one', '%FOO bar\n---\n'],
        ])('refuses %s in version 2, reads it in version 1', (_name, before) => {
            expect(refusalOf(v2('', before))).toEqual({
                code: 'yaml_syntax',
                pointer: '',
                params: { reason: 'DIRECTIVE', line: 1, column: 1, skippedRules: 'all' },
            });
            expect(expectToday(v1('', before)).rulesRan).toBe(true);
        });

        it('reads %YAML 1.2', () => {
            expectRead(v2('', '%YAML 1.2\n---\n'));
        });

        it('honours %YAML 1.1 in version 1 as today (yes is true)', () => {
            const text = v1('x-flag: yes\n', '%YAML 1.1\n---\n');
            expect(expectToday(text).rulesRan).toBe(true);
            expect((parseDocument(text).toJS() as Record<string, unknown>)['x-flag']).toBe(true);
        });
    });

    describe('any tag', () => {
        it.each([
            ['a scalar', 'x-t: !!str 3\n'],
            ['a key', 'x-t:\n  !!str a: 1\n'],
            ['a block', 'x-t: !!map\n  a: 1\n'],
            ['a list', 'x-t: !!seq [1]\n'],
            ['a local tag', 'x-t: !thing 1\n'],
            ['a merge key', 'x-a: &a { b: 1 }\nx-t:\n  !!merge <<: *a\n'],
        ])(
            'refuses a tag on %s in version 2 at its place, reads it in version 1',
            (_name, after) => {
                // A tag on a value is at the value; a tag on a key at the block that holds the key.
                expect(refusalOf(v2(after))).toMatchObject({
                    code: 'yaml_syntax',
                    pointer: '/x-t',
                    params: { reason: 'TAG' },
                });
                expect(codesOf(expectToday(v1(after)))).not.toContain('yaml_syntax');
            },
        );
    });

    it('refuses more than one document in both versions (today refuses it too)', () => {
        expect(refusalOf2(v2('---\nx: 1\n'))).toBe('yaml_syntax');
        expect(codesOf(expectToday(v1('---\nx: 1\n')))).toEqual(['yaml_syntax']);
    });

    describe('a carriage return alone as a line end', () => {
        it.each([
            ['in a quoted text', 'x-t: "a\rb"\n'],
            ['at the end of the file', 'x-t: a\r'],
            ['in a block text', 'x-t: |\n  a\r  b\n'],
        ])('is refused %s in version 2, read in version 1', (_name, after) => {
            expect(refusalOf(v2(after))).toMatchObject({
                code: 'yaml_syntax',
                params: { reason: 'LONE_CARRIAGE_RETURN' },
            });
            expect(codesOf(expectToday(v1(after)))).not.toContain('yaml_syntax');
        });

        it('reads CRLF line ends', () => {
            expectRead(v2('x-t: a\n').replaceAll('\n', '\r\n'));
        });
    });

    describe('an escape that is not a whole character', () => {
        it.each([
            ['a high surrogate', 'x-t: "\\ud800"\n'],
            ['a low surrogate', 'x-t: "\\udc00 x"\n'],
            ['a long escape of a surrogate', 'x-t: "\\U0000D800"\n'],
            ['in a key', 'x-t:\n  "\\ud800": 1\n'],
        ])('refuses %s in version 2 at its place, reads it in version 1', (_name, after) => {
            expect(refusalOf(v2(after))).toMatchObject({
                code: 'yaml_syntax',
                pointer: '/x-t',
                params: { reason: 'LONE_SURROGATE' },
            });
            expect(codesOf(expectToday(v1(after)))).not.toContain('yaml_syntax');
        });

        it('reads a pair of surrogates, which is one character', () => {
            expectRead(v2('x-t: "\\ud83d\\ude00"\n'));
        });
    });

    describe('a key that is not text', () => {
        it.each([
            ['a number', 'x-t:\n  1: a\n', '/x-t'],
            ['true', 'x-t:\n  true: a\n', '/x-t'],
            ['null', 'x-t:\n  null: a\n', '/x-t'],
            ['empty', 'x-t:\n  : a\n', '/x-t'],
            ['a list', 'x-t:\n  ? [a]\n  : b\n', '/x-t'],
            ['a number at the root', '1: a\n', ''],
            ['a number inside spec', '', '/spec'],
        ])('refuses %s at the block that holds it in version 2', (name, after, pointer) => {
            const text =
                name === 'a number inside spec'
                    ? v2().replace('  runtime:', '  2: two\n  runtime:')
                    : v2(after);
            expect(refusalOf(text)).toEqual({
                code: 'invalid_type',
                pointer,
                params: { expected: 'string', skippedRules: 'all' },
            });
            const old =
                name === 'a number inside spec'
                    ? v1().replace('  components:', '  2: two\n  components:')
                    : v1(after);
            expectToday(old);
        });

        it('reads quoted keys and << as a plain key', () => {
            expectRead(v2('x-t:\n  "1": a\n  <<: b\n'));
        });
    });

    describe('a number that is not finite or beyond ±(2^53 - 1)', () => {
        it.each([
            ['.inf', '.inf'],
            ['-.inf', '-.inf'],
            ['.nan', '.nan'],
            ['1e400', '1e400'],
            ['1e20', '1e20'],
            ['2^53', '9007199254740992'],
            ['-(2^53)', '-9007199254740992'],
            ['2^53 + 1', '9007199254740993'],
            ['2^53 in hex', '0x20000000000000'],
            ['a fraction beyond', '9007199254740992.5'],
        ])('refuses %s at its path in version 2, reads it in version 1', (_name, number) => {
            expect(refusalOf(v2(`x-t:\n  n: ${number}\n`))).toEqual({
                code: 'out_of_range',
                pointer: '/x-t/n',
                params: { key: 'n', skippedRules: 'all' },
            });
            expectToday(v1(`x-t:\n  n: ${number}\n`));
        });

        it.each([
            ['9007199254740991'],
            ['-9007199254740991'],
            ['0x1FFFFFFFFFFFFF'],
            ['1.5e3'],
            ['"1e400"'],
        ])('reads %s', (number) => {
            expectRead(v2(`x-t:\n  n: ${number}\n`));
        });

        it('refuses it in a list, at its index', () => {
            expect(refusalOf(v2('x-t: [1, .inf]\n'))).toMatchObject({
                code: 'out_of_range',
                pointer: '/x-t/1',
            });
        });
    });

    describe('a key that is there twice', () => {
        it('is fatal in version 2, and named itself: the path of the second key', () => {
            expect(refusalOf(v2('x-t:\n  a: 1\n  a: 2\n'))).toEqual({
                code: 'duplicate_key',
                pointer: '/x-t/a',
                params: { key: 'a', skippedRules: 'all' },
            });
            expect(refusalOf(v2('x-t: 1\nx-t: 2\n'))).toMatchObject({
                code: 'duplicate_key',
                pointer: '/x-t',
            });
            expect(
                refusalOf(v2().replace('  runtime:', '  runtime: {}\n  runtime:')),
            ).toMatchObject({
                code: 'duplicate_key',
                pointer: '/spec/runtime',
                params: { key: 'runtime' },
            });
        });

        it('takes a key that is not text before a later duplicate of it (1 and "1")', () => {
            expect(refusalOf(v2('x-t:\n  1: a\n  "1": b\n'))).toMatchObject({
                code: 'invalid_type',
                pointer: '/x-t',
            });
        });

        it('is not fatal in version 1, as today', () => {
            const result = expectToday(v1('x-t:\n  a: 1\n  a: 2\n'));
            expect(result.rulesRan).toBe(true);
            expect(codesOf(result)).toContain('duplicate_key');
        });
    });

    it('refuses a file of more than 256 KiB in both versions, as today', () => {
        const filler = `x-fill: "${'a'.repeat(262_144)}"\n`;
        expect(refusalOf2(v2(filler))).toBe('file_too_large');
        expect(codesOf(expectToday(v1(filler)))).toEqual(['file_too_large']);
    });

    describe('aliases: at most 100 alias nodes and 10,000 nodes made by them', () => {
        const aliases = (count: number, name = 'a') =>
            Array.from({ length: count }, () => `*${name}`).join(', ');

        it('reads 100 alias nodes in version 2; today refuses them, and version 1 keeps that', () => {
            const after = `x-a: &a 1\nx-l: [${aliases(100)}]\n`;
            expectRead(v2(after));
            expect(codesOf(expectToday(v1(after)))).toEqual(['yaml_alias_limit']);
        });

        it('refuses the 101st alias node in version 2, where it stands', () => {
            expect(refusalOf(v2(`x-a: &a 1\nx-l: [${aliases(101)}]\n`))).toEqual({
                code: 'yaml_alias_limit',
                pointer: '/x-l/100',
                params: { max: 100, skippedRules: 'all' },
            });
        });

        it('reads 99 alias nodes in version 1, as today', () => {
            const result = expectToday(v1(`x-a: &a 1\nx-l: [${aliases(99)}]\n`));
            expect(codesOf(result)).not.toContain('yaml_alias_limit');
        });

        // An anchored list of 99 numbers is 100 nodes; 100 aliases of it make exactly 10,000.
        const list = (items: number) => `[${Array.from({ length: items }, () => '1').join(', ')}]`;

        it('reads exactly 10,000 nodes made by aliases', () => {
            expect(APP_SPEC_V2_YAML_MAX_ALIAS_NODES).toBe(10_000);
            expectRead(v2(`x-a: &a ${list(99)}\nx-l: [${aliases(100)}]\n`));
        });

        it('refuses 10,001 nodes at the alias that makes the last one', () => {
            const after = `x-a: &a ${list(99)}\nx-b: &b ${list(100)}\nx-l: [${aliases(99)}, *b]\n`;
            expect(refusalOf(v2(after))).toEqual({
                code: 'yaml_alias_limit',
                pointer: '/x-l/99',
                params: { max: 100, limit: 10_000, skippedRules: 'all' },
            });
            expect(read(v2(after)).issues[0].message).toBe(
                'The YAML aliases of the document make more than 10000 nodes.',
            );
        });

        it('does not count the keys of a block: a node is a block, a list or a value', () => {
            // A block of 99 pairs is 1 + 99 nodes; 100 aliases of it make exactly 10,000.
            const block = (pairs: number) =>
                `{ ${Array.from({ length: pairs }, (_, index) => `k${index}: 1`).join(', ')} }`;
            expectRead(v2(`x-a: &a ${block(99)}\nx-l: [${aliases(100)}]\n`));
            // With 100 pairs (101 nodes) the 100th alias passes 10,000.
            expect(refusalOf(v2(`x-a: &a ${block(100)}\nx-l: [${aliases(100)}]\n`))).toMatchObject({
                code: 'yaml_alias_limit',
                pointer: '/x-l/99',
            });
        });

        it('refuses an alias that names no anchor, or stands inside its own, at its place', () => {
            expect(refusalOf(v2('x-t: *nothing\n'))).toMatchObject({
                code: 'yaml_syntax',
                pointer: '/x-t',
                params: { reason: 'UNKNOWN_ALIAS' },
            });
            expect(refusalOf(v2('x-t: &s\n  a: 1\n  self: *s\n'))).toMatchObject({
                code: 'yaml_syntax',
                pointer: '/x-t/self',
                params: { reason: 'RECURSIVE_ALIAS' },
            });
            // Version 1 as today: refused for the whole file.
            for (const after of ['x-t: *nothing\n', 'x-t: &s\n  a: 1\n  self: *s\n']) {
                const result = expectToday(v1(after));
                expect(result.issues.map((issue) => [issue.code, issue.pointer])).toEqual([
                    ['yaml_syntax', ''],
                ]);
            }
        });

        it('counts an alias inside the value an alias stands for, expanded', () => {
            // `&b` holds `&a` (100 nodes) twice: those two aliases make 200, and each alias of `&b` makes 201.
            const nested = `x-a: &a ${list(99)}\nx-b: &b [*a, *a]\n`;
            expectRead(v2(`${nested}x-l: [${aliases(48, 'b')}]\n`));
            expect(refusalOf(v2(`${nested}x-l: [${aliases(49, 'b')}]\n`))).toMatchObject({
                code: 'yaml_alias_limit',
                pointer: '/x-l/48',
            });
        });
    });

    describe('depth: at most 128 levels from the root', () => {
        /** `levels` blocks nested at `x-deep`: with the root, the file has `levels + 1` levels. */
        const deep = (levels: number) =>
            `x-deep: ${'{ a: '.repeat(levels)}1${' }'.repeat(levels)}\n`;

        it('reads 128 levels in version 2; version 1 refuses it at 12, as today', () => {
            expect(APP_SPEC_V2_YAML_MAX_DEPTH).toBe(128);
            expectRead(v2(deep(127)));
            const result = expectToday(v1(deep(127)));
            expect(codesOf(result)).toEqual(['out_of_range']);
            expect(result.issues[0].params).toMatchObject({ limit: 12 });
        });

        it('refuses 129 levels at the first place that is too deep', () => {
            expect(refusalOf(v2(deep(128)))).toEqual({
                code: 'out_of_range',
                pointer: `/x-deep${'/a'.repeat(127)}`,
                params: { limit: 128, depth: 129, skippedRules: 'all' },
            });
        });

        it('finds a place inside the value an alias stands for at the alias', () => {
            const after = `x-a: &a ${'{ a: '.repeat(100)}1${' }'.repeat(100)}\nx-l: ${'{ b: '.repeat(30)}*a${' }'.repeat(30)}\n`;
            const refusal = refusalOf(v2(after));
            expect(refusal.code).toBe('out_of_range');
            expect(refusal.pointer.startsWith(`/x-l${'/b'.repeat(30)}/a`)).toBe(true);
            // 1 (the root) + 30 (`b`) + 100 (`a`, by the alias) levels.
            expect(refusal.params).toMatchObject({ limit: 128, depth: 131 });
        });

        it('leaves depth 12 from spec to the shared rules in version 2', () => {
            const text = v2().replace(
                '    form: container\n',
                `    form: container\n    x-deep: ${'{ a: '.repeat(14)}1${' }'.repeat(14)}\n`,
            );
            const result = read(text);
            // Not refused whole: the shared rules ran and gave their one issue at the first place too deep.
            expect(result.rulesRan).toBe(true);
            const deep = result.issues.filter((issue) => issue.params?.['limit'] === 12);
            expect(deep).toHaveLength(1);
            expect(deep[0].pointer.startsWith('/spec/runtime/x-deep')).toBe(true);
            expect(deep[0].params?.['skippedRules']).toBeUndefined();
        });
    });

    describe('the first refusal in the order of the text counts', () => {
        it('takes a tag before a later number, and a number before a later tag', () => {
            expect(refusalOf2(v2('x-a: !!str 1\nx-b: .inf\n'))).toBe('yaml_syntax');
            expect(refusalOf2(v2('x-a: .inf\nx-b: !!str 1\n'))).toBe('out_of_range');
        });

        it('takes a refusal inside a value before a later key of its block', () => {
            expect(refusalOf(v2('x-a:\n  b: .inf\nx-a: 1\n'))).toMatchObject({
                code: 'out_of_range',
                pointer: '/x-a/b',
            });
            expect(refusalOf(v2('x-a: 1\nx-a:\n  b: .inf\n'))).toMatchObject({
                code: 'duplicate_key',
                pointer: '/x-a',
            });
        });

        it('takes the whole text first: a carriage return alone before an earlier key that is not text', () => {
            for (const after of ['x-a:\n  1: a\nx-b: "a\rb"\n', 'x-b: "a\rb"\nx-a:\n  1: a\n']) {
                expect(refusalOf(v2(after))).toMatchObject({
                    code: 'yaml_syntax',
                    pointer: '',
                    params: { reason: 'LONE_CARRIAGE_RETURN' },
                });
            }
        });

        it('takes a carriage return alone before a directive, and both before the places', () => {
            expect(refusalOf(v2('x-t: !!str 1\nx-b: "a\rb"\n', '%YAML 1.1\n---\n'))).toMatchObject({
                code: 'yaml_syntax',
                pointer: '',
                params: { reason: 'LONE_CARRIAGE_RETURN' },
            });
        });

        it('takes a directive first, as it stands first', () => {
            expect(refusalOf(v2('x-a: .inf\n', '%YAML 1.1\n---\n'))).toMatchObject({
                code: 'yaml_syntax',
                params: { reason: 'DIRECTIVE' },
            });
        });

        it('takes an alias over the limit before a later number', () => {
            const many = Array.from({ length: 101 }, () => '*a').join(', ');
            expect(refusalOf2(v2(`x-a: &a 1\nx-l: [${many}]\nx-n: .inf\n`))).toBe(
                'yaml_alias_limit',
            );
            expect(refusalOf2(v2(`x-n: .inf\nx-a: &a 1\nx-l: [${many}]\n`))).toBe('out_of_range');
        });
    });

    it('reads a version 2 file as today when the switch is off', () => {
        const text = v2('x-t: !!str 3\nx-u: 1\nx-u: 2\n');
        const result = today(text);
        expect(result.appSpecV2).toBeUndefined();
        expect(codesOf(result)).toContain('newer_version_not_effective');
        expect(codesOf(result)).toContain('duplicate_key');
        expect(codesOf(result)).not.toContain('yaml_syntax');
    });
});

describe('a statement that is not a version (S1 §1, decided by the lead on 2026-12-20)', () => {
    /** The version 1 base file, its `appSpecVersion` stated as `statement`. */
    const stating = (statement: string, after = '') =>
        v1(after).replace('  appSpecVersion: 1\n', `  appSpecVersion: ${statement}\n`);

    it.each(['"2"', '"1"', 'true', 'null', '0', '-1', '0.5', '"one"', '[2]', '{ a: 1 }'])(
        'judges appSpecVersion: %s by version 2, the switch on; it was invalid and still is',
        (statement) => {
            const before = today(stating(statement));
            expect(before.status).toBe('invalid');
            expect(before.appSpecV2).toBeUndefined();
            const after = read(stating(statement));
            expect(after.status).toBe('invalid');
            expect(after.appSpecV2).toBeDefined();
            expect(after.appSpecVersion).toBe(2);
            expect(after.rulesRan).toBe(true);
        },
    );

    it('reads such a file through the strict step', () => {
        expect(refusalOf(stating('"2"', 'x-t: !!str 3\n'))).toMatchObject({
            code: 'yaml_syntax',
            pointer: '/x-t',
        });
    });

    it('refuses nothing that is valid today: no appSpecVersion, or 1, is version 1', () => {
        const valid = (text: string) =>
            text.replace('  components:', '  build:\n    strategy: auto\n  components:');
        for (const text of [v1(), v1().replace('  appSpecVersion: 1\n', ''), stating('1.0')].map(
            valid,
        )) {
            const result = expectToday(text);
            expect(result.issues.map((issue) => [issue.code, issue.pointer])).toEqual([]);
        }
    });

    it('changes nothing with the switch off', () => {
        const text = stating('"2"', 'x-t: !!str 3\n');
        expect(validateAppSpecDocument(text, { appSpecV2: false, mode: 'blueprint' })).toEqual(
            today(text),
        );
        expect(today(text).appSpecV2).toBeUndefined();
    });
});

describe('an object handed over (validateAppSpecObject)', () => {
    /** `levels` blocks nested at `spec.x-deep`. */
    const deepSpec = (version: number, levels: number) => ({
        appSpecVersion: version,
        ...(version === 1
            ? { components: [{ name: 'web', role: 'web', port: 3000 }] }
            : { runtime: { form: 'container' } }),
        'x-deep': Array.from({ length: levels }).reduce<unknown>((inner) => ({ a: inner }), 1),
    });

    it('leaves depth to the shared rules in version 2: one issue at the first place too deep', () => {
        const result = validateAppSpecObject(deepSpec(2, 14), {
            appSpecV2: true,
            mode: 'blueprint',
        });
        expect(result.rulesRan).toBe(true);
        expect(result.appSpecV2).toBeDefined();
        const deep = result.issues.filter((issue) => issue.code === 'out_of_range');
        expect(deep).toHaveLength(1);
        expect(deep[0].params?.['skippedRules']).toBeUndefined();
    });

    it('keeps the depth check of version 1, refused whole as today', () => {
        const options = { mode: 'blueprint' as const };
        const result = validateAppSpecObject(deepSpec(1, 14), { ...options, appSpecV2: true });
        expect(result).toEqual(
            validateAppSpecObject(deepSpec(1, 14), { ...options, appSpecV2: false }),
        );
        expect(result.rulesRan).toBe(false);
        expect(result.issues.map((issue) => [issue.code, issue.params?.['limit']])).toEqual([
            ['out_of_range', 12],
        ]);
    });
});

describe('the value of a version 2 file', () => {
    it('reads -0 as 0 and << as a plain key', () => {
        const value = appSpecV2YamlValueOf(
            parseDocument('a: -0\nb: [-0.0]\nc:\n  <<: { d: 1 }\n'),
        ) as Record<string, unknown>;
        expect(Object.is(value['a'], 0)).toBe(true);
        expect(Object.is((value['b'] as number[])[0], 0)).toBe(true);
        expect(value['c']).toEqual({ '<<': { d: 1 } });
    });
});

/** The code of the one problem of a file refused whole. */
function refusalOf2(text: string): string {
    const result = read(text);
    expect(result.status).toBe('invalid');
    expect(result.rulesRan).toBe(false);
    return result.issues[0].code;
}
