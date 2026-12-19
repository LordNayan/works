// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { checkAccess, checkForms, checkWidths, type AccessFacts } from './access.js';
import { issueOf, type AppIssue } from './issues.js';
import { checkNames } from './names.js';
import type { AppPlace } from './resolve.js';
import { judgeSchedule } from './schedule.js';
import { checkSettings, type Report } from './settings.js';
import {
  byName, entries, everyHasName, isThere, members, type Call, type Component, type Field, type List, type Named, type Probe,
  type Setting, type Spec,
} from './spec.js';

/**
 * What only the caller can know. A rule whose fact is missing is left out. With a `target` or an `environment` the
 * document is judged as it is there, and without both as it stands.
 */
export interface AppFacts extends AccessFacts, AppPlace {
  /** Whether everybody can read the repository with the app's source code. */
  readonly repositoryIsPublic?: boolean;
  /** Class of a licence by its SPDX expression, such as `green`. Undefined when it is not known. */
  readonly licenseClass?: (spdx: string) => string | undefined;
  /** Whether a text looks like a real secret. */
  readonly looksSecret?: (text: string) => boolean;
  /** Whether an image without a digest is an error instead of a warning. */
  readonly requirePinnedImage?: boolean;
  /**
   * Whether a regular expression is found in a text. Undefined when the expression cannot be read. Use an engine that
   * always ends in good time, because the document says what it has to look for.
   */
  readonly matchesPattern?: (pattern: string, text: string) => boolean | undefined;
}

const secretWords = /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|APIKEY|API_KEY/;
const sources = ['value', 'from', 'template', 'generate', 'prompt'] as const;
/** A licence in an SPDX expression whose id starts with `AGPL-`. */
const agpl = /(^|[^a-z0-9.-])agpl-/i;

/** Least and largest amounts as they are written. */
const limits = {
  cpu: ['10m', '64'], memory: ['64Mi', '256Gi'], volume: ['100Mi', '500Gi'], build: ['1Gi', '64Gi'],
} as const;

/** Processor time in cores, memory and storage in MiB. */
function amountOf(text: string): number {
  if (text.endsWith('m')) return Number(text.slice(0, -1)) / 1000;
  if (text.endsWith('Gi')) return Number(text.slice(0, -2)) * 1024;
  return Number(text.endsWith('Mi') ? text.slice(0, -2) : text);
}

/**
 * Check the rules between the fields of an app. `spec` may have the changes for one place in it, `source` is what the
 * author has written. The issues are not sorted.
 */
export function checkRules(spec: Spec, source: Spec, version: number, facts: AppFacts): AppIssue[] {
  const issues: AppIssue[] = [];
  const report: Report = (code, path, params, more) =>
    void issues.push(issueOf(code, '/spec/' + path, params, more?.fix, more?.level));

  const components = entries(spec.components);
  /** Whether the name and the role of every component are known. */
  const complete = spec.components !== null
    && (spec.components ?? []).every(component => component?.name && component.role);
  const webs = components.filter(([{ role }]) => role === 'web');
  const named = byName(spec.components);
  const settings = byName(spec.env);
  const everySettingHasName = everyHasName(spec.env);
  const form = spec.runtime === null ? null : spec.runtime?.form;
  /** Whether the app runs as containers. A worker or static files need no components. */
  const runsContainers = form === undefined || form === 'container';

  function amount(text: Field<string>, [least, most]: readonly [string, string], what: string, path: string): number | undefined {
    if (typeof text !== 'string') return undefined;
    const value = amountOf(text);
    const [bound, limit] = value < amountOf(least) ? ['at least', least] : ['at most', most];
    if (value >= amountOf(least) && value <= amountOf(most)) return value;
    report('out_of_range', path, { what, bound, limit });
    return undefined;
  }

  function exactlyOne(first: string, second: string, entry: object, path: string): void {
    const found = [first, second].filter(name => isThere((entry as Record<string, unknown>)[name])).length;
    if (version > 1 && found !== 1) report('exactly_one_of', path, { first, second, found: found ? 'both' : 'neither' });
  }

  function probe(name: string, component: Component, entry: Probe, path: string): void {
    exactlyOne('http', 'tcp', entry, `${path}/${name}`);
    if (component.role === 'worker' && entry.tcp && !isThere(component.port)) {
      report('worker_probe_without_port', `${path}/${name}/tcp`);
    }
  }

  function component(entry: Component, path: string): void {
    const { role, port, replicas, probes, resources, volumes } = entry;
    if (role === 'web' && !isThere(port)) report('web_component_needs_port', path + '/port');
    if (role === 'worker' && typeof port === 'number') report('worker_port_forbidden', path + '/port');
    for (const name of ['startup', 'readiness', 'liveness']) {
      const found = probes?.[name];
      if (found) probe(name, entry, found, path + '/probes');
    }
    for (const request of ['cpu', 'memory'] as const) {
      const what = request === 'cpu' ? 'amount of processor time' : 'amount of memory';
      const read = (field: typeof request | `${typeof request}Limit`) =>
        amount(resources?.[field], limits[request], what, `${path}/resources/${field}`);
      const [least, most] = [read(request), read(`${request}Limit`)];
      if (least !== undefined && most !== undefined && most < least) {
        report('limit_below_request', `${path}/resources/${request}Limit`, { request });
      }
    }
    for (const [{ size }, at] of entries(volumes)) {
      amount(size, limits.volume, 'amount of storage', `${path}/volumes/${at}/size`);
    }
    if (volumes?.length && replicas && replicas > 1) report('volume_replicas', path + '/replicas');
  }

  function build(): void {
    const { build } = spec;
    if (runsContainers && build !== null) {
      const strategy = build?.strategy;
      const none = !isThere(spec.components) || spec.components?.length === 0;
      if (strategy && strategy !== 'none' && none) report('strategy_requires_components', 'build/strategy');
      if (spec.components?.length && !isThere(strategy)) report('components_require_strategy', 'build/strategy');
    }
    if (!build) return;
    amount(build.resources?.memory, limits.build, 'amount of memory', 'build/resources/memory');
    if (build.strategy === 'image' && build.image && !build.image.includes('@sha256:')) {
      report('image_not_pinned', 'build/image', {}, facts.requirePinnedImage ? { level: 'error' } : {});
    }
    buildArguments(build.args, 'build/args');
  }

  function buildArguments(args: NonNullable<Spec['build']>['args'], path: string): void {
    for (const [argument, at] of entries(args)) {
      exactlyOne('value', 'fromEnv', argument, `${path}/${at}`);
      if (argument.value && (secretWords.test(argument.name ?? '') || facts.looksSecret?.(argument.value))) {
        report('literal_secret_in_build_args', `${path}/${at}/value`);
      }
    }
  }

  function origin(): void {
    const { license, source, upstreamPullRequests, upstreamSync } = spec;
    const relation = source?.relation;
    if (relation === 'link' && source?.upstream) report('upstream_forbidden_for_link', 'source/upstream');
    if (relation === 'link' && upstreamSync) report('upstream_sync_requires_upstream', 'upstreamSync');
    if (relation && relation !== 'fork' && upstreamPullRequests?.enabled) {
      report('upstream_prs_require_fork', 'upstreamPullRequests/enabled');
    }
    if (upstreamPullRequests?.requireApproval === false) {
      report('upstream_pr_approval_required', 'upstreamPullRequests/requireApproval');
    }
    // A linked repository is the original itself. It owes its source code only under a licence of this family.
    const asks = relation === 'link' ? agpl.test(license?.spdx ?? '') : source !== null && relation !== null;
    if (facts.repositoryIsPublic === false && asks && license !== null && !isThere(license?.sourceOfferUrl)) {
      report('sourceOfferMissing', 'license/sourceOfferUrl');
    }
    const known = license?.class === 'green' && license.spdx ? facts.licenseClass?.(license.spdx) : undefined;
    if (known !== undefined && known !== 'green') report('license_declared_mismatch', 'license/class', { class: known });
  }

  function primaryComponent(): void {
    const { domains } = spec;
    const name = domains?.primaryComponent;
    if (domains === null || name === null) return;
    if (name === undefined && webs.length > 1) {
      report('primary_component_invalid', 'domains/primaryComponent', { count: webs.length });
    } else if (name !== undefined && complete && named.get(name)?.role !== 'web') {
      report('primary_component_invalid', 'domains/primaryComponent');
    }
  }

  /** Secrets that stand in the document itself. */
  function written({ secret, value, prompt }: Setting, path: string): void {
    const isOld = version === 1;
    if (typeof value === 'string' && (secret || !isOld && facts.looksSecret?.(value))) {
      report(isOld ? 'literal_secret_value' : 'secret_in_document', path + '/value');
    }
    if (prompt?.example && facts.looksSecret?.(prompt.example)) report('prompt_example_secret', path + '/prompt/example');
  }

  function setting(entry: Setting, path: string): void {
    const found = sources.filter(source => isThere(entry[source]));
    if (found.length !== 1) {
      const params = { allowed: sources.join(', '), ...(found.length && { found: found.join(', ') }) };
      report('env_source_count', path, params);
    }
    written(entry, path);
    if (entry.secret === false && isThere(entry.generate)) report('generated_not_secret', path + '/secret');
    keypair(entry, path + '/generate/keypair');
  }

  function keypair({ name, generate }: Setting, path: string): void {
    if (generate?.kind !== 'keypair' || !generate.keypair) return;
    const { type, format, passwordEnv } = generate.keypair;
    if (format === 'base64url-raw' && type && type !== 'ed25519' && type !== 'ec-p256') {
      report('keypair_format_unsupported', path + '/format');
    }
    if (format === null || passwordEnv === null) return;
    const wrong = (reason: string) => report('keypair_password_invalid', path + '/passwordEnv', { reason });
    if (format !== 'pkcs12') return isThere(passwordEnv) ? wrong('other_format') : undefined;
    if (passwordEnv === undefined) return wrong('missing');
    if (passwordEnv === name) return wrong('itself');
    const password = settings.get(passwordEnv);
    if (!password) return everySettingHasName ? wrong('unknown_name') : undefined;
    const { secret, generate: made } = password;
    if (made === undefined) return secret === null ? undefined : wrong(secret ? 'not_generated' : 'not_secret');
    if (made?.kind && !['base64', 'hex', 'chars'].includes(made.kind)) wrong('not_generated');
  }

  function call({ component, http }: Call, path: string): void {
    const web = { expected: 'a component with the role `web`' };
    const isSmoke = path.startsWith('smoke/');
    if (component) {
      const target = named.get(component);
      if (!target && complete) {
        report('component_ref_unknown', path + '/component', isSmoke ? web : { expected: 'a component' });
      } else if (target?.role === 'worker') {
        if (isSmoke) report('component_ref_unknown', path + '/component', web);
        else if (http) report('http_job_requires_web_component', path + '/component');
      }
    } else if (component === undefined && http && !isSmoke && runsContainers && complete && !webs.length) {
      report('http_job_requires_web_component', path + '/component');
    }
  }

  /** What is wrong in the changes themselves, wherever the app runs. */
  function overrides(): void {
    checkWidths(source, report);
    const namesOf = <T extends Named>(list: List<T>) => everyHasName(list) ? byName(list) : undefined;
    const [needs, parts, schedules] = [namesOf(source.needs), namesOf(source.components), namesOf(source.cron)];
    function known(own: ReadonlyMap<string, Named> | undefined, what: string, changes: List<Named>, path: string): void {
      for (const [{ name }, at] of entries(changes)) {
        if (name && own && !own.has(name)) report('override_unknown_name', `${path}/${at}/name`, { what });
      }
    }
    const secrets = new Set(entries(source.env).filter(([entry]) => entry.secret || isThere(entry.generate)).map(([entry]) => entry.name));
    for (const [name, environment] of members(source.environments)) {
      const path = `environments/${name}/`;
      for (const [entry, at] of entries(environment.env)) {
        const isSecret = !!entry.name && secrets.has(entry.name);
        const place = `${path}env/${at}`;
        written(isSecret ? { ...entry, secret: true } : entry, place);
        if (isSecret && entry.secret === false) {
          report('environment_shows_secret', place + '/secret', {}, { fix: { path: `/spec/${place}/secret`, value: true } });
        }
      }
      known(parts, 'component', environment.components, path + 'components');
      known(schedules, 'schedule', environment.cron, path + 'cron');
    }
    for (const [name, target] of members(source.targets)) {
      const path = `targets/${name}/`;
      buildArguments(target.build?.args, path + 'build/args');
      known(parts, 'component', target.components, path + 'components');
      known(needs, 'need', target.needs, path + 'needs');
      for (const [need, at] of entries(target.needs)) {
        const type = need.name && needs?.get(need.name)?.type;
        if (type && type !== 'sql' && isThere(need.engines)) report('unknown_field', `${path}needs/${at}/engines`, { name: 'engines' });
      }
    }
  }

  overrides();
  for (const [entry, at] of components) component(entry, `components/${at}`);
  build();
  origin();
  primaryComponent();
  checkNames(spec, source, version, report);
  checkForms(spec, report);
  checkAccess(spec, report, facts);
  for (const [entry, at] of entries(spec.env)) setting(entry, `env/${at}`);
  const hasAddress = webs.length > 0 || !complete || !runsContainers;
  checkSettings(spec, version, { components: named, complete, form, hasAddress }, report, facts.matchesPattern);
  for (const list of ['jobs', 'cron', 'smoke'] as const) {
    for (const [entry, at] of entries<Call>(spec[list])) {
      call(entry, `${list}/${at}`);
      if (list !== 'smoke') exactlyOne('command', 'http', entry, `${list}/${at}`);
    }
  }
  for (const [{ schedule }, at] of entries(spec.cron)) {
    if (schedule && judgeSchedule(schedule) === 'invalid') report('cron_invalid', `cron/${at}/schedule`);
  }
  const sync = spec.upstreamSync?.schedule ? judgeSchedule(spec.upstreamSync.schedule) : 'hourly';
  if (sync !== 'hourly') report(sync === 'invalid' ? 'cron_invalid' : 'schedule_too_frequent', 'upstreamSync/schedule');
  for (const [{ required }, at] of entries(spec.checks)) {
    if (required === false) report('advisory_check', `checks/${at}/required`);
  }
  const { buckets, publicBuckets } = spec.dependencies?.objectStorage ?? {};
  const declared = new Set(buckets);
  for (const [bucket, at] of entries(publicBuckets)) {
    if (buckets && !declared.has(bucket) && !declared.has(null)) {
      report('public_bucket_undeclared', `dependencies/objectStorage/publicBuckets/${at}`);
    }
  }
  return issues;
}
