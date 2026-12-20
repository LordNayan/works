import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
    APP_SPEC_EVALUATE_COALESCE_MS,
    APP_SPEC_FILE_MAX_BYTES,
    APP_SPEC_LAZY_HEAD_CHECK_MS,
} from '@ever-works/contracts';
import type { AppSpec } from '@ever-works/contracts';
import { WorkAppSpecState } from '../../entities/work-app-spec-state.entity';
import { CacheEntry } from '../../entities/cache.entity';
import { ENTITIES } from '../../database/_entities-inventory';
import { WorkAppSpecStateRepository } from '../../database/repositories/work-app-spec-state.repository';
import { DistributedTaskLockService } from '../../cache/distributed-task-lock.service';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { ActivityStatus } from '../../entities/activity-log.types';
import { GitFacadeService } from '../../facades/git.facade';
import { WorkRepository } from '../../database/repositories/work.repository';
import { AppSpecAppliedEvent } from '../../events/app-spec-applied.event';
import { APP_SPEC_EVALUATE_DISPATCHER } from '../../tasks/app-spec-evaluate-dispatcher';
import type { AppSpecEvaluatePayload } from '../../tasks/app-spec-evaluate.types';
import {
    APP_SPEC_ACTIVITY_ACTIONS,
    APP_SPEC_EVALUATE_MAX_PASSES,
    AppSpecService,
    appSpecEvaluateLockKey,
    appSpecNewerFileOf,
    type AppSpecEvaluationOutcome,
    type AppSpecWorkContext,
} from '../app-spec.service';
import { hashAppSpec, hashAppSpecFile } from '../app-spec-hash';

/**
 * APW-03 T12 — `AppSpecService`, against a **real** in-memory database.
 *
 * better-sqlite3 is the default `DATABASE_TYPE` (every local install), the CI
 * driver and the e2e stack, and the two properties that make an App Work's spec
 * state trustworthy are database properties: the coalescing statement's
 * conditional `UPDATE` and the `evaluatedSeq < :seq` guard. T11's repository spec
 * proves those in isolation; this one proves the **service** uses them — that a
 * request which coalesced is still satisfied, that an older evaluation writes and
 * publishes nothing, and that neither the Activity row nor the
 * `app.spec.applied` event is emitted for a state the platform does not have.
 *
 * Git is a fake repository model (branches → sha → file text) rather than a
 * mocked facade method, so a case can seed "a push landed while the job ran" the
 * same way a real repository would show it.
 *
 * Spec FR-15…FR-26, FR-89; ACC-03-09…ACC-03-15, ACC-03-57; plan §2.3 and §10.1.
 */

const WORK = '11111111-1111-4111-8111-111111111111';
const WORK_2 = '22222222-2222-4222-8222-222222222222';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** A fixed "now" so the 5-second and 60-second windows are exact, never flaky. */
const BASE = Date.parse('2026-03-01T06:00:00.000Z');

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);
const SHA_TRUNK = 'd'.repeat(40);

/**
 * A whole `.works/works.yml` whose `spec` block is valid in `data-repository` mode.
 *
 * `overrides` replaces a block; `removals` deletes one — a deleted key must be
 * ABSENT from the text, not present with a `null` value, or the fixture tests a
 * different document than the case says it does.
 */
function validDocument(overrides: Partial<AppSpec> = {}, removals: readonly string[] = []): string {
    const spec: Record<string, unknown> = {
        source: {
            relation: 'fork',
            upstream: { repo: 'calcom/cal.diy', defaultBranch: 'main' },
            branch: 'main',
        },
        build: { strategy: 'dockerfile', dockerfile: 'Dockerfile' },
        components: [{ name: 'web', role: 'web', port: 3000 }],
        dependencies: { postgres: { version: '16' } },
        env: [{ name: 'DATABASE_URL', secret: true, from: 'deps.postgres.url' }],
        ...(overrides as Record<string, unknown>),
    };
    for (const key of removals) {
        delete spec[key];
    }
    return `version: 2\nkind: app\nname: Demo app\nspec:\n${toYaml(spec, 4)}`;
}

/** A source-only document — APW-01's minimal file, valid with zero errors. */
function sourceOnlyDocument(extra = ''): string {
    return (
        'version: 2\nkind: app\nspec:\n' +
        '    source: { relation: fork, upstream: { repo: calcom/cal.diy, defaultBranch: main }, branch: main }\n' +
        extra
    );
}

/**
 * The smallest YAML writer the fixtures need — one level per indent step, arrays
 * of scalars inline, nested objects inline. Kept here (rather than importing the
 * `yaml` library) so a fixture's text is exactly what this file says it is.
 */
function toYaml(value: unknown, indent: number): string {
    const pad = ' '.repeat(indent);
    if (Array.isArray(value)) {
        return value.map((entry) => `${pad}- ${inline(entry)}`).join('\n');
    }
    return (
        Object.entries(value as Record<string, unknown>)
            // An `undefined` value is an ABSENT key, never the string "undefined".
            .filter(([, entry]) => entry !== undefined)
            .map(([key, entry]) => `${pad}${key}: ${inline(entry)}`)
            .join('\n')
    );
}

function inline(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map((entry) => inline(entry)).join(', ')}]`;
    }
    if (value && typeof value === 'object') {
        return `{ ${Object.entries(value as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .map(([key, entry]) => `${key}: ${inline(entry)}`)
            .join(', ')} }`;
    }
    if (typeof value === 'string') {
        // A digit-only string MUST be quoted, or YAML gives the validator a number
        // (`dependencies.postgres.version: 16` is the enum `"16"`'s classic trap —
        // it cost this file one red run).
        return /^[A-Za-z0-9_./@*-]+$/.test(value) && !/^\d+$/.test(value) ? value : `'${value}'`;
    }
    return String(value);
}

interface BranchState {
    sha: string;
    text: string | null;
}

describe('AppSpecService (APW-03 T12)', () => {
    let dataSource: DataSource;
    let states: WorkAppSpecStateRepository;
    let locks: DistributedTaskLockService;
    let service: AppSpecService;

    /** The fake repository: branch → head sha and the file at that sha. */
    let branches: Map<string, BranchState>;
    let files: Map<string, string | null>;
    let getLatestCommit: jest.Mock;
    let getFileContent: jest.Mock;
    let findWork: jest.Mock;
    let activityLog: jest.Mock;
    let emitter: EventEmitter2;
    let emitted: AppSpecAppliedEvent[];
    let dispatchAppSpecEvaluate: jest.Mock;
    let nowMs: number;

    const now = () => nowMs;

    beforeAll(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: ENTITIES,
            synchronize: true,
            logging: false,
        });
        await dataSource.initialize();
        states = new WorkAppSpecStateRepository(dataSource.getRepository(WorkAppSpecState));
        locks = new DistributedTaskLockService(dataSource.getRepository(CacheEntry));
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    beforeEach(async () => {
        // The owning Work row is not what is under test: `WorkRepository` is a
        // double, and the FK itself is asserted in
        // `apps/api/.../CreateWorkAppSpecStates.spec.ts`.
        await dataSource.query('PRAGMA foreign_keys = OFF');
        await dataSource.getRepository(WorkAppSpecState).clear();
        await dataSource.query('DELETE FROM "cache_entries"');
        await dataSource.query('DELETE FROM "works"');

        nowMs = BASE;

        branches = new Map<string, BranchState>();
        files = new Map<string, string | null>();
        setBranch('main', SHA_A, validDocument());

        getLatestCommit = jest.fn(
            async (_owner: string, _repo: string, branch: string, _options: unknown) => {
                const branchState = branches.get(branch);
                return branchState ? { sha: branchState.sha, message: 'x', author: 'x' } : null;
            },
        );

        getFileContent = jest.fn(
            async (
                _owner: string,
                _repo: string,
                _path: string,
                _options: unknown,
                ref?: string,
            ) => {
                const text = files.has(ref as string) ? files.get(ref as string) : null;
                return text === null || text === undefined
                    ? null
                    : { content: text, encoding: 'utf-8' };
            },
        );

        findWork = jest.fn(async (workId: string) => fakeWork(workId));

        activityLog = jest.fn(async (entry: Record<string, unknown>) => ({ id: 'row', ...entry }));

        emitted = [];
        emitter = new EventEmitter2();
        emitter.on(AppSpecAppliedEvent.EVENT_NAME, (event: AppSpecAppliedEvent) => {
            emitted.push(event);
        });

        dispatchAppSpecEvaluate = jest.fn(async (_payload: AppSpecEvaluatePayload) => 'run-1');

        service = new AppSpecService(
            states,
            { getLatestCommit, getFileContent } as unknown as GitFacadeService,
            locks,
            { findById: findWork } as unknown as WorkRepository,
            { log: activityLog } as unknown as ActivityLogService,
            emitter,
            { dispatchAppSpecEvaluate } as never,
        );
    });

    // ── helpers ─────────────────────────────────────────────────────────────

    function setBranch(branch: string, sha: string, text: string | null): void {
        branches.set(branch, { sha, text });
        files.set(sha, text);
    }

    /** A Work entity double — the four fields this service reads, plus its methods. */
    function fakeWork(workId: string): unknown {
        return {
            id: workId,
            userId: USER,
            tenantId: null,
            organizationId: ORG,
            gitProvider: 'github',
            sourceRepository: {
                type: 'app_fork',
                relatedRepositories: { website: { owner: 'ever-co', repo: 'demo-app' } },
            },
            getRepoOwner: () => 'ever-co',
            getWebsiteRepo: () => 'demo-app',
        };
    }

    /** A state row for the Work, as APW-01 would have created it. */
    function seedState(workId = WORK, trackedBranch = 'main') {
        return states.initialize(workId, trackedBranch, { tenantId: null, organizationId: ORG });
    }

    /** The stored row, re-read from the database rather than from a returned object. */
    async function stored(workId = WORK): Promise<WorkAppSpecState> {
        const row = await dataSource
            .getRepository(WorkAppSpecState)
            .findOneOrFail({ where: { workId } });
        return row;
    }

    /** The Activity rows this service wrote, in order. */
    function activityRows(): Record<string, unknown>[] {
        return activityLog.mock.calls.map((call) => call[0] as Record<string, unknown>);
    }

    function activityActions(): string[] {
        return activityRows().map((row) => row.action as string);
    }

    // ── initialize ──────────────────────────────────────────────────────────

    describe('initialize', () => {
        it('creates one row on the documented defaults and is idempotent', async () => {
            const first = await service.initialize(WORK, 'trunk', { organizationId: ORG });
            const second = await service.initialize(WORK, 'other', { organizationId: ORG });

            expect(second.id).toBe(first.id);
            const row = await stored();
            expect(row.trackedBranch).toBe('trunk');
            expect(row.validationStatus).toBe('missing');
            expect(row.organizationId).toBe(ORG);
            expect(Number(row.requestedSeq)).toBe(0);
        });
    });

    // ── requestEvaluation: the coalescing arithmetic, both directions ────────

    describe('requestEvaluation (FR-22, ACC-03-13)', () => {
        it('dispatches the first request and hands the runtime exactly the payload plan §6.1 fixes', async () => {
            await seedState();

            const outcome = await service.requestEvaluation(WORK, 'push', {
                tenantId: null,
                organizationId: ORG,
                providerId: 'github',
                credentialVersion: 3,
            });

            expect(outcome.dispatched).toBe(true);
            expect(outcome.coalesced).toBe(false);
            expect(outcome.ranInProcess).toBe(false);
            expect(outcome.runId).toBe('run-1');
            expect(outcome.requestedSeq).toBe(1);
            expect(outcome.evaluatedSeq).toBe(0);
            expect(dispatchAppSpecEvaluate).toHaveBeenCalledTimes(1);
            expect(dispatchAppSpecEvaluate).toHaveBeenCalledWith({
                workId: WORK,
                trigger: 'push',
                tenantId: null,
                organizationId: ORG,
                providerId: 'github',
                credentialVersion: 3,
            });
        });

        it('coalesces a second trigger inside the 5-second window — one dispatch, and the request is NOT lost', async () => {
            await seedState();

            const first = await service.requestEvaluation(WORK, 'push', {}, { now });
            nowMs = BASE + 1_000;
            const second = await service.requestEvaluation(WORK, 'manual', {}, { now });
            nowMs = BASE + 4_999;
            const third = await service.requestEvaluation(WORK, 'pr_merged', {}, { now });

            expect(first.dispatched).toBe(true);
            expect(second.dispatched).toBe(false);
            expect(second.coalesced).toBe(true);
            expect(third.dispatched).toBe(false);
            // One job is on its way for three triggers…
            expect(dispatchAppSpecEvaluate).toHaveBeenCalledTimes(1);
            // …and every request is counted: the waiting job reads the newest
            // sequence when it starts, so the coalesced triggers are satisfied by it.
            const row = await stored();
            expect(Number(row.requestedSeq)).toBe(3);
            expect(Number(row.evaluatedSeq)).toBe(0);
        });

        it('dispatches again once the window has passed', async () => {
            await seedState();

            await service.requestEvaluation(WORK, 'push', {}, { now });
            // The window is `dispatchedAt >= now - 5000`, so exactly 5 000 ms still
            // coalesces (the landed repository's own boundary, T11) and the next
            // millisecond does not.
            nowMs = BASE + APP_SPEC_EVALUATE_COALESCE_MS + 1;
            const late = await service.requestEvaluation(WORK, 'manual', {}, { now });

            expect(late.dispatched).toBe(true);
            expect(dispatchAppSpecEvaluate).toHaveBeenCalledTimes(2);
        });

        it('dispatches again once the waiting job has started and finished (the window is not the only rule)', async () => {
            await seedState();

            await service.requestEvaluation(WORK, 'push');
            // The first job starts and completes.
            await service.evaluate(WORK);
            nowMs = BASE + 1_000;
            const next = await service.requestEvaluation(WORK, 'manual', {}, { now });

            expect(next.dispatched).toBe(true);
            expect(dispatchAppSpecEvaluate).toHaveBeenCalledTimes(2);
        });

        it('runs the handler in-process when the runtime answers null (plan §6.1:661-662)', async () => {
            await seedState();
            dispatchAppSpecEvaluate.mockResolvedValue(null);

            const outcome = await service.requestEvaluation(WORK, 'created');

            expect(outcome.dispatched).toBe(true);
            expect(outcome.runId).toBeNull();
            expect(outcome.ranInProcess).toBe(true);
            // The evaluation really ran: the row carries the head reading.
            expect(outcome.evaluation?.status).toBe('evaluated');
            const row = await stored();
            expect(row.headCommitSha).toBe(SHA_A);
            expect(row.validationStatus).toBe('valid');
        });

        it('runs the handler in-process when no dispatcher token is bound at all', async () => {
            await seedState();
            const bare = new AppSpecService(
                states,
                { getLatestCommit, getFileContent } as unknown as GitFacadeService,
                locks,
                { findById: findWork } as unknown as WorkRepository,
                { log: activityLog } as unknown as ActivityLogService,
                emitter,
            );

            const outcome = await bare.requestEvaluation(WORK, 'created');

            expect(outcome.ranInProcess).toBe(true);
            expect(outcome.reason).toBe('dispatcherUnavailable');
            expect((await stored()).headCommitSha).toBe(SHA_A);
        });

        it('reports work_not_found for a Work whose state row is gone, and dispatches nothing', async () => {
            const outcome = await service.requestEvaluation(WORK_2, 'push');

            expect(outcome.requested).toBe(false);
            expect(outcome.dispatched).toBe(false);
            expect(outcome.reason).toBe('work_not_found');
            expect(dispatchAppSpecEvaluate).not.toHaveBeenCalled();
        });
    });

    // ── evaluate: the head reading ──────────────────────────────────────────

    describe('evaluate — the head reading (FR-15, FR-19, FR-24)', () => {
        it('reads the TRACKED branch only: a push on another branch changes nothing (ACC-03-09)', async () => {
            await seedState();
            // Another branch carries a different, newer spec.
            setBranch(
                'feature',
                SHA_C,
                validDocument({ display: { protectedPaths: ['other/**'] } }),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.status).toBe('evaluated');
            expect(outcome.written).toBe(true);
            // The facade was asked for `main` and never for `feature`.
            for (const call of getLatestCommit.mock.calls) {
                expect(call[2]).toBe('main');
            }
            const row = await stored();
            expect(row.headCommitSha).toBe(SHA_A);
            expect(row.validationStatus).toBe('valid');
        });

        it('updates the state and records app.spec.validated when a push changes the spec', async () => {
            await seedState();

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('valid');
            expect(outcome.headCommitSha).toBe(SHA_A);
            expect(outcome.effectiveCommitSha).toBe(SHA_A);
            expect(outcome.applied).toBe(true);
            expect(activityActions()).toEqual([
                APP_SPEC_ACTIVITY_ACTIONS.validated,
                APP_SPEC_ACTIVITY_ACTIONS.applied,
            ]);
            const row = await stored();
            expect(row.validationStatus).toBe('valid');
            expect(row.headSpecHash).toHaveLength(64);
            expect(row.effectiveSpecHash).toBe(row.headSpecHash);
            expect(row.lastEvaluationTrigger).toBe('manual');
        });

        it('keeps the effective spec when the head becomes invalid, and answers invalid for that commit (ACC-03-10)', async () => {
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();

            // A push that breaks R2: `build.strategy` without `components`.
            setBranch(
                'main',
                SHA_B,
                validDocument({ build: { strategy: 'image' } }, ['components']),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('invalid');
            expect(outcome.errorCount).toBeGreaterThan(0);
            const after = await stored();
            expect(after.headCommitSha).toBe(SHA_B);
            expect(after.effectiveCommitSha).toBe(before.effectiveCommitSha);
            expect(after.effectiveSpecHash).toBe(before.effectiveSpecHash);
            expect(after.effectiveSpec).toEqual(before.effectiveSpec);

            const read = await service.getEffectiveSpec(WORK, SHA_B);
            expect(read?.status).toBe('invalid');
            expect(read?.issues?.length).toBeGreaterThan(0);
            expect(read?.spec).toBeNull();
        });

        it('keeps the effective spec when the head declares a newer appSpecVersion (APW-18 ACC-18-27)', async () => {
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();

            // A container App of version 2 that narrows who may open it. Read as
            // version 1 it would lose `access` and run open to everybody.
            setBranch(
                'main',
                SHA_B,
                validDocument({
                    appSpecVersion: 2,
                    access: { default: 'members', publicRoutes: [{ path: '/share/*' }] },
                } as unknown as Partial<AppSpec>),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('invalid');
            expect(outcome.applied).toBe(false);
            const after = await stored();
            expect(after.headCommitSha).toBe(SHA_B);
            expect(after.effectiveCommitSha).toBe(before.effectiveCommitSha);
            expect(after.effectiveSpecHash).toBe(before.effectiveSpecHash);
            expect(after.effectiveSpec).toEqual(before.effectiveSpec);
            expect(after.issues?.map((issue) => issue.code)).toEqual(
                expect.arrayContaining([
                    'newer_version_not_effective',
                    'unknown_field_newer_version',
                ]),
            );
        });

        it('records app.spec.invalid once, as FAILED, with the problem count', async () => {
            await seedState();
            setBranch(
                'main',
                SHA_B,
                validDocument({ build: { strategy: 'image' } }, ['components']),
            );

            await service.evaluate(WORK);
            await service.evaluate(WORK);

            expect(activityActions()).toEqual([APP_SPEC_ACTIVITY_ACTIONS.invalid]);
            expect(activityRows()[0].status).toBe(ActivityStatus.FAILED);
            expect(activityRows()[0].summary).toBe('App spec has 1 problems');
            expect(emitted).toEqual([]);
        });

        it('keeps the effective spec when the file is deleted on the tracked branch', async () => {
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();

            setBranch('main', SHA_B, null);

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('missing');
            const after = await stored();
            expect(after.validationStatus).toBe('missing');
            expect(after.effectiveCommitSha).toBe(before.effectiveCommitSha);
            expect(after.effectiveSpec).toEqual(before.effectiveSpec);
        });

        it('keeps the effective spec and records the code when the provider throws (unreadable)', async () => {
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();

            getFileContent.mockRejectedValueOnce(new Error('rate limited'));

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('unreadable');
            const after = await stored();
            expect(after.lastEvaluationError).toContain('file_unreadable');
            expect(after.effectiveSpec).toEqual(before.effectiveSpec);
            expect(activityActions()).not.toContain(APP_SPEC_ACTIVITY_ACTIONS.invalid);
        });

        it('reports unreadable when the head cannot be read at all', async () => {
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();

            getLatestCommit.mockRejectedValueOnce(new Error('502'));

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('unreadable');
            const after = await stored();
            expect(after.lastEvaluationError).toContain('head_unreadable');
            expect(after.effectiveSpecHash).toBe(before.effectiveSpecHash);
        });

        it('advances the head commit without any Activity when a push does not touch the spec (FR-24)', async () => {
            await seedState();
            await service.evaluate(WORK);
            const recorded = activityActions().length;

            // The same content at a new commit: the head moves, the spec hash does not.
            setBranch('main', SHA_B, validDocument());

            const outcome = await service.evaluate(WORK);

            expect(outcome.headCommitSha).toBe(SHA_B);
            expect(outcome.validationStatus).toBe('valid');
            // The effective commit advances (the spec IS effective at the new commit)
            // but the applied event does not fire — FR-21 is a hash rule.
            expect(outcome.applied).toBe(false);
            expect(emitted).toHaveLength(1);
            expect(activityActions()).toHaveLength(recorded);
        });

        it('records no Activity for an identical re-evaluation (ACC-03-11)', async () => {
            await seedState();
            await service.evaluate(WORK);
            const recorded = activityRows().length;

            await service.evaluate(WORK);
            await service.evaluate(WORK);

            expect(activityRows()).toHaveLength(recorded);
            expect(emitted).toHaveLength(1);
        });

        it('classifies a warnings-only head as valid_with_warnings and still makes it effective', async () => {
            await seedState();
            setBranch(
                'main',
                SHA_A,
                validDocument({ build: { strategy: 'image', image: 'nginx:latest' } }, [
                    // No dependencies and no env: the two blocks that would need one.
                    'dependencies',
                    'env',
                ]),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('valid_with_warnings');
            expect(outcome.warningCount).toBeGreaterThan(0);
            expect(outcome.effectiveCommitSha).toBe(SHA_A);
            expect(outcome.applied).toBe(true);
        });

        it('exits clean when the state row is gone — nothing is resurrected (plan §9.2)', async () => {
            const outcome = await service.evaluate(WORK_2);

            expect(outcome.status).toBe('no_state');
            expect(outcome.written).toBe(false);
            expect(activityLog).not.toHaveBeenCalled();
            expect(emitted).toEqual([]);
        });
    });

    // ── the ordering guard ──────────────────────────────────────────────────

    describe('the version 2 state (APW-18 T7, option b)', () => {
        const SWITCH = 'EVER_WORKS_APP_SPEC_V2_ENABLED';
        const saved = process.env[SWITCH];
        afterEach(() => {
            if (saved === undefined) delete process.env[SWITCH];
            else process.env[SWITCH] = saved;
        });

        /** A container App of version 2 that the shared rules accept. */
        const version2Document =
            'version: 2\nkind: app\nname: notes\nspec:\n    appSpecVersion: 2\n    runtime: { form: container }\n';

        it('records version 1 and a present file for a valid version 1 head', async () => {
            await seedState();
            await service.evaluate(WORK);
            const row = await stored();
            expect(row.appSpecVersion).toBe(1);
            expect(row.fileState).toBe('present');
            expect(row.specPath).toBe('.works/works.yml');
        });

        it('records the declared version of a newer file the version 1 reader refuses (switch off)', async () => {
            delete process.env[SWITCH];
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();
            setBranch('main', SHA_B, version2Document);

            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('invalid');
            const after = await stored();
            expect(after.appSpecVersion).toBe(2);
            expect(after.fileState).toBe('present');
            expect(after.effectiveCommitSha).toBe(before.effectiveCommitSha);
        });

        it('reads a valid version 2 head without bringing it into force: the last version 1 spec stays', async () => {
            process.env[SWITCH] = 'true';
            await seedState();
            await service.evaluate(WORK);
            const before = await stored();
            expect(emitted).toHaveLength(1);
            setBranch('main', SHA_B, version2Document);

            const outcome = await service.evaluate(WORK);

            expect(outcome.errorCount).toBe(0);
            expect(outcome.validationStatus).not.toBe('invalid');
            expect(outcome.applied).toBe(false);
            expect(outcome.effectiveCommitSha).toBe(before.effectiveCommitSha);
            const after = await stored();
            expect(after.headCommitSha).toBe(SHA_B);
            expect(after.appSpecVersion).toBe(2);
            expect(after.fileState).toBe('present');
            expect(after.effectiveCommitSha).toBe(before.effectiveCommitSha);
            expect(after.effectiveSpecHash).toBe(before.effectiveSpecHash);
            expect(after.effectiveSpec).toEqual(before.effectiveSpec);
            expect(emitted).toHaveLength(1);
            expect(activityActions()).not.toContain(APP_SPEC_ACTIVITY_ACTIONS.invalid);
        });

        it('cannot tell the version of a version 1 file with errors, and keeps the file present', async () => {
            await seedState();
            setBranch(
                'main',
                SHA_B,
                validDocument({ build: { strategy: 'image' } }, ['components']),
            );
            await service.evaluate(WORK);
            expect(await stored()).toMatchObject({
                validationStatus: 'invalid',
                fileState: 'present',
                appSpecVersion: null,
            });
        });

        it('records a missing file, then present again when it comes back', async () => {
            await seedState();
            await service.evaluate(WORK);
            setBranch('main', SHA_B, null);

            await service.evaluate(WORK);
            expect(await stored()).toMatchObject({ fileState: 'missing', appSpecVersion: null });

            setBranch('main', SHA_C, validDocument());
            await service.evaluate(WORK);
            expect(await stored()).toMatchObject({ fileState: 'present', appSpecVersion: 1 });
        });

        it('leaves the file state and version alone when the file cannot be read', async () => {
            await seedState();
            await service.evaluate(WORK);
            setBranch('main', SHA_B, null);
            await service.evaluate(WORK);

            setBranch('main', SHA_C, validDocument());
            getFileContent.mockRejectedValueOnce(new Error('rate limited'));
            const outcome = await service.evaluate(WORK);

            expect(outcome.validationStatus).toBe('unreadable');
            expect(await stored()).toMatchObject({ fileState: 'missing', appSpecVersion: null });
        });
    });

    describe('a newer file accepted as it is read (APW-18 T6, FR-6)', () => {
        const SWITCH = 'EVER_WORKS_APP_SPEC_V2_ENABLED';
        const saved = process.env[SWITCH];
        const MANAGER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
        afterEach(() => {
            if (saved === undefined) delete process.env[SWITCH];
            else process.env[SWITCH] = saved;
        });

        /** A container App that declares version 3: newer than the version 2 reader knows. */
        const version3Document =
            'version: 2\nkind: app\nname: notes\nspec:\n    appSpecVersion: 3\n    runtime: { form: container }\n';
        const codesOf = (row: WorkAppSpecState) =>
            (row.issues ?? []).map((issue) => (issue as { code: string }).code);

        /** A version 1 head in force, then the version 3 head read once. */
        async function newerHead(): Promise<WorkAppSpecState> {
            process.env[SWITCH] = 'true';
            await seedState();
            await service.evaluate(WORK);
            setBranch('main', SHA_B, version3Document);
            await service.evaluate(WORK);
            return stored();
        }

        it('stores the sha256 of the file bytes as read on every evaluation, and null for a missing file', async () => {
            await seedState();
            await service.evaluate(WORK);
            expect((await stored()).headFileHash).toBe(hashAppSpecFile(validDocument()));
            expect((await stored()).headFileHash).toMatch(/^[0-9a-f]{64}$/);

            // No newline or encoding normalisation: one more newline is another file.
            setBranch('main', SHA_B, `${validDocument()}\n`);
            await service.evaluate(WORK);
            expect((await stored()).headFileHash).toBe(hashAppSpecFile(`${validDocument()}\n`));
            expect((await stored()).headFileHash).not.toBe(hashAppSpecFile(validDocument()));

            setBranch('main', SHA_C, null);
            await service.evaluate(WORK);
            expect((await stored()).headFileHash).toBeNull();
        });

        it('reads a version 3 head as not in force and offers its hash while the switch is on', async () => {
            const row = await newerHead();

            expect(row.validationStatus).toBe('invalid');
            expect(row.appSpecVersion).toBe(3);
            expect(codesOf(row)).toContain('newer_version_not_effective');
            expect(appSpecNewerFileOf(row)).toEqual({
                headFileHash: hashAppSpecFile(version3Document),
                newerAccepted: false,
            });
            // Off, nothing is offered: a newer file is never accepted with the switch off (D2).
            expect(appSpecNewerFileOf(row, false)).toEqual({});
        });

        it('offers nothing for a version 1 or version 2 head', async () => {
            await seedState();
            await service.evaluate(WORK);
            expect(appSpecNewerFileOf(await stored(), true)).toEqual({});
        });

        it('accepts the hash for a manager: one Activity row without file content and one evaluation', async () => {
            const row = await newerHead();
            const hash = row.headFileHash as string;
            activityLog.mockClear();
            dispatchAppSpecEvaluate.mockClear();

            const outcome = await service.acceptNewerFile(WORK, MANAGER, hash, { now });

            expect(outcome).toEqual({
                status: 'accepted',
                workId: WORK,
                appSpecVersion: 3,
                alreadyAccepted: false,
                evaluationPending: true,
            });
            expect((await stored()).acceptedNewerHash).toBe(hash);
            expect(activityRows()).toEqual([
                expect.objectContaining({
                    userId: MANAGER,
                    workId: WORK,
                    action: APP_SPEC_ACTIVITY_ACTIONS.newerAccepted,
                    status: ActivityStatus.COMPLETED,
                    details: { appSpecVersion: 3, fileHash: hash.slice(0, 12) },
                }),
            ]);
            expect(JSON.stringify(activityRows())).not.toContain('notes');
            expect(dispatchAppSpecEvaluate).toHaveBeenCalledTimes(1);
            expect(appSpecNewerFileOf(await stored())).toEqual({
                headFileHash: hash,
                newerAccepted: true,
            });
        });

        it('the next evaluation reads the accepted file without newer_version_not_effective, still not in force', async () => {
            const row = await newerHead();
            const before = await stored();
            await service.acceptNewerFile(WORK, MANAGER, row.headFileHash as string, { now });
            const appliedBefore = emitted.length;

            const outcome = await service.evaluate(WORK);

            const after = await stored();
            expect(codesOf(after)).not.toContain('newer_version_not_effective');
            expect(outcome.validationStatus).not.toBe('invalid');
            expect(outcome.applied).toBe(false);
            expect(after.effectiveCommitSha).toBe(before.effectiveCommitSha);
            expect(after.effectiveSpecHash).toBe(before.effectiveSpecHash);
            expect(after.effectiveSpec).toEqual(before.effectiveSpec);
            expect(emitted).toHaveLength(appliedBefore);
        });

        it('a new head file is read as newer again: an acceptance belongs to one file', async () => {
            const row = await newerHead();
            await service.acceptNewerFile(WORK, MANAGER, row.headFileHash as string, { now });
            const changed = version3Document.replace('notes', 'notes-two');
            setBranch('main', SHA_C, changed);

            await service.evaluate(WORK);

            const after = await stored();
            expect(codesOf(after)).toContain('newer_version_not_effective');
            expect(appSpecNewerFileOf(after)).toEqual({
                headFileHash: hashAppSpecFile(changed),
                newerAccepted: false,
            });
        });

        it('answers alreadyAccepted for the same hash and writes nothing more', async () => {
            const row = await newerHead();
            await service.acceptNewerFile(WORK, MANAGER, row.headFileHash as string, { now });
            activityLog.mockClear();
            dispatchAppSpecEvaluate.mockClear();

            const again = await service.acceptNewerFile(WORK, MANAGER, row.headFileHash as string, {
                now,
            });

            expect(again).toMatchObject({
                status: 'accepted',
                alreadyAccepted: true,
                evaluationPending: false,
            });
            expect(activityLog).not.toHaveBeenCalled();
            expect(dispatchAppSpecEvaluate).not.toHaveBeenCalled();
        });

        it('refuses with 503 spec_v2_off when the switch is off, and writes nothing', async () => {
            const row = await newerHead();
            activityLog.mockClear();

            const outcome = await service.acceptNewerFile(
                WORK,
                MANAGER,
                row.headFileHash as string,
                {
                    now,
                    v2On: false,
                },
            );

            expect(outcome).toMatchObject({
                status: 'refused',
                code: 'spec_v2_off',
                httpStatus: 503,
            });
            expect((await stored()).acceptedNewerHash ?? null).toBeNull();
            expect(activityLog).not.toHaveBeenCalled();
        });

        it('refuses with 409 spec_base_moved for another hash, a malformed one, a head that is not newer and no state', async () => {
            const row = await newerHead();
            const hash = row.headFileHash as string;
            for (const other of ['0'.repeat(64), hash.toUpperCase(), hash.slice(0, 63), '']) {
                await expect(
                    service.acceptNewerFile(WORK, MANAGER, other, { now }),
                ).resolves.toMatchObject({
                    status: 'refused',
                    code: 'spec_base_moved',
                    httpStatus: 409,
                });
            }

            setBranch('main', SHA_C, validDocument());
            await service.evaluate(WORK);
            const current = (await stored()).headFileHash as string;
            await expect(
                service.acceptNewerFile(WORK, MANAGER, current, { now }),
            ).resolves.toMatchObject({
                code: 'spec_base_moved',
            });
            await expect(
                service.acceptNewerFile('99999999-9999-4999-8999-999999999999', MANAGER, current, {
                    now,
                }),
            ).resolves.toMatchObject({ code: 'spec_base_moved' });
            expect((await stored()).acceptedNewerHash ?? null).toBeNull();
        });

        it('the guarded write stores nothing when the head file changed in between', async () => {
            const row = await newerHead();
            await dataSource
                .getRepository(WorkAppSpecState)
                .update({ workId: WORK }, { headFileHash: 'f'.repeat(64) });

            expect(await states.acceptNewerFile(WORK, row.headFileHash as string)).toBe(false);
            expect((await stored()).acceptedNewerHash ?? null).toBeNull();
            expect(await states.acceptNewerFile(WORK, 'f'.repeat(64))).toBe(true);
        });
    });

    describe("the file's bytes, when the provider has them (APW-18, S1 §1)", () => {
        const SWITCH = 'EVER_WORKS_APP_SPEC_V2_ENABLED';
        const saved = process.env[SWITCH];
        afterEach(() => {
            if (saved === undefined) delete process.env[SWITCH];
            else process.env[SWITCH] = saved;
        });

        /** A container App of version 2 that the shared rules accept. */
        const version2Document =
            'version: 2\nkind: app\nname: notes\nspec:\n    appSpecVersion: 2\n    runtime: { form: container }\n';
        /** A comment line whose `é` is one Latin-1 byte, 0xE9: not UTF-8. */
        const latin1Comment = Buffer.from([0x23, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a]);

        let rawFiles: Map<string, Uint8Array | null>;
        let getFileBytes: jest.Mock;

        /**
         * The service over a provider that has the bytes read, answering as the GitHub plugin does: the size, and the
         * bytes unless the file is larger than `maxBytes`. `answer` overrides what it returns.
         */
        function withBytes(
            answer?: () => Promise<{ size: number; bytes: Uint8Array | null } | null | undefined>,
        ): AppSpecService {
            rawFiles = new Map();
            getFileBytes = jest.fn(
                answer ??
                    (async (
                        _owner: string,
                        _repo: string,
                        _path: string,
                        _options: unknown,
                        ref?: string,
                        maxBytes?: number,
                    ) => {
                        const bytes = rawFiles.get(ref as string) ?? null;
                        if (bytes === null) return null;
                        const tooLarge = maxBytes !== undefined && bytes.length > maxBytes;
                        return { size: bytes.length, bytes: tooLarge ? null : bytes };
                    }),
            );
            return new AppSpecService(
                states,
                { getLatestCommit, getFileContent, getFileBytes } as unknown as GitFacadeService,
                locks,
                { findById: findWork } as unknown as WorkRepository,
                { log: activityLog } as unknown as ActivityLogService,
                emitter,
                { dispatchAppSpecEvaluate } as never,
            );
        }

        /** The branch head is `bytes`; the text read holds what the replacing decoder makes of them. */
        function setBranchBytes(branch: string, sha: string, bytes: Uint8Array): void {
            setBranch(branch, sha, Buffer.from(bytes).toString('utf8'));
            rawFiles.set(sha, bytes);
        }

        it('reads the bytes instead of the text, and a UTF-8 file reads as its text does', async () => {
            const reading = withBytes();
            await seedState();
            setBranchBytes('main', SHA_A, Buffer.from(validDocument(), 'utf8'));

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('valid');
            expect(outcome.applied).toBe(true);
            expect(getFileBytes).toHaveBeenCalledWith(
                'ever-co',
                'demo-app',
                '.works/works.yml',
                expect.anything(),
                SHA_A,
                APP_SPEC_FILE_MAX_BYTES,
            );
            expect(getFileContent).not.toHaveBeenCalled();
        });

        it('refuses a version 2 file at its first byte that is not UTF-8 (the switch on)', async () => {
            process.env[SWITCH] = 'true';
            const reading = withBytes();
            await seedState();
            setBranchBytes(
                'main',
                SHA_A,
                Buffer.concat([Buffer.from(version2Document, 'utf8'), latin1Comment]),
            );

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('invalid');
            const issues = (await stored()).issues ?? [];
            expect(issues).toHaveLength(1);
            expect(issues[0]).toMatchObject({
                code: 'yaml_syntax',
                params: { reason: 'NOT_UTF8', line: 7, column: 6 },
            });
        });

        it('reads the same version 2 text as before when it comes as a string (no bytes to tell)', async () => {
            process.env[SWITCH] = 'true';
            await seedState();
            setBranch(
                'main',
                SHA_A,
                Buffer.concat([Buffer.from(version2Document, 'utf8'), latin1Comment]).toString(
                    'utf8',
                ),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.errorCount).toBe(0);
            expect(getFileContent).toHaveBeenCalledTimes(1);
        });

        it('reads a version 1 file that is not UTF-8 as today, each such byte a U+FFFD', async () => {
            process.env[SWITCH] = 'true';
            const reading = withBytes();
            await seedState();
            setBranchBytes(
                'main',
                SHA_A,
                Buffer.concat([Buffer.from(`${validDocument()}\n`, 'utf8'), latin1Comment]),
            );

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('valid');
            expect(outcome.applied).toBe(true);
        });

        it('records a missing file when the bytes read finds none', async () => {
            const reading = withBytes();
            await seedState();
            rawFiles.set(SHA_A, null);

            await reading.evaluate(WORK);

            expect(await stored()).toMatchObject({
                validationStatus: 'missing',
                fileState: 'missing',
            });
            expect(getFileContent).not.toHaveBeenCalled();
        });

        it('refuses a file over the limit as too large, with its size, never as a missing file', async () => {
            const reading = withBytes();
            await seedState();
            const large = Buffer.concat([
                Buffer.from(`${validDocument()}\n# `, 'utf8'),
                Buffer.alloc(1_500_000, 0x61),
                Buffer.from('\n', 'utf8'),
            ]);
            setBranchBytes('main', SHA_A, large);

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('invalid');
            const row = await stored();
            expect(row.fileState).toBe('present');
            expect(row.headFileHash).toBeNull();
            expect(row.issues ?? []).toEqual([
                expect.objectContaining({
                    code: 'file_too_large',
                    params: expect.objectContaining({
                        bytes: large.length,
                        maxBytes: APP_SPEC_FILE_MAX_BYTES,
                    }),
                }),
            ]);
        });

        it('refuses a 90 MB file on the size the provider answered, without its bytes', async () => {
            const reading = withBytes(async () => ({ size: 90_000_000, bytes: null }));
            await seedState();

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('invalid');
            expect(getFileBytes).toHaveBeenCalledWith(
                'ever-co',
                'demo-app',
                '.works/works.yml',
                expect.anything(),
                SHA_A,
                APP_SPEC_FILE_MAX_BYTES,
            );
            expect(getFileContent).not.toHaveBeenCalled();
            const row = await stored();
            expect(row.fileState).toBe('present');
            expect(row.issues ?? []).toEqual([
                expect.objectContaining({
                    code: 'file_too_large',
                    params: expect.objectContaining({
                        bytes: 90_000_000,
                        maxBytes: APP_SPEC_FILE_MAX_BYTES,
                    }),
                }),
            ]);
            await expect(reading.hasValidAppSpec(WORK, SHA_A)).resolves.toBe(false);
        });

        it('takes an empty file (0 bytes) as missing, as the text read does', async () => {
            await seedState();
            setBranch('main', SHA_A, '');
            await service.evaluate(WORK);
            const throughText = await stored();

            await dataSource.getRepository(WorkAppSpecState).clear();
            const reading = withBytes();
            await seedState();
            rawFiles.set(SHA_A, new Uint8Array(0));
            await reading.evaluate(WORK);
            const throughBytes = await stored();

            expect(throughText).toMatchObject({
                validationStatus: 'missing',
                fileState: 'missing',
            });
            expect(throughBytes).toMatchObject({
                validationStatus: throughText.validationStatus,
                fileState: throughText.fileState,
                appSpecVersion: throughText.appSpecVersion,
                issues: throughText.issues,
            });
            expect(getFileBytes).toHaveBeenCalledTimes(1);
        });

        it('reads the text as before when the provider has no bytes read (the facade answers undefined)', async () => {
            const reading = withBytes(async () => undefined);
            await seedState();

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('valid');
            expect(getFileBytes).toHaveBeenCalledTimes(1);
            expect(getFileContent).toHaveBeenCalledTimes(1);
        });

        it('is unreadable, not missing, when the bytes read fails', async () => {
            const reading = withBytes(async () => {
                throw new Error('rate limited');
            });
            await seedState();

            const outcome = await reading.evaluate(WORK);

            expect(outcome.validationStatus).toBe('unreadable');
            expect(getFileContent).not.toHaveBeenCalled();
        });
    });

    describe('ordering — an older evaluation never overwrites a newer result (FR-22, ACC-03-12)', () => {
        it('writes nothing, records nothing and emits nothing when its sequence has been superseded', async () => {
            await seedState();
            // The request this (older) job will claim.
            await service.requestEvaluation(WORK, 'push');

            // A NEWER evaluation finished first: it wrote with seq 5.
            const newerSpec = { display: { name: 'newer' } };
            const wrote = await states.writeEvaluation(WORK, 5, {
                trigger: 'manual',
                headCommitSha: SHA_B,
                headSpecHash: hashAppSpec(newerSpec),
                validationStatus: 'valid',
                errorCount: 0,
                warningCount: 0,
                issues: [],
                effectiveCommitSha: SHA_B,
                effectiveSpecHash: hashAppSpec(newerSpec),
                effectiveSpec: newerSpec as AppSpec,
            });
            expect(wrote).toBe(true);

            const outcome = await service.evaluate(WORK);

            expect(outcome.written).toBe(false);
            expect(outcome.superseded).toBe(true);
            // The newer result is untouched…
            const row = await stored();
            expect(row.evaluatedSeq).toBe(5);
            expect(row.headCommitSha).toBe(SHA_B);
            expect(row.effectiveSpec).toEqual(newerSpec);
            // …and the loser published nothing: no Activity, no event.
            expect(activityLog).not.toHaveBeenCalled();
            expect(emitted).toEqual([]);
        });
    });

    // ── the applied event ───────────────────────────────────────────────────

    describe('app.spec.applied — once per effective-hash transition (FR-21)', () => {
        it('emits exactly one event for one transition, with the contract’s payload fields', async () => {
            await seedState();

            await service.evaluate(WORK);

            expect(emitted).toHaveLength(1);
            const event = emitted[0];
            expect(event).toBeInstanceOf(AppSpecAppliedEvent);
            expect(event.workId).toBe(WORK);
            expect(event.commitSha).toBe(SHA_A);
            expect(event.previousCommitSha).toBeNull();
            expect(event.specHash).toHaveLength(64);
            expect(event.changedBlocks).toEqual(
                expect.arrayContaining(['source', 'build', 'components']),
            );
            expect(event.addedDependencies).toEqual(['postgres']);
            expect(event.changedEnvNames).toEqual(['DATABASE_URL']);
        });

        it('does not emit twice for a transition that changes both the head and the effective spec', async () => {
            await seedState();
            await service.evaluate(WORK);

            setBranch(
                'main',
                SHA_B,
                validDocument({ build: { strategy: 'image', image: 'nginx:1.27' } }),
            );
            const outcome = await service.evaluate(WORK);

            expect(outcome.applied).toBe(true);
            expect(emitted).toHaveLength(2);
            expect(emitted[1].previousCommitSha).toBe(SHA_A);
            expect(emitted[1].changedBlocks).toEqual(['build']);
        });

        it('reports the dependency, env and block deltas between the two effective specs', async () => {
            await seedState();
            await service.evaluate(WORK);

            setBranch(
                'main',
                SHA_B,
                validDocument({
                    dependencies: { postgres: { version: '16' }, redis: { version: '7' } },
                    env: [
                        { name: 'DATABASE_URL', secret: true, from: 'deps.postgres.url' },
                        { name: 'REDIS_URL', secret: true, from: 'deps.redis.url' },
                        { name: 'FEATURE_FLAG', value: '1' },
                    ],
                    checks: [{ name: 'type-check', command: 'pnpm type-check' }],
                }),
            );

            await service.evaluate(WORK);

            expect(emitted).toHaveLength(2);
            expect(emitted[1].addedDependencies).toEqual(['redis']);
            expect(emitted[1].changedEnvNames).toEqual(['REDIS_URL', 'FEATURE_FLAG']);
            expect(emitted[1].changedBlocks).toEqual(
                expect.arrayContaining(['dependencies', 'env', 'checks']),
            );
            expect(emitted[1].changedBlocks).not.toContain('source');
        });

        it('never carries a secret VALUE — names and hashes only (R8)', async () => {
            await seedState();
            await service.evaluate(WORK);

            const serialised = JSON.stringify(emitted[0]);
            expect(serialised).not.toContain('deps.postgres.url"');
            expect(serialised).toContain('DATABASE_URL');
        });

        it('emits nothing when no EventEmitter2 is bound, and says so', async () => {
            await seedState();
            const bare = new AppSpecService(
                states,
                { getLatestCommit, getFileContent } as unknown as GitFacadeService,
                locks,
                { findById: findWork } as unknown as WorkRepository,
                { log: activityLog } as unknown as ActivityLogService,
            );

            const outcome = await bare.evaluate(WORK);

            expect(outcome.applied).toBe(true);
            expect(outcome.eventEmitted).toBe(false);
            expect(emitted).toEqual([]);
            // The write still happened: the missing bus never fails an evaluation.
            expect((await stored()).effectiveSpecHash).toHaveLength(64);
        });
    });

    // ── the lock and the pass loop ──────────────────────────────────────────

    describe('the per-Work lock (plan §2.3:178)', () => {
        it('answers locked, writing nothing, when another evaluation holds the lock', async () => {
            await seedState();

            const held = await locks.runExclusive(appSpecEvaluateLockKey(WORK), async () => {
                return service.evaluate(WORK);
            });

            expect(held.acquired).toBe(true);
            expect(held.result?.status).toBe('locked');
            expect(held.result?.written).toBe(false);
            expect(getLatestCommit).not.toHaveBeenCalled();
            const row = await stored();
            expect(row.headCommitSha).toBeNull();
        });

        it('settles a trigger that arrived DURING the run: the pass loop leaves the row not pending', async () => {
            await seedState();

            // A trigger lands while the first pass is reading the file.
            let injected = false;
            getFileContent.mockImplementation(async () => {
                if (!injected) {
                    injected = true;
                    await states.requestEvaluation(WORK);
                }
                return { content: validDocument(), encoding: 'utf-8' };
            });

            const outcome = await service.evaluate(WORK);

            expect(outcome.passes).toBe(2);
            const row = await stored();
            expect(Number(row.evaluatedSeq)).toBe(Number(row.requestedSeq));
            expect(outcome.written).toBe(true);
        });

        it('never runs more passes than the bound', async () => {
            await seedState();
            // Every pass is followed by another request: the loop must still stop.
            getFileContent.mockImplementation(async () => {
                await states.requestEvaluation(WORK);
                return { content: validDocument(), encoding: 'utf-8' };
            });

            const outcome = await service.evaluate(WORK);

            expect(outcome.passes).toBe(APP_SPEC_EVALUATE_MAX_PASSES);
        });
    });

    // ── the tracked branch move (FR-16) ─────────────────────────────────────

    describe('the tracked branch move (FR-16)', () => {
        it('adopts a branch a valid head declares, when that branch declares the same branch', async () => {
            await seedState();
            setBranch(
                'trunk',
                SHA_TRUNK,
                validDocument({
                    source: {
                        relation: 'fork',
                        upstream: { repo: 'calcom/cal.diy' },
                        branch: 'trunk',
                    },
                }),
            );
            setBranch(
                'main',
                SHA_A,
                validDocument({
                    source: {
                        relation: 'fork',
                        upstream: { repo: 'calcom/cal.diy' },
                        branch: 'trunk',
                    },
                }),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.trackedBranchMoved).toBe(true);
            expect(outcome.passes).toBe(2);
            const row = await stored();
            expect(row.trackedBranch).toBe('trunk');
            expect(row.headCommitSha).toBe(SHA_TRUNK);
        });

        it('refuses the move and records tracked_branch_missing when the declared branch does not exist', async () => {
            await seedState();
            setBranch(
                'main',
                SHA_A,
                validDocument({
                    source: {
                        relation: 'fork',
                        upstream: { repo: 'calcom/cal.diy' },
                        branch: 'nope',
                    },
                }),
            );

            const outcome = await service.evaluate(WORK);

            expect(outcome.trackedBranchMoved).toBe(false);
            const row = await stored();
            expect(row.trackedBranch).toBe('main');
            expect(row.lastEvaluationError).toBe('tracked_branch_missing');
        });

        it('refuses the move when the declared branch’s own spec declares a different branch', async () => {
            await seedState();
            setBranch(
                'trunk',
                SHA_TRUNK,
                validDocument({
                    source: {
                        relation: 'fork',
                        upstream: { repo: 'calcom/cal.diy' },
                        branch: 'main',
                    },
                }),
            );
            setBranch(
                'main',
                SHA_A,
                validDocument({
                    source: {
                        relation: 'fork',
                        upstream: { repo: 'calcom/cal.diy' },
                        branch: 'trunk',
                    },
                }),
            );

            await service.evaluate(WORK);

            const row = await stored();
            expect(row.trackedBranch).toBe('main');
            expect(row.lastEvaluationError).toBe('tracked_branch_missing');
        });
    });

    // ── getState and the lazy head check (ACC-03-14) ────────────────────────

    describe('getState — the 60-second lazy head check (FR-19(d), ACC-03-14)', () => {
        it('checks the head once on the first read and schedules an evaluation when it moved', async () => {
            await seedState();

            const first = await service.getState(WORK, { now });

            expect(first.status).toBe('ok');
            expect(first.lazyCheck.checked).toBe(true);
            expect(first.lazyCheck.headChanged).toBe(true);
            expect(first.lazyCheck.requested).toBe(true);
            expect(getLatestCommit).toHaveBeenCalledTimes(1);
        });

        it('does not check again inside the 60-second window, however many reads arrive', async () => {
            await seedState();
            await service.getState(WORK, { now });

            const reads = [];
            for (let index = 0; index < 5; index += 1) {
                nowMs = BASE + 1_000 * (index + 1);
                reads.push(await service.getState(WORK, { now }));
            }

            expect(reads.every((read) => read.lazyCheck.checked === false)).toBe(true);
            expect(reads.every((read) => read.lazyCheck.reason === 'checkedRecently')).toBe(true);
            expect(getLatestCommit).toHaveBeenCalledTimes(1);
        });

        it('checks again once the window has passed, and only schedules when the head really moved', async () => {
            await seedState();
            // The lazy check's request runs in-process (no runtime), so the row
            // carries the head it just read — which is what the NEXT comparison is
            // against.
            dispatchAppSpecEvaluate.mockResolvedValue(null);
            await service.getState(WORK, { now });
            expect((await stored()).headCommitSha).toBe(SHA_A);

            nowMs = BASE + APP_SPEC_LAZY_HEAD_CHECK_MS;
            const second = await service.getState(WORK, { now });
            expect(second.lazyCheck.checked).toBe(true);
            expect(second.lazyCheck.headChanged).toBe(false);
            expect(second.lazyCheck.requested).toBe(false);

            // A real push: the head moves and the next check schedules an evaluation.
            setBranch('main', SHA_B, validDocument());
            nowMs = BASE + APP_SPEC_LAZY_HEAD_CHECK_MS * 2;
            const third = await service.getState(WORK, { now });
            expect(third.lazyCheck.checked).toBe(true);
            expect(third.lazyCheck.headChanged).toBe(true);
            expect(third.lazyCheck.requested).toBe(true);
        });

        it('publishes evaluationPending from the sequences, not from a flag', async () => {
            await seedState();
            await service.requestEvaluation(WORK, 'push');
            dispatchAppSpecEvaluate.mockResolvedValue('run-1');

            const pending = await service.getState(WORK, { now: () => BASE + 1 });
            expect(pending.evaluationPending).toBe(true);
        });

        it('reports no_state for a Work with no row, and checks nothing', async () => {
            const read = await service.getState(WORK_2, { now });

            expect(read.status).toBe('no_state');
            expect(read.state).toBeNull();
            expect(read.lazyCheck.checked).toBe(false);
            expect(getLatestCommit).not.toHaveBeenCalled();
        });

        it('never throws when the head cannot be read; it names the reason', async () => {
            await seedState();
            getLatestCommit.mockRejectedValueOnce(new Error('offline'));

            const read = await service.getState(WORK, { now });

            expect(read.status).toBe('ok');
            expect(read.lazyCheck.checked).toBe(true);
            expect(read.lazyCheck.reason).toBe('headUnreadable');
            expect(read.lazyCheck.requested).toBe(false);
        });
    });

    // ── refreshIfHeadMoved (live e2e 2026-10-18) ────────────────────────────

    describe('refreshIfHeadMoved — the in-process refresh a Build request runs first', () => {
        it('re-evaluates IN THIS PROCESS when the tracked head moved past the stored head', async () => {
            await seedState();
            // The pre-merge head had no `.works/works.yml` (a Link waiting on its setup PR).
            setBranch('main', SHA_A, null);
            await service.evaluate(WORK);
            expect(await stored()).toMatchObject({
                headCommitSha: SHA_A,
                validationStatus: 'missing',
            });

            // The setup pull request merged: `main` moved to a commit with a valid spec.
            setBranch('main', SHA_B, validDocument());
            dispatchAppSpecEvaluate.mockClear();

            const outcome = await service.refreshIfHeadMoved(WORK);

            expect(outcome).toMatchObject({
                refreshed: true,
                headCommitSha: SHA_B,
                previousHeadCommitSha: SHA_A,
                reason: null,
            });
            // No worker involved — the evaluation ran here.
            expect(dispatchAppSpecEvaluate).not.toHaveBeenCalled();
            expect(await stored()).toMatchObject({
                headCommitSha: SHA_B,
                effectiveCommitSha: SHA_B,
            });
            expect(emitted).toHaveLength(1);
        });

        it('reads the head once and evaluates nothing when it has not moved', async () => {
            await seedState();
            await service.evaluate(WORK);
            getLatestCommit.mockClear();
            getFileContent.mockClear();

            const outcome = await service.refreshIfHeadMoved(WORK);

            expect(outcome).toMatchObject({ refreshed: false, reason: 'unchanged' });
            expect(getLatestCommit).toHaveBeenCalledTimes(1);
            expect(getFileContent).not.toHaveBeenCalled();
        });

        it('never throws: no row, and an unreadable head, are named', async () => {
            await expect(service.refreshIfHeadMoved(WORK_2)).resolves.toMatchObject({
                refreshed: false,
                reason: 'no_state',
            });

            await seedState();
            getLatestCommit.mockRejectedValueOnce(new Error('offline'));
            await expect(service.refreshIfHeadMoved(WORK)).resolves.toMatchObject({
                refreshed: false,
                reason: 'headUnreadable',
            });
        });
    });

    // ── getEffectiveSpec ────────────────────────────────────────────────────

    describe('getEffectiveSpec (FR-19(g), plan §2.3:195-198)', () => {
        it('answers from the stored effective spec without a provider read', async () => {
            await seedState();
            await service.evaluate(WORK);
            getLatestCommit.mockClear();
            getFileContent.mockClear();

            const read = await service.getEffectiveSpec(WORK);

            expect(read?.status).toBe('valid');
            expect(read?.source).toBe('stored');
            expect(read?.commitSha).toBe(SHA_A);
            expect(read?.specHash).toHaveLength(64);
            expect(read?.spec).toBeTruthy();
            expect(getLatestCommit).not.toHaveBeenCalled();
            expect(getFileContent).not.toHaveBeenCalled();
        });

        it('answers from the store for the effective commit asked for, and reads any other commit', async () => {
            await seedState();
            await service.evaluate(WORK);
            getFileContent.mockClear();

            const storedRead = await service.getEffectiveSpec(WORK, SHA_A);
            expect(storedRead?.source).toBe('stored');
            expect(getFileContent).not.toHaveBeenCalled();

            const otherRead = await service.getEffectiveSpec(WORK, SHA_B);
            expect(otherRead?.source).toBe('read');
            expect(otherRead?.status).toBe('missing');
        });

        it('rebuilds the value in memory when the cache column is empty, and writes nothing', async () => {
            await seedState();
            await service.evaluate(WORK);
            // A row written before the cache existed: the commit is known, the spec is not.
            await dataSource
                .getRepository(WorkAppSpecState)
                .update({ workId: WORK }, { effectiveSpec: null });
            getFileContent.mockClear();

            const read = await service.getEffectiveSpec(WORK);

            expect(read?.status).toBe('valid');
            expect(read?.source).toBe('stored');
            expect(read?.commitSha).toBe(SHA_A);
            expect(getFileContent).toHaveBeenCalledWith(
                'ever-co',
                'demo-app',
                '.works/works.yml',
                expect.anything(),
                SHA_A,
            );
            // Nothing was written back.
            expect((await stored()).effectiveSpec).toBeNull();
        });

        it('answers null for a Work with no App spec state at all', async () => {
            expect(await service.getEffectiveSpec(WORK_2)).toBeNull();
        });

        it('reports unreadable — not invalid — when the repository cannot be resolved', async () => {
            await seedState();
            findWork.mockResolvedValue(null);

            const read = await service.getEffectiveSpec(WORK, SHA_A);

            expect(read?.status).toBe('unreadable');
            expect(read?.spec).toBeNull();
        });
    });

    // ── validateDraft ───────────────────────────────────────────────────────

    describe('validateDraft (plan §2.7:382, §4.1:548)', () => {
        it('validates text without storing anything', async () => {
            await seedState();

            const result = await service.validateDraft(WORK, validDocument());

            expect(result.status).toBe('valid');
            expect(result.errorCount).toBe(0);
            const row = await stored();
            expect(row.headCommitSha).toBeNull();
            expect(row.validationStatus).toBe('missing');
            expect(activityLog).not.toHaveBeenCalled();
            expect(emitted).toEqual([]);
        });

        it('returns the issues for text that does not validate, and stores nothing', async () => {
            await seedState();

            const result = await service.validateDraft(
                WORK,
                validDocument({ build: { strategy: 'image' } }, ['components']),
            );

            expect(result.status).toBe('invalid');
            expect(result.issues.length).toBeGreaterThan(0);
            expect((await stored()).validationStatus).toBe('missing');
        });

        it('never throws on text that is not YAML at all', async () => {
            await seedState();

            const result = await service.validateDraft(WORK, 'spec: [unclosed');

            expect(result.status).toBe('invalid');
            expect(result.errorCount).toBeGreaterThan(0);
        });
    });

    // ── parseDraft (APW-08 T17's head-spec read) ────────────────────

    describe('parseDraft — the same verdict, keeping the document', () => {
        it('answers the parsed spec beside the verdict', async () => {
            // APW-08's change guard compares two `AppSpec`s
            // (`diffGuardedSpecBlocks`), and a comparison needs two documents
            // rather than two verdicts.
            await seedState();

            const result = await service.parseDraft(WORK, validDocument());

            expect(result.status).toBe('valid');
            expect(result.spec).not.toBeNull();
            // `AppSpec` is the `spec:` BLOCK, not the whole document — it has
            // `source` / `display` / `agents` at its top level and no `kind`.
            // That is why `isProtectedPath(spec, path)` reads
            // `spec.display.protectedPaths` directly.
            expect(result.spec).toHaveProperty('source');
            expect(result.spec).not.toHaveProperty('kind');
        });

        it('answers a NULL spec for a document with errors, by APW-03\u2019s own rule', async () => {
            // Not an oversight and not a parse failure: this document parses.
            // `app-spec.validate.ts:200-209` says `spec` is non-null *only when
            // the document has zero errors* — FR-20 — and that *"the best-effort
            // copy the rules ran on is deliberately not exposed: treating it as
            // 'the spec' is exactly the mistake strictness exists to prevent"*.
            //
            // It lines up exactly with what APW-08's guard needs: a head spec
            // that does not validate arrives as `null`, which the guard already
            // treats as "read and invalid" and refuses on.
            await seedState();

            const result = await service.parseDraft(
                WORK,
                validDocument({ build: { strategy: 'image' } }, ['components']),
            );

            expect(result.status).toBe('invalid');
            expect(result.errorCount).toBeGreaterThan(0);
            expect(result.spec).toBeNull();
        });

        it('answers a null spec for text that is not YAML at all', async () => {
            await seedState();

            const result = await service.parseDraft(WORK, 'spec: [unclosed');

            expect(result.status).toBe('invalid');
            expect(result.spec).toBeNull();
        });

        it('gives validateDraft the IDENTICAL verdict — one validation path', async () => {
            await seedState();
            const text = validDocument();

            const parsed = await service.parseDraft(WORK, text);
            const validated = await service.validateDraft(WORK, text);
            const { spec: _dropped, ...verdict } = parsed;

            expect(validated).toEqual(verdict);
        });

        it('validateDraft does NOT carry the spec — it is an HTTP response', async () => {
            // `AppSpecDraftValidationDto implements AppSpecDraftValidation` and is
            // returned by `POST /api/works/:id/app-spec/validate`. Widening that
            // interface would push a member's whole App spec into a response that
            // exists to say whether their draft parses.
            await seedState();

            const validated = await service.validateDraft(WORK, validDocument());

            expect(validated).not.toHaveProperty('spec');
        });
    });

    // ── hasValidAppSpec (ACC-03-57, FR-89) ──────────────────────────────────

    describe('hasValidAppSpec (FR-89, ACC-03-57)', () => {
        it('answers false for an absent file', async () => {
            await seedState();
            files.set(SHA_B, null);

            expect(await service.hasValidAppSpec(WORK, SHA_B)).toBe(false);
        });

        it('answers false for a source-only file', async () => {
            await seedState();
            setBranch('main', SHA_B, sourceOnlyDocument());

            expect(await service.hasValidAppSpec(WORK, SHA_B)).toBe(false);
        });

        it('answers false for a source-only file carrying an x- extension key', async () => {
            await seedState();
            setBranch('main', SHA_B, sourceOnlyDocument("    x-note: 'still source only'\n"));

            expect(await service.hasValidAppSpec(WORK, SHA_B)).toBe(false);
        });

        it('answers true for a valid spec with a build and components', async () => {
            await seedState();

            expect(await service.hasValidAppSpec(WORK, SHA_A)).toBe(true);
        });

        it('answers false for the same spec with an R1/R2 error', async () => {
            await seedState();
            setBranch(
                'main',
                SHA_B,
                validDocument({ build: { strategy: 'image' } }, ['components']),
            );

            expect(await service.hasValidAppSpec(WORK, SHA_B)).toBe(false);
        });

        it('answers false for a document that does not select kind app', async () => {
            await seedState();
            setBranch('main', SHA_B, validDocument().replace('kind: app', 'kind: website'));

            expect(await service.hasValidAppSpec(WORK, SHA_B)).toBe(false);
        });

        it('answers from the commit while the evaluation state still reads missing (ACC-03-57)', async () => {
            await seedState();
            const row = await stored();
            expect(row.validationStatus).toBe('missing');

            expect(await service.hasValidAppSpec(WORK, SHA_A)).toBe(true);
            // It never consulted the state row: the predicate is about the commit.
            expect((await stored()).validationStatus).toBe('missing');
        });

        it('writes nothing and records nothing', async () => {
            await seedState();

            await service.hasValidAppSpec(WORK, SHA_A);

            expect(activityLog).not.toHaveBeenCalled();
            expect(emitted).toEqual([]);
            const row = await stored();
            expect(row.headCommitSha).toBeNull();
            expect(Number(row.evaluatedSeq)).toBe(0);
        });

        it('answers false rather than throwing when the provider fails', async () => {
            await seedState();
            getFileContent.mockRejectedValueOnce(new Error('boom'));

            expect(await service.hasValidAppSpec(WORK, SHA_A)).toBe(false);
        });

        it('answers false for an empty workId or commitSha', async () => {
            await seedState();

            expect(await service.hasValidAppSpec(WORK, '')).toBe(false);
            expect(await service.hasValidAppSpec('', SHA_A)).toBe(false);
        });
    });

    // ── the work context ────────────────────────────────────────────────────

    describe('the Work context (README §1’s repository-role note)', () => {
        it('reads the Work Repository (website role) and the Work owner’s token, never the data role', async () => {
            await seedState();

            await service.evaluate(WORK);

            const options = (getLatestCommit.mock.calls[0] as unknown[])[3] as Record<
                string,
                unknown
            >;
            expect((getLatestCommit.mock.calls[0] as unknown[])[0]).toBe('ever-co');
            expect((getLatestCommit.mock.calls[0] as unknown[])[1]).toBe('demo-app');
            expect(options.userId).toBe(USER);
            expect(options.providerId).toBe('github');
            expect(options.workId).toBe(WORK);
        });

        it('reports repositoryUnresolved rather than reading a repository it cannot name', async () => {
            await seedState();
            findWork.mockResolvedValue({
                id: WORK,
                userId: USER,
                gitProvider: 'github',
                getRepoOwner: () => '',
                getWebsiteRepo: () => '',
            } as unknown as AppSpecWorkContext);

            const outcome = await service.evaluate(WORK);

            expect(outcome.status).toBe('work_missing');
            expect(getLatestCommit).not.toHaveBeenCalled();
        });

        it('stamps the Activity row with the Work owner and its scope (R-34)', async () => {
            await seedState();

            await service.evaluate(WORK);

            const row = activityRows()[0];
            expect(row.userId).toBe(USER);
            expect(row.workId).toBe(WORK);
            expect(row.actionType).toBe('app_spec');
            expect(row.organizationId).toBe(ORG);
        });

        it('writes no row and counts the loss when the Work has no resolvable owner (R-34)', async () => {
            await seedState();
            findWork.mockResolvedValue({
                id: WORK,
                userId: '',
                gitProvider: 'github',
                sourceRepository: {
                    type: 'app_fork',
                    relatedRepositories: { website: { owner: 'ever-co', repo: 'demo-app' } },
                },
                getRepoOwner: () => 'ever-co',
                getWebsiteRepo: () => 'demo-app',
            } as unknown as AppSpecWorkContext);

            const outcome = await service.evaluate(WORK);

            expect(outcome.written).toBe(true);
            expect(outcome.activityRecorded).toBe(false);
            expect(activityLog).not.toHaveBeenCalled();
        });
    });
});
