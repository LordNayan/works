import * as yaml from 'yaml';
import { WorksConfigService } from '../../works-config/services/works-config.service';
import {
    APP_SOURCE_INITIALIZER_FAILURES,
    APP_SOURCE_INITIALIZER_FILE,
    APP_SOURCE_SETUP_BRANCH,
    AppSourceInitializerService,
} from '../../app-works/app-source-initializer.service';
import {
    APP_BLUEPRINT_ACTIVITY_EVENTS,
    APP_BLUEPRINT_APPLY_CODES,
    AppBlueprintApplyService,
    adaptBlueprintForRelation,
    holdsAppSpec,
    type AppBlueprintComposeResult,
} from '../app-blueprint-apply.service';
import { WorkAppSpecStateRepository } from '../../database/repositories/work-app-spec-state.repository';

/**
 * APW-03 T28 — the Blueprint apply, alone and through the ready handler.
 *
 * ACC-03-26: a fresh Fork App Work gets exactly ONE commit holding the Blueprint spec
 * and `spec.source`; a Link App Work gets a pull request and no push. GAP-02: a Link
 * drops `upstreamSync` and forces `upstreamPullRequests.enabled: false`.
 *
 * Also: the Blueprint is applied AT a commit and that sha is recorded and stamped
 * (`catalog.md` §1.3); its text — comments included — reaches the Work Repository with
 * only the platform-owned fields changed; and a file already in the Work Repository is
 * never replaced (APW-01 FR-29, APW-03 FR-46).
 */

const WORK_ID = '00000000-0000-4000-8000-0000000000b1';
const USER_ID = 'user-b1';
const HEAD = 'sha-head-b1';
/** The commit the resolver read the Blueprint at (`v0.1.0`'s, in production). */
const PINNED_SHA = '55de074b7f0000000000000000000000000000aa';

/**
 * A Blueprint the way the live ones are written: comments that carry provenance, a flow
 * mapping, and its own `spec.source` — which says exactly what the fork Work's source
 * will say, so a handler that compared it with itself would wrongly answer "unchanged".
 */
const COMMENTED_BLUEPRINT_YAML = [
    '# App Blueprint — content of ever-works/cal-template.',
    '',
    'version: 2',
    'kind: app',
    'name: Cal',
    '',
    'spec:',
    '  source:',
    '    relation: fork',
    '    # verified: the repository name and default branch.',
    '    upstream: { repo: calcom/cal.diy, defaultBranch: main }',
    '    branch: main',
    '',
    '  blueprint:',
    '    id: cal',
    '    version: 0.1.0',
    '    repo: ever-works/cal-template',
    "    sha: '0000000000000000000000000000000000000000' # TODO(release): stamped by the release workflow",
    '',
    '  license:',
    '    spdx: MIT # verified: repository licence metadata',
    '',
    '  display:',
    '    name: Cal (community build)',
    '    protectedPaths: [LICENSE]',
    '',
].join('\n');

const BLUEPRINT_YAML = [
    'version: 2',
    'kind: app',
    'name: Cal',
    'spec:',
    '  blueprint:',
    '    id: cal',
    '    version: 0.1.0',
    '    repo: ever-works/cal-template',
    "    sha: '0000000000000000000000000000000000000000'",
    '  license:',
    '    spdx: MIT',
    '  display:',
    '    name: Cal (community build)',
    '  upstreamSync:',
    '    schedule: daily',
    '  upstreamPullRequests:',
    '    enabled: true',
    '  __proto__:',
    '    polluted: true',
    '',
].join('\n');

interface ResolverOptions {
    found?: boolean;
    text?: string;
    /** The commit the read names; `null` models a provider that named none. */
    sha?: string | null;
}

function resolverDouble(opts: ResolverOptions = {}) {
    const found = opts.found ?? true;
    return {
        readBlueprintDocument: jest.fn(async (id: string, _opts?: unknown) =>
            found && id === 'cal'
                ? {
                      hit: {
                          status: 'hit',
                          source: 'explicit',
                          repo: 'ever-works/cal-template',
                          id: 'cal',
                          version: '0.1.0',
                          name: 'Cal (community build)',
                          displayName: 'Cal (community build)',
                          spdx: 'MIT',
                          prompts: [],
                      },
                      text: opts.text ?? BLUEPRINT_YAML,
                      defaultBranch: 'main',
                      ref: 'v0.1.0',
                      sha: opts.sha === undefined ? PINNED_SHA : opts.sha,
                  }
                : null,
        ),
    };
}

function statesDouble(initial: Record<string, unknown> = {}) {
    const row: Record<string, unknown> = { workId: WORK_ID, ...initial };
    return {
        row,
        findByWorkId: jest.fn(async () => ({ ...row })),
        markBlueprintMatched: jest.fn(async (_w: string, id: string, version: string) => {
            row.blueprintId = id;
            row.blueprintVersion = version;
            row.blueprintApplyStatus = 'applying';
            return true;
        }),
        patchBlueprint: jest.fn(async (_w: string, patch: Record<string, unknown>) => {
            Object.assign(row, patch);
            return true;
        }),
    };
}

/** `ModuleRef` double: answers the state repository by class, nothing else. */
function moduleRefFor(states: unknown) {
    return {
        get: (token: unknown) => {
            if (token === WorkAppSpecStateRepository) return states;
            throw new Error('unknown');
        },
    };
}

function workRow(relation: 'fork' | 'link', extra: Record<string, unknown> = {}) {
    return {
        id: WORK_ID,
        userId: USER_ID,
        slug: 'cal',
        owner: 'member',
        gitProvider: 'github',
        tenantId: null,
        organizationId: null,
        sourceRepository: {
            url: 'https://github.com/member/cal.diy',
            owner: 'member',
            repo: 'cal.diy',
            type: relation === 'fork' ? 'app_fork' : 'app_link',
            importedAt: new Date(),
            relatedRepositories: { website: { owner: 'member', repo: 'cal.diy' } },
            ...(relation === 'fork'
                ? { upstream: { owner: 'calcom', repo: 'cal.diy', defaultBranch: 'main' } }
                : {}),
            createdByThisWork: relation === 'fork',
            blueprintId: 'cal',
            blueprintMatchSource: 'probe',
            ...extra,
        },
    };
}

function fakeGit() {
    const heads: Record<string, string> = { main: HEAD };
    const files: Record<string, string> = {};
    let seq = 0;
    return {
        heads,
        files,
        commitFiles: jest.fn(
            async (
                _o: string,
                _r: string,
                input: {
                    branch: string;
                    baseSha: string;
                    files: Array<{ path: string; content: string }>;
                },
            ) => {
                if (heads[input.branch] !== input.baseSha) {
                    throw Object.assign(new Error('nonFastForward'), { code: 'nonFastForward' });
                }
                seq += 1;
                const sha = `sha-commit-${seq}`;
                for (const file of input.files) {
                    files[`${input.branch}::${file.path}`] = file.content;
                    files[`${sha}::${file.path}`] = file.content;
                }
                heads[input.branch] = sha;
                return { commitSha: sha };
            },
        ),
        getLatestCommit: jest.fn(async (_o: string, _r: string, branch: string) =>
            heads[branch] ? { sha: heads[branch] } : null,
        ),
        getFileContent: jest.fn(
            async (_o: string, _r: string, path: string, _opts: unknown, ref?: string) => {
                const content = files[`${ref}::${path}`];
                return content === undefined ? null : { content, encoding: 'utf-8' };
            },
        ),
        createBranchFromSha: jest.fn(async (_o: string, _r: string, name: string, sha: string) => {
            heads[name] = sha;
            return { name, commit: sha, isDefault: false };
        }),
        listPullRequests: jest.fn(async () => []),
        createPullRequest: jest.fn(
            async (options: { head: string; base: string; title: string }) => ({
                number: 11,
                state: 'open',
                head: options.head,
                url: 'https://github.com/member/cal.diy/pull/11',
            }),
        ),
        cloneOrPull: jest.fn(async () => {
            throw new Error('never clone');
        }),
    };
}

function build(
    relation: 'fork' | 'link',
    opts: ResolverOptions & {
        /** `.works/works.yml` already on the Work Repository's default branch. */
        existing?: string;
        record?: Record<string, unknown>;
    } = {},
) {
    const states = statesDouble();
    const works = { findById: jest.fn(async () => workRow(relation, opts.record)) };
    const activity = { log: jest.fn(async (_entry: unknown) => ({ id: 'a' })) };
    const resolver = resolverDouble(opts);
    const apply = new AppBlueprintApplyService(
        resolver as never,
        works as never,
        activity as never,
        moduleRefFor(states) as never,
    );
    const git = fakeGit();
    if (opts.existing !== undefined) {
        git.files[`${HEAD}::${APP_SOURCE_INITIALIZER_FILE}`] = opts.existing;
    }
    const appSpec = {
        initialize: jest.fn(async () => ({ workId: WORK_ID })),
        hasValidAppSpec: jest.fn(async () => true),
        requestEvaluation: jest.fn(async () => ({ requested: true })),
    };
    const license = { request: jest.fn(async () => undefined) };
    const initializer = new AppSourceInitializerService(
        works as never,
        { findByWorkId: jest.fn(async () => ({ dataDefaultBranch: 'main' })) } as never,
        git as never,
        appSpec as never,
        new WorksConfigService({} as never) as never,
        activity as never,
        apply as never,
        license as never,
        undefined,
    );
    return { apply, states, works, activity, git, appSpec, license, initializer, resolver };
}

/** The lines of `after` that are not lines of `before`, in order. */
function changedLines(before: string, after: string): string[] {
    const kept = new Set(before.split('\n'));
    return after.split('\n').filter((line) => !kept.has(line));
}

describe('AppBlueprintApplyService (APW-03 T28)', () => {
    describe('adaptBlueprintForRelation (GAP-02)', () => {
        it('drops upstreamSync and forces upstream pull requests off for a link, listing both', () => {
            const { document, dropped } = adaptBlueprintForRelation(
                {
                    spec: {
                        upstreamSync: { schedule: 'daily' },
                        upstreamPullRequests: { enabled: true },
                    },
                },
                'link',
            );
            expect((document.spec as Record<string, unknown>).upstreamSync).toBeUndefined();
            expect((document.spec as Record<string, any>).upstreamPullRequests.enabled).toBe(false);
            expect(dropped).toEqual(['spec.upstreamSync', 'spec.upstreamPullRequests.enabled']);
        });

        it('keeps both for a fork, and never keeps a Blueprint-declared source block', () => {
            const { document, dropped } = adaptBlueprintForRelation(
                { spec: { source: { relation: 'link' }, upstreamSync: { schedule: 'daily' } } },
                'fork',
            );
            expect((document.spec as Record<string, unknown>).upstreamSync).toEqual({
                schedule: 'daily',
            });
            expect((document.spec as Record<string, unknown>).source).toBeUndefined();
            expect(dropped).toEqual(['spec.source']);
        });
    });

    describe('compose', () => {
        it('answers the Blueprint document and records the match on the state row', async () => {
            const h = build('fork');
            const composed = await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
                matchSource: 'probe',
            });
            expect(composed.status).toBe('composed');
            const doc = yaml.parse((composed as { text: string }).text);
            expect(doc.spec.blueprint.id).toBe('cal');
            expect(doc.spec.source).toBeUndefined();
            // The prototype-pollution key never survives.
            expect(Object.prototype.hasOwnProperty.call(doc.spec, '__proto__')).toBe(false);
            expect(h.states.markBlueprintMatched).toHaveBeenCalledWith(
                WORK_ID,
                'cal',
                '0.1.0',
                'probe',
            );
            expect(h.states.row.blueprintRepo).toBe('ever-works/cal-template');
            expect(h.states.row.displayName).toBe('Cal (community build)');
        });

        it('pins the Blueprint: reads the version the member saw, records and stamps the commit it was read at', async () => {
            const h = build('fork');
            const composed = await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
                blueprintVersion: '0.1.0',
            });

            expect(h.resolver.readBlueprintDocument).toHaveBeenCalledWith('cal', {
                sourceOwner: null,
                version: '0.1.0',
            });
            expect(composed).toMatchObject({
                status: 'composed',
                blueprint: { id: 'cal', version: '0.1.0', sha: PINNED_SHA },
                review: false,
            });
            const doc = yaml.parse((composed as { text: string }).text);
            // Never the all-zero placeholder the Blueprint repository commits.
            expect(doc.spec.blueprint.sha).toBe(PINNED_SHA);
            // The three-way base a later upgrade merges from.
            expect(h.states.row.blueprintSha).toBe(PINNED_SHA);
        });

        it('refuses blueprintShaMissing and records nothing when no commit can be named', async () => {
            const h = build('fork', { sha: null });
            const composed = await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
            });
            expect(composed).toEqual({
                status: 'refused',
                code: APP_BLUEPRINT_APPLY_CODES.blueprintShaMissing,
            });
            expect(h.states.markBlueprintMatched).not.toHaveBeenCalled();
        });

        it('refuses a Blueprint whose spec.blueprint is a YAML alias as not writable, writing nothing', async () => {
            const aliased = [
                'version: 2',
                'kind: app',
                'name: Cal',
                'x-pin: &pin',
                '  id: cal',
                '  version: 0.1.0',
                '  repo: ever-works/cal-template',
                "  sha: '0000000000000000000000000000000000000000'",
                'spec:',
                '  blueprint: *pin',
                '',
            ].join('\n');
            const h = build('fork', { text: aliased });
            const composed = await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
            });

            expect(APP_BLUEPRINT_APPLY_CODES.worksYmlNotWritable).toBe('worksYmlNotWritable');
            expect(composed).toEqual({
                status: 'refused',
                code: APP_BLUEPRINT_APPLY_CODES.worksYmlNotWritable,
                notWritable: {
                    reason: 'aliased_value',
                    path: ['spec', 'blueprint', 'sha'],
                    value: expect.any(String),
                },
            });
            expect(h.states.markBlueprintMatched).not.toHaveBeenCalled();
        });

        it('names the refused change in the failed Activity entries when the ready handler meets it', async () => {
            const aliased = [
                'version: 2',
                'kind: app',
                'name: Cal',
                'x-pin: &pin',
                '  id: cal',
                '  version: 0.1.0',
                '  repo: ever-works/cal-template',
                "  sha: '0000000000000000000000000000000000000000'",
                'spec:',
                '  blueprint: *pin',
                '',
            ].join('\n');
            const h = build('fork', { text: aliased });

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            expect(outcome).toEqual({ result: 'failed', reason: 'blueprint_worksYmlNotWritable' });
            const rows = h.activity.log.mock.calls.map(
                (call) =>
                    call[0] as {
                        action: string;
                        summary: string;
                        details: { notWritable?: Record<string, unknown> };
                    },
            );
            const expected = {
                reason: 'aliased_value',
                path: ['spec', 'blueprint', 'sha'],
                value: PINNED_SHA,
            };
            const change =
                '.works/works.yml was left as it is; set spec.blueprint.sha to ' +
                `${PINNED_SHA} in it by hand (it is reached through a YAML alias).`;
            const applyFailed = rows.find(
                (row) => row.action === APP_BLUEPRINT_ACTIVITY_EVENTS.applyFailed,
            );
            expect(applyFailed?.summary).toBe(
                `The Blueprint could not be applied to the Work Repository: ${change}`,
            );
            expect(applyFailed?.details.notWritable).toEqual(expected);
            const sourceFailed = rows.find((row) => row.action === 'app.source.failed');
            expect(sourceFailed?.summary).toBe(
                `The App source could not be recorded in the Work Repository: ${change}`,
            );
            expect(sourceFailed?.details.notWritable).toEqual(expected);
        });

        it("keeps the Blueprint's text: only spec.blueprint.sha changes, every comment survives", async () => {
            const h = build('fork', { text: COMMENTED_BLUEPRINT_YAML });
            const composed = (await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
            })) as AppBlueprintComposeResult;

            expect(changedLines(COMMENTED_BLUEPRINT_YAML, composed.text)).toEqual([
                `    sha: '${PINNED_SHA}' # TODO(release): stamped by the release workflow`,
            ]);
            expect(composed.text).toContain(
                '    # verified: the repository name and default branch.',
            );
            expect(composed.text).toContain(
                '    spdx: MIT # verified: repository licence metadata',
            );
            // The Blueprint's own source block stays for the handler to overwrite in place.
            expect(composed.dropped).toEqual([]);
        });

        it('merges into an App spec the Work Repository already has, and marks it for review', async () => {
            const h = build('fork');
            const existing = [
                'version: 2',
                'kind: app',
                'spec:',
                '  # Our own name for it.',
                '  display:',
                '    name: Our calendar',
                '  source:',
                '    relation: fork',
                '    branch: main',
                '',
            ].join('\n');
            const composed = (await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
                currentText: existing,
            })) as AppBlueprintComposeResult;

            expect(composed.review).toBe(true);
            expect(composed.conflictCount).toBe(1);
            const doc = yaml.parse(composed.text);
            // The member's value wins the conflict, and their comment stays.
            expect(doc.spec.display.name).toBe('Our calendar');
            expect(composed.text).toContain('# Our own name for it.');
            // What the member did not have comes from the Blueprint, pinned.
            expect(doc.spec.license).toEqual({ spdx: 'MIT' });
            expect(doc.spec.blueprint).toMatchObject({ id: 'cal', sha: PINNED_SHA });
        });

        it.each([
            ['another kind at the root', 'version: 2\nkind: directory\n', 'worksYmlOtherKind'],
            ['another kind under spec', 'spec:\n  kind: directory\n', 'worksYmlOtherKind'],
            ['a file that is not YAML', 'spec: [unclosed\n', 'worksYmlUnparseable'],
            ['a file that is not a mapping', '- a\n- b\n', 'worksYmlUnparseable'],
        ])('never composes over %s, whoever calls it', async (_label, existing, code) => {
            const h = build('fork');
            const composed = await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
                currentText: existing,
            });
            expect(composed).toEqual({ status: 'refused', code });
            // Refused before the catalog is read.
            expect(h.resolver.readBlueprintDocument).not.toHaveBeenCalled();
        });

        it('holdsAppSpec: anything beyond what the minimal path writes is the member’s to keep', () => {
            expect(holdsAppSpec({ version: 2, kind: 'app', spec: { source: {} } })).toBe(false);
            expect(holdsAppSpec({ spec: { kind: 'app', appSpecVersion: 1 } })).toBe(false);
            expect(holdsAppSpec({ spec: { source: {}, display: { name: 'x' } } })).toBe(true);
            // A root key of the member's own is content to keep, too (FR-29).
            expect(holdsAppSpec({ version: 2, kind: 'app', name: 'Ours' })).toBe(true);
            expect(holdsAppSpec('not a document')).toBe(false);
        });

        it('answers blueprintNotFound for an id with no Blueprint', async () => {
            const h = build('fork', { found: false });
            const composed = await h.apply.compose({
                workId: WORK_ID,
                blueprintId: 'cal',
                relation: 'fork',
            });
            expect(composed).toEqual({
                status: 'refused',
                code: APP_BLUEPRINT_APPLY_CODES.blueprintNotFound,
            });
        });
    });

    describe('request', () => {
        it('refuses a second apply of the same Blueprint while one is in flight', async () => {
            const h = build('fork');
            h.states.row.blueprintId = 'cal';
            h.states.row.blueprintApplyStatus = 'applying';
            await expect(
                h.apply.request(WORK_ID, 'cal', { confirmForkMatch: false }),
            ).resolves.toEqual({
                code: APP_BLUEPRINT_APPLY_CODES.applyInProgress,
            });
        });
    });

    describe('through the ready handler (ACC-03-26)', () => {
        it('a fresh Fork App Work gets exactly ONE commit with the Blueprint spec and source', async () => {
            const h = build('fork');

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            expect(outcome).toEqual({ result: 'initialized' });
            expect(h.git.commitFiles).toHaveBeenCalledTimes(1);
            expect(h.git.cloneOrPull).not.toHaveBeenCalled();
            const committed = yaml.parse(h.git.files[`main::${APP_SOURCE_INITIALIZER_FILE}`]);
            expect(committed.kind).toBe('app');
            expect(committed.spec.blueprint).toMatchObject({ id: 'cal', version: '0.1.0' });
            expect(committed.spec.source).toMatchObject({
                relation: 'fork',
                upstream: { repo: 'calcom/cal.diy' },
                branch: 'main',
            });
            expect(committed.spec.upstreamSync).toEqual({ schedule: 'daily' });
            expect(h.states.row.blueprintApplyStatus).toBe('applied');
            expect(h.states.row.blueprintApplyRef).toMatchObject({
                kind: 'commit',
                sha: 'sha-commit-1',
            });
            expect(h.appSpec.requestEvaluation).toHaveBeenCalledWith(
                WORK_ID,
                'blueprint_applied',
                expect.any(Object),
            );
            expect(h.license.request).toHaveBeenCalledWith(WORK_ID);
            const actions = h.activity.log.mock.calls.map(
                (call) => (call[0] as { action: string }).action,
            );
            expect(actions).toContain(APP_BLUEPRINT_ACTIVITY_EVENTS.applied);

            // Idempotent: a second run finds the Blueprint recorded and commits nothing.
            const again = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });
            expect(again).toEqual({ result: 'unchanged' });
            expect(h.git.commitFiles).toHaveBeenCalledTimes(1);
        });

        it('a Link App Work gets a setup pull request and never a push to its default branch', async () => {
            const h = build('link');

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            expect(outcome).toMatchObject({
                result: 'waiting_for_setup_pr',
                setupPullRequestNumber: 11,
            });
            const branches = h.git.commitFiles.mock.calls.map(
                (call) => (call[2] as { branch: string }).branch,
            );
            expect(branches).toEqual([APP_SOURCE_SETUP_BRANCH]);
            const proposed = yaml.parse(
                h.git.files[`${APP_SOURCE_SETUP_BRANCH}::${APP_SOURCE_INITIALIZER_FILE}`],
            );
            expect(proposed.spec.upstreamSync).toBeUndefined();
            expect(proposed.spec.upstreamPullRequests.enabled).toBe(false);
            expect(proposed.spec.source).toMatchObject({ relation: 'link' });
            expect(h.states.row.blueprintApplyRef).toMatchObject({
                kind: 'pull_request',
                number: 11,
            });
            expect(h.states.row.blueprintApplyStatus).toBe('applying');
        });

        it('a missing Blueprint fails the hand-off by name and writes nothing', async () => {
            const h = build('fork', { found: false });

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            expect(outcome).toEqual({ result: 'failed', reason: 'blueprint_blueprintNotFound' });
            expect(h.git.commitFiles).not.toHaveBeenCalled();
        });

        it('applies the version recorded at create time, and commits the pinned sha', async () => {
            const h = build('fork', { record: { blueprintVersion: '0.1.0' } });

            await expect(h.initializer.onDataRepositoryReady({ workId: WORK_ID })).resolves.toEqual(
                { result: 'initialized' },
            );

            expect(h.resolver.readBlueprintDocument).toHaveBeenCalledWith('cal', {
                sourceOwner: 'calcom',
                version: '0.1.0',
            });
            const committed = yaml.parse(h.git.files[`main::${APP_SOURCE_INITIALIZER_FILE}`]);
            expect(committed.spec.blueprint.sha).toBe(PINNED_SHA);
            expect(h.states.row.blueprintSha).toBe(PINNED_SHA);
        });

        it("commits the Blueprint's own text — comments kept — even when its source block already matches the Work's", async () => {
            const h = build('fork', { text: COMMENTED_BLUEPRINT_YAML });

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            // Not `unchanged`: the Blueprint is not on the branch yet, whatever its
            // `spec.source` says.
            expect(outcome).toEqual({ result: 'initialized' });
            expect(h.git.commitFiles).toHaveBeenCalledTimes(1);
            const committed = h.git.files[`main::${APP_SOURCE_INITIALIZER_FILE}`];
            expect(changedLines(COMMENTED_BLUEPRINT_YAML, committed)).toEqual([
                `    sha: '${PINNED_SHA}' # TODO(release): stamped by the release workflow`,
            ]);
            expect(committed).toContain('    # verified: the repository name and default branch.');
        });

        it("a Link rewrites the Blueprint's source block in place and keeps every other comment", async () => {
            const h = build('link', { text: COMMENTED_BLUEPRINT_YAML });

            await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            const proposed =
                h.git.files[`${APP_SOURCE_SETUP_BRANCH}::${APP_SOURCE_INITIALIZER_FILE}`];
            expect(yaml.parse(proposed).spec.source).toEqual({ relation: 'link', branch: 'main' });
            expect(proposed).toContain('  source:\n    relation: link\n    branch: main\n');
            expect(
                proposed.startsWith('# App Blueprint — content of ever-works/cal-template.\n'),
            ).toBe(true);
            expect(proposed).toContain('    spdx: MIT # verified: repository licence metadata');
        });

        it('a fork that already holds an App spec gets a pull request, never a commit over it (FR-46)', async () => {
            const existing = [
                'version: 2',
                'kind: app',
                'spec:',
                '  # Ours, tuned by hand.',
                '  display:',
                '    name: Our calendar',
                '',
            ].join('\n');
            const h = build('fork', { existing });

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            expect(outcome).toMatchObject({ result: 'waiting_for_setup_pr' });
            const branches = h.git.commitFiles.mock.calls.map(
                (call) => (call[2] as { branch: string }).branch,
            );
            expect(branches).toEqual([APP_SOURCE_SETUP_BRANCH]);
            expect(h.git.heads.main).toBe(HEAD);
            const proposed =
                h.git.files[`${APP_SOURCE_SETUP_BRANCH}::${APP_SOURCE_INITIALIZER_FILE}`];
            const doc = yaml.parse(proposed);
            expect(doc.spec.display.name).toBe('Our calendar');
            expect(proposed).toContain('# Ours, tuned by hand.');
            expect(doc.spec.blueprint).toMatchObject({ id: 'cal', sha: PINNED_SHA });
            expect(doc.spec.source).toMatchObject({ relation: 'fork', branch: 'main' });
            expect(h.states.row.blueprintApplyRef).toMatchObject({ kind: 'pull_request' });
        });

        it('refuses a file of another kind before composing anything, as the minimal path does', async () => {
            const h = build('fork', {
                existing: 'version: 2\nkind: directory\nname: Not an app\n',
            });

            const outcome = await h.initializer.onDataRepositoryReady({ workId: WORK_ID });

            expect(outcome).toEqual({
                result: 'failed',
                reason: APP_SOURCE_INITIALIZER_FAILURES.worksYmlOtherKind,
            });
            expect(h.git.commitFiles).not.toHaveBeenCalled();
            expect(h.resolver.readBlueprintDocument).not.toHaveBeenCalled();
            expect(h.states.markBlueprintMatched).not.toHaveBeenCalled();
        });
    });
});
