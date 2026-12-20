import {
    ACTIVITY_SUMMARY_MAX_CHARS,
    NOT_WRITABLE_HIDDEN,
    NOT_WRITABLE_VALUE_MAX_CHARS,
    notWritableDetails,
    notWritableSummary,
    notWritableValueText,
} from '../works-yaml-change-summary';
import type { WorksYamlNotWritable } from '../works-yaml-patch';

/**
 * APW-18 (S1 §8): the Activity entry of a change `.works/works.yml` could not take names it —
 * the file, the path and the value — so the person can make it by hand; a value that may
 * hold a secret is never shown.
 */

const LEAD = 'The App source could not be recorded in the Work Repository';

function change(path: WorksYamlNotWritable['path'], value: unknown): WorksYamlNotWritable {
    return { reason: 'not_spliceable', path, value };
}

describe('the summary of a change the file could not take', () => {
    it('shows a plain short value as is, with the file, the path and why', () => {
        expect(notWritableSummary(LEAD, change(['spec', 'source', 'branch'], 'main'))).toBe(
            `${LEAD}: .works/works.yml was left as it is; set spec.source.branch to main in it by hand ` +
                '(it cannot be changed without writing the file anew).',
        );
    });

    it('shows a block as compact JSON and names an alias', () => {
        const refused: WorksYamlNotWritable = {
            reason: 'aliased_value',
            path: ['spec', 'source'],
            value: { relation: 'link', branch: 'main' },
        };
        expect(notWritableSummary(LEAD, refused)).toBe(
            `${LEAD}: .works/works.yml was left as it is; set spec.source to ` +
                '{"relation":"link","branch":"main"} in it by hand (it is reached through a YAML alias).',
        );
    });

    it('names a removal, list indexes joined with dots', () => {
        expect(notWritableSummary(LEAD, change(['spec', 'needs', 0, 'x'], undefined))).toBe(
            `${LEAD}: .works/works.yml was left as it is; remove spec.needs.0.x from it by hand ` +
                '(it cannot be changed without writing the file anew).',
        );
    });

    it('shows a number, a boolean, an empty text and a text with a line break as the file holds them', () => {
        expect(notWritableValueText(change(['spec', 'x'], 3))).toBe('3');
        expect(notWritableValueText(change(['spec', 'x'], false))).toBe('false');
        expect(notWritableValueText(change(['spec', 'x'], ''))).toBe('""');
        expect(notWritableValueText(change(['spec', 'x'], 'two\nlines'))).toBe('"two\\nlines"');
    });

    it('shows a commit sha: it is not a secret', () => {
        const sha = '55de074b7f0000000000000000000000000000aa';
        expect(notWritableValueText(change(['spec', 'blueprint', 'sha'], sha))).toBe(sha);
    });

    it('cuts a long value to 200 characters ending with "…", and the details keep all of it', () => {
        const long = 'a'.repeat(300);
        const text = notWritableValueText(change(['spec', 'x'], long));
        expect(NOT_WRITABLE_VALUE_MAX_CHARS).toBe(200);
        expect(Array.from(text)).toHaveLength(200);
        expect(text.endsWith('…')).toBe(true);
        expect(text.startsWith('a'.repeat(199))).toBe(true);
        expect(notWritableDetails(change(['spec', 'x'], long))).toEqual({
            reason: 'not_spliceable',
            path: ['spec', 'x'],
            value: long,
        });
    });

    it('never cuts a character in two', () => {
        const text = notWritableValueText(change(['spec', 'x'], '😀'.repeat(250)));
        expect(Array.from(text)).toHaveLength(200);
        expect(text).toBe(`${'😀'.repeat(199)}…`);
    });

    it('is never longer than the summary column', () => {
        const path = Array.from({ length: 80 }, (_, index) => `step${index}`);
        const summary = notWritableSummary(LEAD, change(path, 'x'.repeat(300)));
        expect(ACTIVITY_SUMMARY_MAX_CHARS).toBe(500);
        expect(Array.from(summary).length).toBeLessThanOrEqual(500);
        expect(summary.endsWith('…')).toBe(true);
    });
});

describe('a value that may hold a secret is shown as (hidden)', () => {
    const hidden = (refused: WorksYamlNotWritable): void => {
        expect(notWritableValueText(refused)).toBe(NOT_WRITABLE_HIDDEN);
        const summary = notWritableSummary(LEAD, refused);
        expect(summary).toContain(`to ${NOT_WRITABLE_HIDDEN} in it by hand`);
        expect(notWritableDetails(refused)).toEqual({
            reason: refused.reason,
            path: [...refused.path],
            valueHidden: true,
        });
    };

    it.each([
        ['a user and password', 'https://deploy:hunter2-pass@git.example.com/org/repo.git'],
        ['a token alone', 'https://tokenvalue123@git.example.com/org/repo.git'],
    ])('a URL carrying credentials: %s', (_name, url) => {
        hidden(change(['spec', 'source', 'upstream', 'url'], url));
    });

    it.each([
        ['token', 'https://example.com/hook?token=abc123'],
        ['access_token', 'https://example.com/hook?page=2&access_token=abc123'],
        ['key', 'https://example.com/maps?key=abc123'],
        ['sig', 'https://files.example.com/a.zip?sig=abc123&se=2030'],
        ['signature', 'https://files.example.com/a.zip?X-Amz-Signature=abc123'],
    ])('a URL with a token-like query (%s)', (_name, url) => {
        hidden(change(['spec', 'display', 'url'], url));
    });

    it('a URL with a plain query is shown', () => {
        expect(
            notWritableValueText(change(['spec', 'display', 'url'], 'https://example.com/?page=2')),
        ).toBe('https://example.com/?page=2');
    });

    it.each([
        ['an environment value', ['spec', 'env', 'DATABASE_URL']],
        ['an environment of a stage', ['spec', 'environments', 'stage', 'env', 0, 'value']],
        ['a secret', ['spec', 'secrets', 'stripe']],
        ['a build argument', ['spec', 'build', 'args', 0, 'value']],
        ['a key whose name says secret', ['spec', 'x-webhook', 'signingKey']],
    ])('a value under a secret-bearing path: %s', (_name, path) => {
        hidden(change(path as WorksYamlNotWritable['path'], 'plain-looking'));
    });

    it('a block holding a key whose name says secret', () => {
        hidden(change(['spec', 'x-service'], { url: 'https://example.com', apiKey: 'abc' }));
    });

    it('a value the shared secret scan flags', () => {
        // Built here so no key-shaped literal sits in the source.
        const awsKey = `AKIA${'Q'.repeat(16)}`;
        hidden(change(['spec', 'display', 'summary'], `see ${awsKey}`));
        hidden(change(['spec', 'x-list'], ['ok', `ghp_${'a'.repeat(36)}`]));
    });

    it('a removal names no value, so nothing is hidden', () => {
        expect(notWritableDetails(change(['spec', 'env', 'X'], undefined))).toEqual({
            reason: 'not_spliceable',
            path: ['spec', 'env', 'X'],
        });
    });
});
