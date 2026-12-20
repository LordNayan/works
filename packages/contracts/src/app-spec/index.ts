/**
 * The shared rules of the App spec (`.works/works.yml`, `kind: app`), versions 1 and 2.
 *
 * Every rule, code, sentence and type here comes from `@ever-co/app-spec` and `@ever-co/app-route` of the open
 * `ever-co/primitives` repository, copied byte for byte from one commit into `src/vendor/primitives` (Apache-2.0, see
 * `vendor/primitives/NOTICE`). `vendor/primitives/PIN.json` names the commit and the hash of every file, and
 * `scripts/check-primitives-pin.mjs` fails the tests when one byte differs. Ever Works reads YAML, keeps places and shows
 * sentences; it never repeats a rule of these packages in its own code.
 *
 * A separate entry point (`@ever-works/contracts/app-spec`), so that nothing of the rule tables lands in a bundle that
 * does not import them.
 */
/// <reference path="./rule-tables.d.ts" />

export {
	appCategories,
	appDocumentSchema,
	appRules,
	appSpecVersionOf,
	checkDocument,
	compareIssues,
	compareRights,
	describeIssue,
	describeRight,
	environmentsOf,
	hashRights,
	isSecretSetting,
	issueOf,
	keepRights,
	newestAppSpecVersion,
	originOf,
	previewRights,
	readDocument,
	resolveDocument,
	rightsOf
} from '../vendor/primitives/app-spec/index.js';
export type {
	AppFacts,
	AppIssue,
	AppIssueCode,
	AppIssueLevel,
	AppOrigins,
	AppPlace,
	AppRight,
	AppRule,
	ResolvedDocument,
	Right,
	RightChange,
	RightKind,
	RightLine
} from '../vendor/primitives/app-spec/index.js';
export type * from '../vendor/primitives/app-spec/document.js';

/** Where the copy of the rule packages comes from. `vendor/primitives/PIN.json` holds the same values. */
export const APP_SPEC_RULES_PIN = {
	repository: 'https://github.com/ever-co/primitives',
	commit: 'f05f209e5d8b0af0715a1f4b5d03ff5c081ac0b1',
	packages: { '@ever-co/app-route': '0.5.1', '@ever-co/app-spec': '0.9.0' }
} as const;
