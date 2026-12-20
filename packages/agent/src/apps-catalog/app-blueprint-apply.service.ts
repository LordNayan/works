/**
 * APW-03 T28 — `AppBlueprintApplyService`, the binding of `APP_BLUEPRINT_APPLY_SERVICE`.
 *
 * A Fork / private-copy / Link App Work whose source record names a Blueprint
 * (`sourceRepository.blueprintId`) gets the Blueprint's `.works/works.yml` composed into
 * its own Work Repository, together with the `source` block APW-01's ready handler writes.
 *
 * ## How the two halves cooperate (decision 2026-10-17, lane aw-catalog)
 *
 * The plan (§2.5) describes a queued `app-blueprint-apply` job that commits on its own
 * and reports back through APW-02's `APP_SOURCE_APPLY_REPORTER` — a port that was never
 * written. Rather than add a second writer of `.works/works.yml` plus a missing reporter,
 * the apply is done **inline, through the ready handler's own landing path**:
 *
 *  1. `compose(…)` reads the Blueprint (explicit path, `ever-works/<id>-template`, through
 *     {@link AppBlueprintResolverService} — the same SSRF-contained, public-only,
 *     topic-checked read the catalog adapter uses) **at a commit**: the one its
 *     `v<version>` tag points to for the version recorded at create time, else the
 *     default branch's head resolved to its sha (`catalog.md` §1.3 "The platform applies
 *     the sha, never a branch"; plan §2.5 step 1 — no sha ⇒ `blueprintShaMissing`, nothing
 *     written). It edits the Blueprint's own TEXT (`patchWorksYamlText`): only the
 *     platform-owned fields change — `spec.blueprint.sha` is stamped with that commit and,
 *     for a `link`, GAP-02 drops `upstreamSync` and forces `upstreamPullRequests.enabled:
 *     false` (the dropped keys are reported) — so the Blueprint's comments, order and
 *     layout reach the Work Repository unchanged. When the Work Repository's file already
 *     holds an App spec, the Blueprint is MERGED into it (`mergeAppSpecDocuments`, the
 *     member's values win every conflict, which is annotated) and marked for review
 *     (FR-46: "an existing spec … MUST open a pull request"; APW-01 FR-29: "any other
 *     content already in that file MUST be preserved"). It persists the match on the App
 *     spec state row (`markBlueprintMatched`, FR-82's once-only guard) plus
 *     `blueprintRepo`/`blueprintSha`/`displayName` (FR-63) — the sha is the base a later
 *     upgrade merges from.
 *  2. `AppSourceInitializerService` uses that text as the base document of its minimal
 *     path, setting `spec.source` field by field in the same text, so the Blueprint spec
 *     and `spec.source` land in ONE `commitFiles` commit on a repository this Work created
 *     with no App spec of its own (R-4, no clone), or ONE setup pull request on anything
 *     else (a Link, an existing spec — nothing is ever pushed over them).
 *  3. `recordOutcome(…)` stores `blueprintApplyStatus` / `blueprintApplyRef` and writes
 *     `app.blueprint.applied` / `app.blueprint.apply_failed` Activity.
 *
 * Step 1 also records `app.blueprint.matched` (T53) the first time a Work is matched to
 * a Blueprint version, so the Activity order is matched, then applied / apply_failed;
 * step 3 emits the `app.blueprint.apply_finished` telemetry event (T49).
 *
 * `request(…)` — the signature the ready handler was written against — is kept for every
 * other caller (an explicit re-apply). It answers `applyInProgress` while another apply
 * is in flight, a §4.2 code on refusal, and `{ status: 'composed' }` otherwise; the
 * handler prefers `compose` whenever the bound service has it.
 *
 * Every collaborator is `@Optional()` and the App spec state repository is looked up
 * lazily (`ModuleRef`, `strict: false`), because this class is declared in the agent
 * `AppWorksModule`, which deliberately does not import `AppSpecModule` (see that module's
 * docstring) — the API graph provides the repository, bare specs do not.
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
    AppBlueprintApplyRef,
    AppSourceRecord,
    BlueprintMatchSource,
} from '@ever-works/contracts';
import { APP_SOURCE_SPEC_KIND } from '@ever-works/contracts';
import { parseWorksYaml } from '../works-config/works-yaml';
import {
    patchWorksYamlText,
    WorksYamlNotWritableError,
    type WorksYamlChange,
    type WorksYamlNotWritable,
} from '../works-config/works-yaml-patch';
import { notWritableDetails, notWritableSummary } from '../works-config/works-yaml-change-summary';
import { mergeAppSpecDocuments, renderMergedAppSpecText } from './app-spec-merge';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { ActivityStatus, type ActivityActionType } from '../entities/activity-log.types';
import { WorkRepository } from '../database/repositories/work.repository';
import { WorkAppSpecStateRepository } from '../database/repositories/work-app-spec-state.repository';
import {
    declaredKind,
    relationOf,
    type AppBlueprintApplyCapability,
    type AppBlueprintApplyOutcome,
} from '../app-works/app-source-initializer.service';
import { getOptionalProvider } from '../utils/optional-provider.util';
import {
    AppBlueprintResolverService,
    AppsCatalogCredentialUnavailableError,
} from './app-blueprint-resolver.service';
import { APP_SPEC_TELEMETRY_EVENTS, AppSpecTelemetry } from '../app-spec/app-spec-telemetry.port';

/** R-2's Activity family for this epic's Blueprint rows (a local constant, like `app_source`). */
export const APP_BLUEPRINT_ACTIVITY_ACTION_TYPE = 'app_blueprint';

/** CONTRACTS §6 names. */
export const APP_BLUEPRINT_ACTIVITY_EVENTS = {
    /**
     * APW-03 T53 (FR-82) — recorded once per `(workId, blueprintId, version)`, when
     * `markBlueprintMatched` answers `true`, and always BEFORE `applied` / `apply_failed`
     * (the match is recorded by `compose`, the landing after it).
     */
    matched: 'app.blueprint.matched',
    applied: 'app.blueprint.applied',
    applyFailed: 'app.blueprint.apply_failed',
} as const;

/** The summary of a failed `app.blueprint.apply_failed` Activity entry. */
const BLUEPRINT_FAILED_SUMMARY = 'The Blueprint could not be applied to the Work Repository';

/** The §4.2 refusal codes this service answers with. */
export const APP_BLUEPRINT_APPLY_CODES = {
    applyInProgress: 'applyInProgress',
    blueprintNotFound: 'blueprintNotFound',
    workNotFound: 'workNotFound',
    catalogUnavailable: 'catalogUnavailable',
    blueprintUnparseable: 'blueprintUnparseable',
    /** Plan §2.5 step 1: no commit could be named for the Blueprint — nothing is written. */
    blueprintShaMissing: 'blueprintShaMissing',
    /** The Work Repository's own `.works/works.yml` cannot be read, so it cannot be kept. */
    worksYmlUnparseable: 'worksYmlUnparseable',
    /** The Work Repository's `.works/works.yml` declares another kind: it is left as it is. */
    worksYmlOtherKind: 'worksYmlOtherKind',
    /**
     * The Blueprint's `.works/works.yml` parses, but a field the apply writes cannot be
     * written by changing its text only (APW-18): it is reached through a YAML alias
     * (`aliased_value`) or only writing the file anew could make the change
     * (`not_spliceable`). Nothing is written; the refusal carries the change. The ready
     * handler's `works_yml_not_writable`, in this service's spelling.
     */
    worksYmlNotWritable: 'worksYmlNotWritable',
} as const;

/**
 * Why the Work Repository's current `.works/works.yml` cannot take a Blueprint, or `null`:
 * unreadable (not YAML, or not a mapping) or of another kind ({@link declaredKind}, as the
 * ready handler reads it). An absent or empty file takes it.
 */
function refuseCurrentFile(current: string): { code: string } | { document: unknown } {
    if (current.trim() === '') {
        return { document: null };
    }
    let document: unknown;
    try {
        document = parseWorksYaml(current);
    } catch {
        return { code: APP_BLUEPRINT_APPLY_CODES.worksYmlUnparseable };
    }
    if (!isRecord(document)) {
        return { code: APP_BLUEPRINT_APPLY_CODES.worksYmlUnparseable };
    }
    const kind = declaredKind(document);
    return kind && kind !== APP_SOURCE_SPEC_KIND
        ? { code: APP_BLUEPRINT_APPLY_CODES.worksYmlOtherKind }
        : { document };
}

/**
 * The `spec` keys a file may hold and still count as holding NO App spec of its own
 * (plan §2.5 step 4: `specKeys(file) ⊆ {kind, appSpecVersion, source}` — what APW-01's
 * minimal path writes).
 */
const NO_APP_SPEC_KEYS: ReadonlySet<string> = new Set(['kind', 'appSpecVersion', 'source']);

/** The root keys APW-01's minimal path writes; any other root key is the member's. */
const PLATFORM_ROOT_KEYS: ReadonlySet<string> = new Set(['version', 'kind', 'spec']);

/**
 * Does this parsed `.works/works.yml` hold content beyond what the platform wrote — an App
 * spec (plan §2.5 step 4's `spec` key rule), or any root key of the member's own (a `name`,
 * say: APW-01 FR-29 keeps "any other content already in that file")?
 */
export function holdsAppSpec(document: unknown): boolean {
    if (!isRecord(document)) {
        return false;
    }
    if (Object.keys(document).some((key) => !PLATFORM_ROOT_KEYS.has(key))) {
        return true;
    }
    if (!isRecord(document.spec)) {
        return false;
    }
    return Object.keys(document.spec).some((key) => !NO_APP_SPEC_KEYS.has(key));
}

/** The relations the ready handler passes (APW-01's `AppRepositoryMode`). */
export type AppBlueprintRelation = 'link' | 'fork' | 'private-copy';

/** What {@link AppBlueprintApplyService.compose} hands the ready handler. */
export interface AppBlueprintComposeResult {
    readonly status: 'composed';
    /**
     * The document to land: the Blueprint's own text, relation-adapted, with
     * `spec.blueprint.sha` stamped — or, when the Work Repository already holds an App
     * spec, that file with the Blueprint merged in. Its `spec.source`, if any, is the
     * handler's to overwrite.
     */
    readonly text: string;
    readonly blueprint: {
        readonly id: string;
        readonly version: string;
        readonly repo: string;
        /** The commit the Blueprint was read at — stamped into `spec.blueprint.sha`. */
        readonly sha: string;
        readonly displayName?: string;
    };
    /** Keys GAP-02 dropped for this relation (`spec.upstreamSync`, …) — never silent. */
    readonly dropped: readonly string[];
    /**
     * `true` when the text merges the Blueprint into an App spec the Work Repository
     * already had: it MUST land as a pull request, never as a direct commit (FR-46).
     */
    readonly review: boolean;
    /** Conflicts the merge kept the member's value for (annotated in the text). */
    readonly conflictCount: number;
}

/** A refusal with a §4.2 code. */
export interface AppBlueprintComposeRefusal {
    readonly status: 'refused';
    readonly code: string;
    /** With `worksYmlNotWritable`: the change that could not be written (APW-18). */
    readonly notWritable?: WorksYamlNotWritable;
}

/** What the landing path did with the composed document. */
export type AppBlueprintApplyLanding =
    | { kind: 'commit'; sha: string; url?: string }
    | { kind: 'pull_request'; number: number; url: string }
    | { kind: 'failed'; reason: string; notWritable?: WorksYamlNotWritable };

/** The extended capability the ready handler prefers (see the class docstring). */
export interface AppBlueprintInlineApplyCapability extends AppBlueprintApplyCapability {
    compose(input: {
        workId: string;
        blueprintId: string;
        relation: AppBlueprintRelation;
        matchSource?: string | null;
        userId?: string;
        /**
         * The SOURCE repository's owner (the upstream for a fork or private copy, the
         * Work Repository for a link) — what decides whether a private Blueprint may be
         * read (`allowsPrivateBlueprint`).
         */
        sourceOwner?: string | null;
        /**
         * The Blueprint version the member was shown at create time
         * (`sourceRepository.blueprintVersion`); the apply reads that release.
         */
        blueprintVersion?: string | null;
        /** The Work Repository's `.works/works.yml` today (`''` when absent). */
        currentText?: string | null;
    }): Promise<AppBlueprintComposeResult | AppBlueprintComposeRefusal>;
    recordOutcome(
        workId: string,
        landing: AppBlueprintApplyLanding,
        userId?: string,
    ): Promise<void>;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Same rule as the ready handler's `stripDangerousKeys`, on a copy. */
function stripDangerous(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(stripDangerous);
    }
    if (value === null || typeof value !== 'object') {
        return value;
    }
    if (
        Object.getPrototypeOf(value) !== Object.prototype &&
        Object.getPrototypeOf(value) !== null
    ) {
        return value;
    }
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        if (DANGEROUS_KEYS.has(key)) continue;
        Object.defineProperty(out, key, {
            value: stripDangerous(inner),
            enumerable: true,
            writable: true,
            configurable: true,
        });
    }
    return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorText(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return raw.replace(/[\x00-\x1F\x7F]/g, ' ').slice(0, 300);
}

const MATCH_SOURCES: readonly BlueprintMatchSource[] = [
    'manifest',
    'alias',
    'fork',
    'probe',
    'explicit',
    'file',
];

function toMatchSource(value: string | null | undefined): BlueprintMatchSource {
    return (MATCH_SOURCES as readonly string[]).includes(String(value))
        ? (value as BlueprintMatchSource)
        : 'explicit';
}

/**
 * GAP-02 — make a Blueprint document valid for the Work's relation. Pure; returns the
 * adapted document and the dotted keys it dropped or forced.
 *
 * The Blueprint's own `spec.source` is dropped (the upgrade merge's `theirs`, whose
 * `source` never wins) unless `keepSource` — the apply keeps the block in place so the
 * ready handler overwrites it field by field and its comments survive.
 */
export function adaptBlueprintForRelation(
    document: Record<string, unknown>,
    relation: AppBlueprintRelation,
    options: { keepSource?: boolean } = {},
): { document: Record<string, unknown>; dropped: string[] } {
    const dropped: string[] = [];
    const spec = isRecord(document.spec) ? { ...document.spec } : {};

    // The Work's own `source` block is the ready handler's to write, never the Blueprint's.
    if ('source' in spec && options.keepSource !== true) {
        delete spec.source;
        dropped.push('spec.source');
    }

    if (relation === 'link') {
        if ('upstreamSync' in spec) {
            delete spec.upstreamSync;
            dropped.push('spec.upstreamSync');
        }
        if (isRecord(spec.upstreamPullRequests) && spec.upstreamPullRequests.enabled !== false) {
            spec.upstreamPullRequests = { ...spec.upstreamPullRequests, enabled: false };
            dropped.push('spec.upstreamPullRequests.enabled');
        }
    }

    return { document: { ...document, spec }, dropped };
}

/**
 * The Blueprint's `.works/works.yml` TEXT, made into the Work's document: GAP-02's
 * relation adaptations and `spec.blueprint.sha = sha`, spliced into the text so every
 * other byte (comments, order, layout) stays the Blueprint's. Returns the text, the
 * document it parses to, and the keys GAP-02 dropped or forced.
 *
 * @throws {WorksYamlNotWritableError} when a field it writes cannot be written by changing
 *   the Blueprint's text only (`aliased_value`, `not_spliceable`; APW-18).
 */
export function composeBlueprintText(
    text: string,
    parsed: Record<string, unknown>,
    relation: AppBlueprintRelation,
    sha: string,
): { text: string; document: Record<string, unknown>; dropped: string[] } {
    const { document, dropped } = adaptBlueprintForRelation(
        stripDangerous(parsed) as Record<string, unknown>,
        relation,
        { keepSource: true },
    );
    const changes: WorksYamlChange[] = [];
    if (dropped.includes('spec.upstreamSync')) {
        changes.push({ path: ['spec', 'upstreamSync'], value: undefined });
    }
    if (dropped.includes('spec.upstreamPullRequests.enabled')) {
        changes.push({ path: ['spec', 'upstreamPullRequests', 'enabled'], value: false });
    }
    const spec = isRecord(document.spec) ? document.spec : {};
    if (isRecord(spec.blueprint)) {
        document.spec = { ...spec, blueprint: { ...spec.blueprint, sha } };
        changes.push({ path: ['spec', 'blueprint', 'sha'], value: sha });
    }
    return { text: patchWorksYamlText(text, changes, document), document, dropped };
}

@Injectable()
export class AppBlueprintApplyService implements AppBlueprintInlineApplyCapability {
    private readonly logger = new Logger(AppBlueprintApplyService.name);

    constructor(
        @Optional() private readonly resolver?: AppBlueprintResolverService,
        @Optional() private readonly works?: WorkRepository,
        @Optional() private readonly activity?: ActivityLogService,
        @Optional() private readonly moduleRef?: ModuleRef,
        // APW-03 T49 — `app.blueprint.apply_finished`. Appended LAST and `@Optional()`:
        // absent, nothing is emitted; present, it never throws.
        @Optional() private readonly telemetry?: AppSpecTelemetry,
    ) {}

    /** The App spec state repository, when this graph has one (the API's does). */
    private states(): WorkAppSpecStateRepository | undefined {
        if (!this.moduleRef) return undefined;
        try {
            return getOptionalProvider<WorkAppSpecStateRepository>(
                this.moduleRef,
                WorkAppSpecStateRepository,
            );
        } catch {
            return undefined;
        }
    }

    /**
     * Plan §2.5 step 0's signature. Composes (and records the match) but lands nothing:
     * the landing is the ready handler's minimal path. Answers a §4.2 `code` on refusal.
     */
    async request(
        workId: string,
        blueprintId: string,
        options: { userId?: string; matchSource?: string; confirmForkMatch: boolean },
    ): Promise<AppBlueprintApplyOutcome> {
        const state = await this.safeState(workId);
        if (state?.blueprintApplyStatus === 'applying' && state.blueprintId === blueprintId) {
            return { code: APP_BLUEPRINT_APPLY_CODES.applyInProgress };
        }
        const work = this.works ? await this.works.findById(workId) : null;
        if (!work) {
            return { code: APP_BLUEPRINT_APPLY_CODES.workNotFound };
        }
        const record = (work.sourceRepository ?? {}) as AppSourceRecord;
        const relation: AppBlueprintRelation = relationOf(record);
        const composed = await this.compose({
            workId,
            blueprintId,
            relation,
            matchSource: options?.matchSource ?? null,
            userId: options?.userId,
            sourceOwner:
                relation === 'link' ? (record.owner ?? null) : (record.upstream?.owner ?? null),
            blueprintVersion:
                record.blueprintId === blueprintId ? (record.blueprintVersion ?? null) : null,
        });
        if (composed.status === 'composed') return { status: 'composed' };
        return composed.notWritable === undefined
            ? { code: composed.code }
            : { code: composed.code, notWritable: composed.notWritable };
    }

    async compose(input: {
        workId: string;
        blueprintId: string;
        relation: AppBlueprintRelation;
        matchSource?: string | null;
        userId?: string;
        /**
         * The SOURCE repository's owner (the upstream for a fork or private copy, the
         * Work Repository for a link) — what decides whether a private Blueprint may be
         * read (`allowsPrivateBlueprint`).
         */
        sourceOwner?: string | null;
        /** The version the member was shown at create time; that release is applied. */
        blueprintVersion?: string | null;
        /** The Work Repository's `.works/works.yml` today (`''` when absent). */
        currentText?: string | null;
    }): Promise<AppBlueprintComposeResult | AppBlueprintComposeRefusal> {
        if (!this.resolver) {
            return { status: 'refused', code: APP_BLUEPRINT_APPLY_CODES.catalogUnavailable };
        }
        // A file of another kind, or one that cannot be read, is never written over — checked
        // before the catalog is read (the ready handler checks it first too; a direct caller
        // is held to it here).
        const current = typeof input.currentText === 'string' ? input.currentText : '';
        const existing = refuseCurrentFile(current);
        if ('code' in existing) {
            return { status: 'refused', code: existing.code };
        }

        let read: Awaited<ReturnType<AppBlueprintResolverService['readBlueprintDocument']>>;
        try {
            // G05 — the explicit path names `ever-works/<id>-template` directly, whatever
            // the Work's relation; the Work Repository itself is never read as a Blueprint.
            read = await this.resolver.readBlueprintDocument(input.blueprintId, {
                sourceOwner: input.sourceOwner ?? null,
                version: input.blueprintVersion ?? null,
            });
        } catch (error) {
            if (!(error instanceof AppsCatalogCredentialUnavailableError)) {
                this.logger.warn(
                    `Blueprint apply: reading "${input.blueprintId}" for work ${input.workId} failed (${errorText(error)}).`,
                );
            }
            return { status: 'refused', code: APP_BLUEPRINT_APPLY_CODES.catalogUnavailable };
        }

        if (!read) {
            return { status: 'refused', code: APP_BLUEPRINT_APPLY_CODES.blueprintNotFound };
        }
        // Plan §2.5 step 1 — "Missing sha ⇒ `blueprintShaMissing`, write nothing."
        if (typeof read.sha !== 'string' || read.sha === '') {
            return { status: 'refused', code: APP_BLUEPRINT_APPLY_CODES.blueprintShaMissing };
        }
        const resolution = read.hit;

        let parsed: unknown;
        try {
            parsed = parseWorksYaml(read.text);
        } catch {
            return { status: 'refused', code: APP_BLUEPRINT_APPLY_CODES.blueprintUnparseable };
        }
        if (!isRecord(parsed)) {
            return { status: 'refused', code: APP_BLUEPRINT_APPLY_CODES.blueprintUnparseable };
        }

        let composed: ReturnType<typeof composeBlueprintText>;
        try {
            composed = composeBlueprintText(read.text, parsed, input.relation, read.sha);
        } catch (error) {
            // APW-18: a field the apply writes cannot be written by changing the Blueprint's
            // text only (S1 §8): nothing is written, and the refusal names the change.
            if (!(error instanceof WorksYamlNotWritableError)) throw error;
            this.logger.warn(
                `Blueprint apply: "${input.blueprintId}" for work ${input.workId} is not written ` +
                    `(${error.reason}: ${error.path.join('.')}).`,
            );
            return {
                status: 'refused',
                code: APP_BLUEPRINT_APPLY_CODES.worksYmlNotWritable,
                notWritable: { reason: error.reason, path: error.path, value: error.value },
            };
        }

        // FR-46 / APW-01 FR-29 — an App spec already in the Work Repository is kept: the
        // Blueprint is merged into it (two-way, the member's values win every conflict and
        // the conflict is annotated) and proposed for review, never committed over it.
        let text = composed.text;
        let review = false;
        let conflictCount = 0;
        if (holdsAppSpec(existing.document)) {
            const merge = mergeAppSpecDocuments(
                {},
                stripDangerous(existing.document) as Record<string, unknown>,
                composed.document,
            );
            text = renderMergedAppSpecText(current, merge.merged, {
                conflicts: merge.conflicts,
                blueprintVersion: resolution.version,
            });
            review = true;
            conflictCount = merge.conflictCount;
        }

        await this.recordMatch(
            input.workId,
            {
                id: resolution.id,
                version: resolution.version,
                repo: resolution.repo,
                sha: read.sha,
                displayName: resolution.displayName,
                matchSource: toMatchSource(input.matchSource),
            },
            input.userId,
        );

        return {
            status: 'composed',
            text,
            blueprint: {
                id: resolution.id,
                version: resolution.version,
                repo: resolution.repo,
                sha: read.sha,
                ...(resolution.displayName ? { displayName: resolution.displayName } : {}),
            },
            dropped: composed.dropped,
            review,
            conflictCount,
        };
    }

    async recordOutcome(
        workId: string,
        landing: AppBlueprintApplyLanding,
        userId?: string,
    ): Promise<void> {
        const states = this.states();
        const failed = landing.kind === 'failed';
        if (landing.kind === 'commit') {
            // A re-invocation that finds the Blueprint already recorded reports the
            // same landing again; record it once.
            const current = await this.safeState(workId);
            if (current?.blueprintApplyStatus === 'applied') {
                return;
            }
        }
        const ref: AppBlueprintApplyRef | null =
            landing.kind === 'commit'
                ? { kind: 'commit', sha: landing.sha, url: landing.url ?? '' }
                : landing.kind === 'pull_request'
                  ? { kind: 'pull_request', number: landing.number, url: landing.url }
                  : null;

        if (states) {
            try {
                await states.patchBlueprint(workId, {
                    // A pull request is still `applying` until it merges; the merged
                    // re-invocation lands here again with `commit`.
                    blueprintApplyStatus: failed
                        ? 'failed'
                        : landing.kind === 'commit'
                          ? 'applied'
                          : 'applying',
                    blueprintApplyError: failed ? landing.reason : null,
                    ...(ref ? { blueprintApplyRef: ref } : {}),
                });
            } catch (error) {
                this.logger.warn(
                    `Blueprint apply: recording the outcome for work ${workId} failed (${errorText(error)}).`,
                );
            }
        }

        // APW-03 T49 — once per landing (a repeated `commit` report returned above). The
        // failure reason is the ready handler's closed code; no sha, url or repository.
        this.telemetry?.track(
            APP_SPEC_TELEMETRY_EVENTS.blueprintApplyFinished,
            {
                mode: 'apply',
                path:
                    landing.kind === 'commit'
                        ? 'commit'
                        : landing.kind === 'pull_request'
                          ? 'pull_request'
                          : null,
                outcome: failed ? 'failed' : landing.kind === 'commit' ? 'applied' : 'proposed',
                ...(landing.kind === 'failed' ? { reason: landing.reason } : {}),
            },
            userId ?? null,
        );

        if (!this.activity) return;
        const state = await this.safeState(workId);
        try {
            await this.activity.log({
                userId: userId ?? (await this.ownerOf(workId)) ?? undefined,
                workId,
                actionType: APP_BLUEPRINT_ACTIVITY_ACTION_TYPE as unknown as ActivityActionType,
                action: failed
                    ? APP_BLUEPRINT_ACTIVITY_EVENTS.applyFailed
                    : APP_BLUEPRINT_ACTIVITY_EVENTS.applied,
                status: failed ? ActivityStatus.FAILED : ActivityStatus.COMPLETED,
                // APW-18: a change the file could not take is named in the summary (the line
                // the Work's Activity shows), so the person can make it by hand.
                summary:
                    landing.kind === 'failed'
                        ? landing.notWritable === undefined
                            ? BLUEPRINT_FAILED_SUMMARY
                            : notWritableSummary(BLUEPRINT_FAILED_SUMMARY, landing.notWritable)
                        : landing.kind === 'pull_request'
                          ? 'The Blueprint was proposed in a setup pull request'
                          : 'The Blueprint was applied to the Work Repository',
                details: {
                    blueprintId: state?.blueprintId ?? null,
                    blueprintVersion: state?.blueprintVersion ?? null,
                    ...(landing.kind === 'failed'
                        ? {
                              reason: landing.reason,
                              ...(landing.notWritable === undefined
                                  ? {}
                                  : { notWritable: notWritableDetails(landing.notWritable) }),
                          }
                        : { ref }),
                },
            } as never);
        } catch (error) {
            this.logger.warn(
                `Blueprint apply: recording the Activity row for work ${workId} failed (${errorText(error)}).`,
            );
        }
    }

    private async recordMatch(
        workId: string,
        match: {
            id: string;
            version: string;
            repo: string;
            /** The commit applied — the base a later upgrade three-way merges from. */
            sha: string;
            displayName?: string;
            matchSource: BlueprintMatchSource;
        },
        userId?: string,
    ): Promise<void> {
        const states = this.states();
        if (!states) return;
        let first = false;
        try {
            first = await states.markBlueprintMatched(
                workId,
                match.id,
                match.version,
                match.matchSource,
            );
            await states.patchBlueprint(workId, {
                blueprintRepo: match.repo,
                blueprintSha: match.sha,
                blueprintApplyStatus: 'applying',
                blueprintApplyError: null,
                ...(match.displayName ? { displayName: match.displayName } : {}),
            });
        } catch (error) {
            this.logger.warn(
                `Blueprint apply: recording the match for work ${workId} failed (${errorText(error)}).`,
            );
        }
        if (first === true) {
            await this.recordMatchedActivity(workId, match, userId);
        }
    }

    /**
     * APW-03 T53 (FR-82, plan §2.5 step 0) — `app.blueprint.matched`, exactly once per
     * `(workId, blueprintId, version)`: only when `markBlueprintMatched`'s guarded update
     * answered `true`, so a retried request, a re-invoked ready handler or a re-dispatch
     * records nothing new. Details hold the id, the version and the match source only.
     * Best effort: a failed Activity write is logged and never fails the apply.
     */
    private async recordMatchedActivity(
        workId: string,
        match: { id: string; version: string; matchSource: BlueprintMatchSource },
        userId?: string,
    ): Promise<void> {
        if (!this.activity) return;
        try {
            await this.activity.log({
                userId: userId ?? (await this.ownerOf(workId)) ?? undefined,
                workId,
                actionType: APP_BLUEPRINT_ACTIVITY_ACTION_TYPE as unknown as ActivityActionType,
                action: APP_BLUEPRINT_ACTIVITY_EVENTS.matched,
                status: ActivityStatus.COMPLETED,
                summary: `The ${match.id} Blueprint was matched to this App Work`,
                details: {
                    blueprintId: match.id,
                    version: match.version,
                    matchSource: match.matchSource,
                },
            } as never);
        } catch (error) {
            this.logger.warn(
                `Blueprint apply: recording app.blueprint.matched for work ${workId} failed (${errorText(error)}).`,
            );
        }
    }

    private async safeState(workId: string) {
        const states = this.states();
        if (!states) return null;
        try {
            return await states.findByWorkId(workId);
        } catch {
            return null;
        }
    }

    private async ownerOf(workId: string): Promise<string | null> {
        try {
            const work = this.works ? await this.works.findById(workId) : null;
            return work?.userId ?? null;
        } catch {
            return null;
        }
    }
}
