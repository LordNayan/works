import { parse } from 'yaml';
import { patchWorksYamlText, WorksYamlNotWritableError } from '../works-yaml-patch';

/**
 * `patchWorksYamlText` — the App Blueprint apply's writer: the platform-owned fields
 * change, every other byte of the Blueprint's text stays (comments, flow collections,
 * folded plain scalars, blank lines).
 */

const SHA = '128208915eceedb0fe66b95750a2e339cb0b759c';

/** The shape of `ever-works/ever-gauzy-template`'s `.works/works.yml`, trimmed. */
const BLUEPRINT = [
    '# App Blueprint — header comment that must survive.',
    '',
    'version: 2',
    'kind: app',
    'name: Ever Gauzy',
    '',
    'spec:',
    '  source:',
    '    relation: fork',
    '    # verified: the repository name and default branch.',
    '    upstream: { repo: ever-co/gauzy, defaultBranch: develop }',
    '    branch: develop',
    '',
    '  blueprint:',
    '    id: ever-gauzy',
    '    version: 0.1.0',
    '    repo: ever-works/ever-gauzy-template',
    "    sha: '0000000000000000000000000000000000000000' # TODO(release): stamped by the release workflow",
    '',
    '  display:',
    '    name: Ever Gauzy',
    '    protectedPaths: [LICENSE]',
    '',
    '  components:',
    '    - name: api',
    '      command:',
    '        - sh',
    '        - -c',
    '        - >-',
    '          cp -Rn /srv/a /srv/b &&',
    '          exec node main.js',
    '      probes:',
    '        readiness: { http: /api/health, periodSeconds: 10 } # checks the database',
    '',
    '  # The upstream keeps moving; follow its default branch.',
    '  upstreamSync:',
    '    enabled: true',
    '    schedule: daily',
    '',
    '  upstreamPullRequests: { enabled: true, base: develop }',
    '',
].join('\n');

function expectedOf(text: string, mutate: (doc: Record<string, any>) => void): unknown {
    const doc = parse(text) as Record<string, any>;
    mutate(doc);
    return doc;
}

/** The lines of `after` that are not lines of `before`, in order. */
function changedLines(before: string, after: string): string[] {
    const kept = new Set(before.split('\n'));
    return after.split('\n').filter((line) => !kept.has(line));
}

describe('patchWorksYamlText', () => {
    it('stamps spec.blueprint.sha in place, keeping its quotes, its comment and every other line', () => {
        const expected = expectedOf(BLUEPRINT, (doc) => {
            doc.spec.blueprint.sha = SHA;
        });
        const out = patchWorksYamlText(
            BLUEPRINT,
            [{ path: ['spec', 'blueprint', 'sha'], value: SHA }],
            expected,
        );

        expect(parse(out)).toEqual(expected);
        expect(changedLines(BLUEPRINT, out)).toEqual([
            `    sha: '${SHA}' # TODO(release): stamped by the release workflow`,
        ]);
        expect(out.split('\n')).toHaveLength(BLUEPRINT.split('\n').length);
        expect(out).toContain('# verified: the repository name and default branch.');
        expect(out).toContain('    protectedPaths: [LICENSE]');
        expect(out).toContain('          cp -Rn /srv/a /srv/b &&\n          exec node main.js');
    });

    it('leaves a source block that already says the same thing byte-identical', () => {
        const source = {
            relation: 'fork',
            upstream: { repo: 'ever-co/gauzy', defaultBranch: 'develop' },
            branch: 'develop',
        };
        const out = patchWorksYamlText(
            BLUEPRINT,
            [
                { path: ['version'], value: 2 },
                { path: ['kind'], value: 'app' },
                { path: ['spec', 'source'], value: source },
            ],
            expectedOf(BLUEPRINT, (doc) => {
                doc.spec.source = source;
            }),
        );
        expect(out).toBe(BLUEPRINT);
    });

    it("rewrites a source block field by field for a Link: the relation, no upstream (and its comment), the Work's branch", () => {
        const source = { relation: 'link', branch: 'main' };
        const expected = expectedOf(BLUEPRINT, (doc) => {
            doc.spec.source = source;
        });
        const out = patchWorksYamlText(
            BLUEPRINT,
            [{ path: ['spec', 'source'], value: source }],
            expected,
        );

        expect(parse(out)).toEqual(expected);
        expect(out).toContain('  source:\n    relation: link\n    branch: main\n\n  blueprint:');
        expect(out).not.toContain('# verified: the repository name and default branch.');
        expect(out.startsWith('# App Blueprint — header comment that must survive.\n')).toBe(true);
    });

    it('re-renders only the flow mapping a fork upstream lives in when it differs', () => {
        const source = {
            relation: 'fork',
            upstream: { repo: 'member/gauzy' },
            branch: 'develop',
        };
        const expected = expectedOf(BLUEPRINT, (doc) => {
            doc.spec.source = source;
        });
        const out = patchWorksYamlText(
            BLUEPRINT,
            [{ path: ['spec', 'source'], value: source }],
            expected,
        );
        expect(parse(out)).toEqual(expected);
        expect(changedLines(BLUEPRINT, out)).toEqual(['    upstream: { repo: member/gauzy }']);
    });

    it('adds a missing source block at the indentation of its siblings', () => {
        const text = BLUEPRINT.replace(/  source:\n[\s\S]*?    branch: develop\n\n/, '');
        const source = { relation: 'link', branch: 'main' };
        const expected = expectedOf(text, (doc) => {
            doc.spec.source = source;
        });
        const out = patchWorksYamlText(
            text,
            [{ path: ['spec', 'source'], value: source }],
            expected,
        );
        expect(parse(out)).toEqual(expected);
        expect(out).toContain(
            '  upstreamPullRequests: { enabled: true, base: develop }\n  source:\n    relation: link\n    branch: main\n',
        );
    });

    it('applies the Link adaptations: drops upstreamSync with its comment, turns upstream pull requests off', () => {
        const expected = expectedOf(BLUEPRINT, (doc) => {
            delete doc.spec.upstreamSync;
            doc.spec.upstreamPullRequests.enabled = false;
        });
        const out = patchWorksYamlText(
            BLUEPRINT,
            [
                { path: ['spec', 'upstreamSync'], value: undefined },
                { path: ['spec', 'upstreamPullRequests', 'enabled'], value: false },
            ],
            expected,
        );
        expect(parse(out)).toEqual(expected);
        expect(out).not.toContain('upstreamSync');
        expect(out).not.toContain('# The upstream keeps moving');
        expect(changedLines(BLUEPRINT, out)).toEqual([
            '  upstreamPullRequests: { enabled: false, base: develop }',
        ]);
    });

    it('never splices a document with a prototype-polluting key: in version 1 the key is dropped, comments stay', () => {
        const text = `${BLUEPRINT}  __proto__:\n    polluted: true\n`;
        const expected = expectedOf(BLUEPRINT, (doc) => {
            doc.spec.blueprint.sha = SHA;
        });
        const out = patchWorksYamlText(
            text,
            [{ path: ['spec', 'blueprint', 'sha'], value: SHA }],
            expected,
            { appSpecV2: false },
        );
        expect(out).not.toContain('__proto__');
        expect(out).toContain('# verified: the repository name and default branch.');
        expect(parse(out)).toEqual(expected);
    });

    it('never writes a text it cannot edit anew: the change is refused as not_spliceable (S1 §8)', () => {
        const expected = {
            version: 2,
            kind: 'app',
            spec: { source: { relation: 'link', branch: 'main' } },
        };
        const write = () =>
            patchWorksYamlText(
                'just: [unclosed',
                [{ path: ['spec', 'source'], value: { relation: 'link', branch: 'main' } }],
                expected,
                { appSpecV2: false },
            );
        let error: unknown;
        try {
            write();
        } catch (thrown) {
            error = thrown;
        }
        expect(error).toBeInstanceOf(WorksYamlNotWritableError);
        expect((error as WorksYamlNotWritableError).reason).toBe('not_spliceable');
        expect((error as WorksYamlNotWritableError).path).toEqual(['spec', 'source']);
    });
});
