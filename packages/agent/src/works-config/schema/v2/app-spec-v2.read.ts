/**
 * The reader of App spec **version 2** — APW-18 T4 (spike 4), plan §2.2, FR-1, FR-9, FR-10, ACC-18-02.
 *
 * Version 2 is read by the pinned shared rules (`@ever-works/contracts/app-spec`): `checkDocument` gives every
 * problem, `readDocument` the typed document. Nothing of their meaning is written again here: this module only
 *
 * - tells them what only this product knows (the facts: its secret scanner, the class of a licence, whether the
 *   repository is public, whether a Blueprint pins its images, its pattern engine), and
 * - adds what a person needs to find a problem in the file (line, column, a readable path, a sentence).
 *
 * The file limits of the product (size, YAML, aliases, depth, duplicate keys) are checked before, by the validator,
 * for both versions. Pure and without I/O; never throws (FR-8).
 *
 * The switch {@link APP_SPEC_V2_SWITCH} is off by default: off, a version 2 file is read as today (one
 * `newer_version_not_effective`, APW-18 T36). On, it is read here, and it still never becomes the effective spec
 * before the evaluation knows version 2 (T7).
 */
import {
    APP_SPEC_ISSUE_CODES,
    APP_SPEC_MAX_ISSUES,
    APP_SPEC_V2_SWITCH,
    containsSecret,
    type AppSpec,
    type AppSpecIssue,
    type AppSpecIssueCode,
    type AppSpecV2Issue,
    type AppSpecV2Reading,
    type AppSpecValidationMode,
} from '@ever-works/contracts';
import {
    checkDocument,
    describeIssue as describeSharedIssue,
    newestAppSpecVersion,
    readDocument,
    type AppFacts,
    type AppIssue,
} from '@ever-works/contracts/app-spec';
import { RE2JS } from 're2js';
import { describeIssue } from '../app-spec.issues';
import { displayPathFor, pointerToPath, type AppSpecRuleContext } from '../app-spec.rules';

const ON_VALUES = new Set(['true', '1', 'on', 'yes', 'enabled']);

type EnvLike = Readonly<Record<string, string | undefined>>;

/**
 * Whether the version 2 reader is on, read now (CONTRACTS R-30). Unlike the switches that guard a feature that
 * already ships, this one is **off** when unset, and every value that is not a known "on" spelling reads as off
 * (fail closed).
 */
export function readAppSpecV2Switch(env: EnvLike = process.env): boolean {
    const raw = env[APP_SPEC_V2_SWITCH];
    return raw !== undefined && ON_VALUES.has(raw.trim().toLowerCase());
}

/**
 * Whether a pattern of the file finds a whole text, with the engine and the anchoring of the value check at run
 * time (`re2js`, `^(?:…)$`, APW-07), so the shared rules judge a generated value as the platform will. Undefined
 * when the engine cannot read the pattern: the shared rules then report `pattern_unsupported`.
 */
function matchesPattern(pattern: string, text: string): boolean | undefined {
    try {
        return RE2JS.compile(`^(?:${pattern})$`).matches(text);
    } catch {
        return undefined;
    }
}

/**
 * What only this product knows, from the context of the version 1 rules. A fact the context leaves unknown stays
 * out, so its check is left out too, as for version 1.
 */
export function appSpecV2FactsOf(
    context: AppSpecRuleContext | null | undefined,
    mode: AppSpecValidationMode,
): AppFacts {
    const licenseClassFor = context?.licenseClassFor;
    const repositoryIsPublic = context?.workRepositoryPublic;
    return {
        looksSecret: (text: string) => containsSecret(text),
        matchesPattern,
        // A verified Blueprint pins what it ships (the same condition as rule R19 of version 1).
        requirePinnedImage: mode === 'blueprint' && context?.entryVerified === true,
        ...(typeof repositoryIsPublic === 'boolean' ? { repositoryIsPublic } : {}),
        ...(typeof licenseClassFor === 'function'
            ? {
                  licenseClass: (spdx: string) => {
                      const known = licenseClassFor(spdx);
                      return known === null || known === 'unknown' ? undefined : known;
                  },
              }
            : {}),
    };
}

/** A line and column for a pointer, as the validator finds them in the file. Empty without a file. */
export type AppSpecV2PositionOf = (pointer: string) => {
    readonly line?: number;
    readonly column?: number;
};

/** A problem of the file itself, found by the validator before the shared rules (a duplicate key). */
export interface AppSpecV2FileProblem {
    readonly code: AppSpecIssueCode;
    readonly pointer: string;
    readonly message: string;
    readonly hint?: string;
    readonly params?: Readonly<Record<string, string | number | boolean>>;
}

/** What {@link readAppSpecV2} needs. */
export interface AppSpecV2ReadInput {
    /** The whole document (`version`, `kind`, `name`, `spec`), as YAML or JSON gave it. */
    readonly document: Readonly<Record<string, unknown>>;
    readonly declaredVersion: number;
    /** What the product knows, usually {@link appSpecV2FactsOf}. */
    readonly facts: AppFacts;
    readonly positionOf: AppSpecV2PositionOf;
    /** Errors of the file itself, listed first. */
    readonly fileProblems?: readonly AppSpecV2FileProblem[];
    /**
     * APW-18 T6 (FR-6): a manager accepted this exact file as it is read. For a file newer than the shared rules know,
     * their one `newer_version_not_effective` is left out; every unknown block stays a warning.
     */
    readonly acceptNewer?: boolean;
}

/** `/spec/needs/0/name` → `needs › db › name`: the version 1 rule, with indexes replaced by names. */
function displayPathOf(document: Readonly<Record<string, unknown>>, pointer: string): string {
    if (pointer === '') return 'works.yml';
    if (pointer === '/spec' || pointer.startsWith('/spec/')) {
        return displayPathFor(document['spec'] as AppSpec, pointer);
    }
    return pointer.split('/').filter(Boolean).join(' › ');
}

/** The issue of the shared rules unchanged, with the place in the file and its English sentence. */
function issueOf(issue: AppIssue, input: AppSpecV2ReadInput): AppSpecV2Issue {
    return {
        code: issue.code,
        ...(issue.rule === undefined ? {} : { rule: issue.rule }),
        severity: issue.level,
        path: pointerToPath(issue.path),
        pointer: issue.path,
        displayPath: displayPathOf(input.document, issue.path),
        ...input.positionOf(issue.path),
        message: describeSharedIssue(issue),
        params: issue.params,
        ...(issue.fix === undefined ? {} : { fix: issue.fix }),
    };
}

function fileIssueOf(problem: AppSpecV2FileProblem, input: AppSpecV2ReadInput): AppSpecV2Issue {
    return {
        code: problem.code,
        severity: 'error',
        path: pointerToPath(problem.pointer),
        pointer: problem.pointer,
        displayPath: displayPathOf(input.document, problem.pointer),
        ...input.positionOf(problem.pointer),
        message: problem.message,
        ...(problem.hint === undefined ? {} : { hint: problem.hint }),
        ...(problem.params === undefined ? {} : { params: problem.params }),
    };
}

/** The result of {@link readAppSpecV2}: the reading, and the counts over the whole list. */
export interface AppSpecV2ReadResult {
    readonly reading: AppSpecV2Reading;
    readonly errorCount: number;
    readonly warningCount: number;
    readonly truncated: boolean;
    /** `true` when {@link AppSpecV2ReadInput.acceptNewer} left a `newer_version_not_effective` out. */
    readonly newerAccepted: boolean;
}

/** The typed document of a file the shared rules found no error in, or `null`. Never throws (FR-8). */
function typedDocumentOf(
    document: Readonly<Record<string, unknown>>,
): AppSpecV2Reading['document'] {
    try {
        return readDocument(document) ?? null;
    } catch {
        return null;
    }
}

/**
 * The one error of a file the shared rules failed to check: at the root of the file, with this product's own code
 * `spec_not_checked`. Its sentence never quotes what failed (that text may hold anything the file held).
 */
function notCheckedIssueOf(input: AppSpecV2ReadInput): AppSpecV2Issue {
    return {
        code: 'spec_not_checked',
        severity: 'error',
        path: pointerToPath(''),
        pointer: '',
        displayPath: displayPathOf(input.document, ''),
        ...input.positionOf(''),
        ...describeIssue('spec_not_checked'),
    };
}

/**
 * Read a version 2 file. The shared rules run once on the document as it stands (no target, no environment: those
 * readings come with the comparison, T10 to T12).
 *
 * A file the shared rules could not check fails closed: it gets the error `spec_not_checked`, so its status is
 * `invalid` and the works.yml check refuses it.
 */
export function readAppSpecV2(input: AppSpecV2ReadInput): AppSpecV2ReadResult {
    let shared: readonly AppSpecV2Issue[];
    let checked = true;
    let newerAccepted = false;
    try {
        shared = checkDocument(input.document, input.facts).map((issue) => issueOf(issue, input));
        if (input.acceptNewer === true) {
            const kept = shared.filter((issue) => issue.code !== 'newer_version_not_effective');
            newerAccepted = kept.length < shared.length;
            shared = kept;
        }
    } catch {
        // FR-8: the file of a user must not take the reader down, and a file nobody checked is never valid. Never
        // expected: the shared rules, and the place and sentence this product adds to their issues, do not throw.
        shared = [notCheckedIssueOf(input)];
        checked = false;
    }
    const all = [
        ...(input.fileProblems ?? []).map((problem) => fileIssueOf(problem, input)),
        ...shared,
    ];
    const errorCount = all.filter((issue) => issue.severity === 'error').length;
    const warningCount = all.filter((issue) => issue.severity === 'warning').length;
    // Only a file the shared rules checked, without an error, has a typed document. A file that declares a version
    // newer than the shared rules know never has one, accepted or not (FR-6): its unknown blocks were ignored, so a
    // typed document of it could make an App less restricted than its author wrote. The standing rule of plan §1
    // (decided by the lead on 2026-12-20) is held here, in code; only APW-15 (a) may change this line, on purpose and
    // under that rule.
    const newer = input.declaredVersion > newestAppSpecVersion;
    const document = checked && errorCount === 0 && !newer ? typedDocumentOf(input.document) : null;
    return {
        reading: {
            appSpecVersion: input.declaredVersion,
            document,
            issues: all.slice(0, APP_SPEC_MAX_ISSUES),
        },
        errorCount,
        warningCount,
        truncated: all.length > APP_SPEC_MAX_ISSUES,
        newerAccepted,
    };
}

const PRODUCT_CODES: ReadonlySet<string> = new Set(APP_SPEC_ISSUE_CODES);

/**
 * The errors and warnings of a reading whose code is one of {@link APP_SPEC_ISSUE_CODES}, as the result's `issues`.
 * Since T5 every code of the shared rules is in that list (a contracts test holds it), so this keeps every error and
 * warning; the filter only matters for a code that a newer copy of the shared rules adds before the list has it,
 * which then stays in `appSpecV2.issues` and is counted in the result either way. Notes (`info`) have no place in the
 * version 1 list.
 */
export function productIssuesOf(reading: AppSpecV2Reading): readonly AppSpecIssue[] {
    return reading.issues.flatMap((issue): AppSpecIssue[] => {
        if (!PRODUCT_CODES.has(issue.code) || issue.severity === 'info') return [];
        const { rule: _rule, fix: _fix, ...rest } = issue;
        return [{ ...rest, code: issue.code as AppSpecIssueCode, severity: issue.severity }];
    });
}
