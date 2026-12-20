/**
 * App spec version 2: what the reader gives for a file that declares `appSpecVersion: 2` or newer (APW-18 T4, FR-1,
 * FR-9, FR-10).
 *
 * The meaning of version 2 lives in the pinned shared rules (`@ever-works/contracts/app-spec`): their schema, their
 * checks and their typed document. These types only say how a reading of this product carries them: the issue of the
 * shared rules as data, with the place in the file and a sentence added. Version 1 keeps its own types
 * ({@link AppSpecIssue}, `AppSpec`) unchanged.
 *
 * Types only, so the shared rules are not bundled into the main entry point.
 */
import type { AppDocument } from '../vendor/primitives/app-spec/document.js';
import type { AppIssue, AppIssueCode } from '../vendor/primitives/app-spec/issues.js';
import type { AppSpecIssue, AppSpecIssueCode } from './app-spec-issues.js';

/** The switch of the version 2 reader (CONTRACTS R-30). Off unless set to a known "on" spelling. */
export const APP_SPEC_V2_SWITCH = 'EVER_WORKS_APP_SPEC_V2_ENABLED';

/** The newest `appSpecVersion` this product reads when the switch is on. */
export const APP_SPEC_V2_VERSION = 2;

/** A version 2 document as the reader gives it: typed, without the notes of its author and keys for other readers. */
export type AppSpecV2Document = AppDocument;

/**
 * A code of a version 2 reading: a code of the shared rules, or one of the problems of the file itself that this
 * product finds before them (`yaml_syntax`, `duplicate_key`, …).
 */
export type AppSpecV2IssueCode = AppIssueCode | AppSpecIssueCode;

/**
 * One problem of a version 2 file. `code`, `rule`, `severity` (the level), `pointer` (the path), `params` and `fix` are
 * the issue of the shared rules unchanged, so every program that uses them gives the same data (FR-10); `path`,
 * `displayPath`, `line`, `column` and `message` are added here. Like every issue, it never repeats a value of the file.
 */
export interface AppSpecV2Issue extends Omit<AppSpecIssue, 'code' | 'severity' | 'params'> {
	code: AppSpecV2IssueCode;
	/** Number of the rule of the shared rules, when the code stands for one (`V2-07`). */
	rule?: string;
	severity: AppIssue['level'];
	params?: Readonly<Record<string, string | number | boolean>>;
	/** One change that settles the problem: write this value at this place (a JSON Pointer). */
	fix?: AppIssue['fix'];
}

/** The reading of a file that declares a version 2 or newer, beside the result of the validator. */
export interface AppSpecV2Reading {
	/** The version the file declares. */
	appSpecVersion: number;
	/**
	 * The typed document, when the file has no error. Not the effective spec: a version 2 file comes into force only
	 * when the evaluation knows version 2 (APW-18 T7).
	 */
	document: AppSpecV2Document | null;
	/** Errors first, then place, then code; at most `APP_SPEC_MAX_ISSUES`. */
	issues: readonly AppSpecV2Issue[];
}

/**
 * APW-18 T7 — where the App spec file of an App stands, stored on its spec state (`work_app_spec_states.fileState`):
 * `present` (the last read found it), `missing` (the tracked branch has no file at `specPath`) or `asked` (the file
 * disappeared and a new one appeared, and the App waits for a person to choose, FR-42). An unreadable head changes
 * nothing: the last known state stays.
 */
export const APP_SPEC_FILE_STATES = ['present', 'missing', 'asked'] as const;

/** One of {@link APP_SPEC_FILE_STATES}. */
export type AppSpecFileState = (typeof APP_SPEC_FILE_STATES)[number];

/** The file of an App unless its spec state names another (`work_app_spec_states.specPath`). */
export const APP_SPEC_DEFAULT_PATH = '.works/works.yml';
