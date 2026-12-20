// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import catalogue from './rules.json';

export type AppIssueLevel = 'error' | 'warning' | 'info';

export type AppIssueCode =
  | 'required' | 'invalid_type' | 'invalid_enum' | 'out_of_range' | 'pattern' | 'path_outside_repository'
  | 'unknown_field' | 'unknown_field_newer_version' | 'override_not_allowed'
  | 'needs_spec_version_2' | 'newer_version_not_effective'
  | 'web_component_needs_port' | 'worker_port_forbidden' | 'worker_probe_without_port'
  | 'strategy_requires_components' | 'components_require_strategy' | 'primary_component_invalid' | 'duplicate_name'
  | 'env_source_count' | 'literal_secret_value' | 'generated_not_secret' | 'literal_secret_in_build_args'
  | 'prompt_example_secret' | 'upstream_pr_approval_required' | 'upstream_forbidden_for_link'
  | 'upstream_sync_requires_upstream' | 'upstream_prs_require_fork' | 'component_ref_unknown'
  | 'http_job_requires_web_component' | 'limit_below_request' | 'volume_replicas' | 'image_not_pinned'
  | 'advisory_check' | 'schedule_too_frequent' | 'cron_invalid' | 'reserved_env_name' | 'license_declared_mismatch'
  | 'keypair_format_unsupported' | 'keypair_password_invalid' | 'sourceOfferMissing' | 'public_bucket_undeclared'
  | 'blueprint_repo_outside_org' | 'exactly_one_of'
  | 'reference_syntax' | 'reference_unresolved' | 'secret_reference_not_secret' | 'phase_mismatch' | 'template_cycle'
  | 'template_too_deep' | 'generate_validate_conflict' | 'pattern_unsupported' | 'secret_build_arg' | 'auth_env_not_secret'
  | 'form_forbids_field' | 'public_route_too_wide' | 'public_access_proposed' | 'purpose_missing'
  | 'secret_in_document' | 'reserved_name' | 'need_declared_twice' | 'environment_wider_access' | 'category_unknown'
  | 'override_unknown_name' | 'environment_shows_secret'
  | 'target_excluded' | 'form_unavailable' | 'sql_engine_unavailable' | 'settled_engine_unavailable' | 'need_unavailable'
  | 'need_option_missing' | 'sqlite_one_copy' | 'sign_in_mode_unavailable' | 'limit_above_target' | 'service_unavailable'
  | 'rights_waiting' | 'preview_rights_withheld'
  | 'file_too_large' | 'yaml_syntax' | 'duplicate_key' | 'yaml_alias_limit';

/** One thing to know about a document. It never repeats a value of the document. */
export interface AppIssue {
  readonly code: AppIssueCode;
  /** Number of the rule, when the code stands for one. */
  readonly rule?: string;
  readonly level: AppIssueLevel;
  /** JSON Pointer to the place. A missing field is named by the place where it belongs. */
  readonly path: string;
  readonly params: Readonly<Record<string, string | number>>;
  /** One change that settles the issue: write this value at this place. */
  readonly fix?: { readonly path: string; readonly value: string | number | boolean };
}

/** What a code means. The sentence has the parameters in braces. */
export interface AppRule {
  readonly code: AppIssueCode;
  readonly rule?: string;
  readonly level: AppIssueLevel;
  readonly parameters: readonly string[];
  readonly message: string;
  /** A second sentence, used when its parameters are there. */
  readonly hint?: string;
}

/** The newest version of the format that this package knows. */
export const newestAppSpecVersion: number = catalogue.newest;

/** Every code with its level and sentence. A code never changes its meaning. */
export const appRules: readonly AppRule[] = Object.freeze(catalogue.codes as AppRule[]);

const byCode = new Map(appRules.map(rule => [rule.code, rule]));
const levels: readonly AppIssueLevel[] = ['error', 'warning', 'info'];

/** An issue with the rule and the level of its code, for a package that checks more than the document. */
export function issueOf(
  code: AppIssueCode, path: string, params: AppIssue['params'] = {}, fix?: AppIssue['fix'],
  level: AppIssueLevel = byCode.get(code)!.level,
): AppIssue {
  const { rule } = byCode.get(code)!;
  return Object.freeze({ code, ...(rule && { rule }), level, path, params: Object.freeze(params), ...(fix && { fix }) });
}

/** The English sentence of an issue. A product may have its own in other languages. */
export function describeIssue(issue: AppIssue): string {
  const rule = byCode.get(issue.code);
  if (!rule) return issue.code;
  const fill = (text: string) =>
    text.replace(/\{([a-z]+)\}/g, (whole, name: string) => String(issue.params[name] ?? whole));
  const wanted = [...(rule.hint ?? '').matchAll(/\{([a-z]+)\}/g)].map(match => match[1]!);
  const hint = rule.hint !== undefined && wanted.every(name => Object.hasOwn(issue.params, name));
  return fill(rule.message) + (hint ? ' ' + fill(rule.hint) : '');
}

/** Where two texts stop being the same. */
function firstDifference(a: string, b: string): number {
  let at = 0;
  while (at < a.length && at < b.length && a.charCodeAt(at) === b.charCodeAt(at)) at++;
  return at;
}

/** Compare texts by their characters, so that every language gives the same order. */
export function compareText(a: string, b: string): number {
  const at = firstDifference(a, b);
  if (at === a.length || at === b.length) return a.length - b.length;
  const [x, y] = [a.charCodeAt(at), b.charCodeAt(at)];
  // Half of a character beyond U+FFFF. Such characters come after all others.
  const isHalf = (unit: number) => unit >= 0xd800 && unit <= 0xdfff;
  return Number(isHalf(x)) - Number(isHalf(y)) || x - y;
}

function isNumber(step: string): boolean {
  for (let at = 0; at < step.length; at++) if (step.charCodeAt(at) < 0x30 || step.charCodeAt(at) > 0x39) return false;
  return step !== '';
}

/**
 * Compare one step of two paths. An empty step comes first, so that the beginning of a path always comes before its
 * continuation. Then come positions in a list, by their number.
 */
export function compareSteps(a: string, b: string): number {
  if (a === '' || b === '') return a.length - b.length;
  const [x, y] = [isNumber(a), isNumber(b)];
  return Number(y) - Number(x) || (x ? a.length - b.length : 0) || compareText(a, b);
}

function comparePaths(a: string, b: string): number {
  const at = firstDifference(a, b);
  if (at === a.length || at === b.length) return a.length - b.length;
  // A step that is the beginning of the other one comes first, also if both are numbers.
  if (a[at] === '/') return -1;
  if (b[at] === '/') return 1;
  const start = a.lastIndexOf('/', at) + 1;
  const step = (path: string) => {
    const end = path.indexOf('/', at);
    return path.slice(start, end < 0 ? path.length : end);
  };
  return compareSteps(step(a), step(b));
}

/** Errors first, then by place, then by code. Entries of a list follow their position. */
export function compareIssues(a: AppIssue, b: AppIssue): number {
  const level = a.level === b.level ? 0 : levels.indexOf(a.level) - levels.indexOf(b.level);
  return level || comparePaths(a.path, b.path) || compareText(a.code, b.code);
}
