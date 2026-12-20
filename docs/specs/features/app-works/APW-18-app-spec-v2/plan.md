# Implementation Plan: App spec version 2

> Implementation companion to [`spec.md`](./spec.md). Every existing path below was opened on `develop` @ `9af5bb47`.
> Contracts: [`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) (fields, rules, report, proof), [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §5 (entry). `(primitives)` = in the separate repository of the shared rule packages.

**Epic ID**: `APW-18-app-spec-v2` · **Status**: `Draft`

---

## 1. Current state in the codebase

| Piece         | Where                                                                                                                                  | What it does today                                                                                            | What this epic does with it                                                    |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Shape         | `packages/agent/src/works-config/schema/app-spec.schema.ts`                                                                            | `appSpecSchema` (zod, strict, `x-` keys stripped first)                                                       | Frozen. Version 1 only                                                         |
| Validator     | `…/schema/app-spec.validate.ts`                                                                                                        | `validateAppSpecDocument`, `validateAppSpecObject`; `APP_SPEC_SUPPORTED_VERSION = 1`                          | Dispatches on version; one pipeline, two shapes                                |
| Rules         | `…/schema/app-spec.rules.ts`                                                                                                           | `APP_SPEC_RULES` R1 to R27, `evaluateAppSpecRules(spec, ctx)`                                                 | Frozen; version 2 imports the ones it shares                                   |
| References    | `…/schema/app-spec.refs.ts`                                                                                                            | `tokenizeReference`, `tokenizeTemplate`, `buildReferenceTables`, `resolveReference`                           | Extended by optional tables, off for version 1                                 |
| Problem texts | `…/schema/app-spec.issues.ts`, `packages/contracts/src/apps/app-spec-issues.ts`                                                        | `describeIssue`, `suggestKey`, append-only `APP_SPEC_ISSUE_CODES`                                             | New codes appended                                                             |
| JSON Schema   | `…/schema/emit-app-spec-json-schema.ts`, `app-spec.v1.schema.json`                                                                     | Emits and checks in the version 1 schema                                                                      | Second emitter entry for version 2                                             |
| Whole file    | `…/schema/works-config.schema.ts`, `works.v2.schema.json`                                                                              | Hands `spec` of `kind: app` to `validateAppSpecObject`                                                        | Unchanged; note: `version: 2` there is the envelope, not the App spec version  |
| Text edits    | `packages/agent/src/works-config/works-yaml-patch.ts`                                                                                  | `patchWorksYamlText`: splices values at their source range; **mapping keys only**; falls back to re-rendering | Extended to lists and block texts; a change through an alias is refused (§2.5) |
| State         | `packages/agent/src/app-spec/app-spec.service.ts`, entity `work-app-spec-state.entity.ts` (`work_app_spec_states`, one row per Work)   | Evaluation, effective version, `validateDraft`, `getState`; reads the fixed file `.works/works.yml`           | Reads the file of the App; adds version and comparison                         |
| Guards        | `…/app-spec/app-spec-guarded-blocks.ts`, `packages/agent/src/app-works/app-change-guard.ts`                                            | Blocks an agent may not change alone                                                                          | Version 2 rights added as _asks for more_                                      |
| Detection     | `packages/agent/src/app-works/app-repository-detector.ts`                                                                              | `detectAppRepository(snapshot)`, pure; drafts version 1                                                       | Extended; second writer for version 2                                          |
| Agent         | `packages/agent/src/app-works/app-provisioning.service.ts`, `app-provisioning-feedback.service.ts`, `app-provisioning-output.guard.ts` | Attempts, evidence, writable paths                                                                            | Output may be version 2                                                        |
| API           | `apps/api/src/works/work-app-spec.controller.ts`, `apps/api/src/onboarding/works-schema.controller.ts`                                 | State, validate, Blueprint runs; two public schema routes                                                     | New routes below                                                               |
| Screen        | `apps/web/src/components/works/detail/settings/app-spec/AppSpecPageClient.tsx`, `AppSpecSections.tsx`, `AppSpecProblemsList.tsx`       | Read-only sections and problems                                                                               | New sections, edit mode, requests                                              |

**Facts that decide the design:**

1. Version 1 meaning lives in four modules with about 5,000 lines. Changing them in place cannot be proven safe. So version 2 is built beside them and the only edits in
   shared files are the dispatch and optional parameters.
2. A build of today reads an App spec 2 as version 1 with warnings `unknown_field_newer_version`, so it would ignore `access`. From this epic on an unknown newer block
   blocks the change of the effective version (FR-6). For installations that are older, catalog entries carry a minimum platform version (APW-22). A repository that is
   connected directly has no catalog entry, so the same block goes into today's reader as the first product change (T36, FR-65): `structuralFindingFor` gives the error
   `newer_version_not_effective` instead of the warning when the declared version is above `APP_SPEC_SUPPORTED_VERSION`, and the evaluation keeps the last effective version.

    **Standing rule (decided by the lead on 2026-12-20):** when version 2 (or a later one) comes into force, a newer file whose ignored blocks could restrict access never
    comes into force by acceptance. Accepting a newer file (FR-6, `POST :id/app-spec/accept-newer`) only removes `newer_version_not_effective` from its reading; under T7
    option (b) the file is still read, not in force, and with the switch off a newer file cannot be accepted at all (`503 spec_v2_off`). APW-15 (a) honours the same rule.

3. The create path refuses a second App Work for the same repository with `app_work_exists` (`packages/agent/src/app-works/app-work-create.service.ts`). Several Apps per
   repository need the file path in that check.
4. The path `.works/works.yml` is a constant in several places (`APP_WORK_SPEC_PATH`, `APP_SOURCE_SPEC_FILE`, `APP_PROVISIONING_SPEC_PATH`, `APP_BLUEPRINT_SPEC_PATH`). The
   constants stay; the functions get a path argument that defaults to them.

## 2. Architecture

### 2.1 The rule packages `(primitives)`

Two new framework-free packages, each with a Rust form that passes the same vectors. They take a parsed document and give codes and paths; reading YAML, places and sentences stay here.

```
@ever-co/app-spec          schema.json (hand-written, S1) · rules.json (number, code, severity, parameters, English sentence)
                           checkRules · readReferences · resolve · rightsOf · compareRights · hashOfDifference
                           vectors: valid, invalid with expected codes, all version 1 documents of today, the list of categories
@ever-co/app-capability  report shape (S1 §6) · compare(document, report, others) · vectors: reports with the expected comparison
```

This product pins the exact versions with their hashes. `packages/contracts/scripts/check-app-spec-v2.mjs` (new) compares the installed files with the pinned hashes and the fields of
schema and reader. It runs in the existing test command of the package, so no workflow file changes.

### 2.2 Modules (all new, under `packages/agent/src/works-config/schema/v2/`)

| File                                                  | Content                                                                                                                                                                                                                                        |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app-spec-v2.schema.ts`                               | `appSpecV2Schema`; imports unchanged version 1 blocks from `app-spec.schema.ts` and adds the blocks of S1 §3, with `group`, `migrations.contract` and `commandPhase`, and all need types                                                       |
| `app-spec-v2.rules.ts`                                | Runs the rules of `@ever-co/app-spec` (V2-01 to V2-12, `need_declared_twice`, `sign_in_mode_unavailable`) and the version 1 rules that still apply (all of R1 to R27; R1, R2, R14, R18 limited to the container form); adds place and sentence |
| `app-spec-v2.refs.ts`                                 | Tables for `app.*` and `needs.<name>.*`; normalises `${…}` of S1 §5 to the version 1 grammar; every other `$` is plain text                                                                                                                    |
| `app-spec-v2.resolve.ts`, `.compare.ts`, `.rights.ts` | Thin calls of `resolve` (values and origins, FR-23 to FR-25), `compare` (FR-26 to FR-28), `rightsOf`, `compareRights`, `hashOfDifference` (FR-30 to FR-35)                                                                                     |
| `app-spec-v2.setup.ts`                                | `setupGroups(spec)`, `missingForStart(spec, values, needs, connections)` (FR-20, FR-56)                                                                                                                                                        |
| `app-spec-v2.upgrade.ts`                              | `proposeUpgrade(text)` → changes or the reason why not (FR-48)                                                                                                                                                                                 |

All are pure and without I/O. `validateAppSpecDocument` reads `spec.appSpecVersion` after the size and YAML checks: `1` or absent → today's pipeline; `2` → the new one;
greater → the new one with the newer-version rule. The result type gets two optional fields (`appSpecVersion`, `ignoredBlocks`). The neutral order of problems is: errors
first, then line, then code. A file the new one takes goes through the stricter YAML step of §2.5 first.

### 2.3 Codes

The stable code of a problem is snake case; the rule number of S1 §4 is an extra field `rule`. Appended to `APP_SPEC_ISSUE_CODES`:

| Rule           | Code                                                       | Rule    | Code                                                                     |
| -------------- | ---------------------------------------------------------- | ------- | ------------------------------------------------------------------------ |
| V2-01          | `needs_spec_version_2`                                     | V2-08   | `secret_in_document`                                                     |
| V2-02, S1 §3.4 | `form_forbids_field` (also `cron`, `jobs` in a static App) | V2-09   | `reserved_name`                                                          |
| V2-03          | `sql_engine_unavailable`                                   | V2-10   | `rights_waiting` (info on the Deployment)                                |
| V2-04          | `need_unavailable`                                         | V2-11   | `preview_rights_withheld`                                                |
| V2-05          | `public_route_too_wide`                                    | V2-12   | `app_id_permanent`; `app_file_unclear` when two files claim the same App |
| V2-06          | `public_access_proposed` (warning)                         | S1 §3.2 | `need_declared_twice`                                                    |
| V2-07          | `purpose_missing`                                          | S1 §3.3 | `sign_in_mode_unavailable`                                               |

Also: `form_unavailable`, `limit_above_target`, `override_not_allowed`, `environment_wider_access`, `app_name_mismatch`, `category_unknown`, `newer_version_not_effective`,
`target_unknown_now`. V2-09 applies to version 2 only, because a version 1 file may hold such names today.

The list in code is the authority, and the table and the line above are examples (decided by the lead on 2026-12-20). `APP_SPEC_ISSUE_CODES` in
`packages/contracts/src/apps/app-spec-issues.ts` holds today's version 1 codes, every code of the pinned `AppIssueCode` (T5), and the codes the product adds itself:
`newer_version_not_effective` and `spec_not_checked` today, then `app_id_permanent`, `app_file_unclear`, `app_name_mismatch` and `target_unknown_now` with the tasks
that find them. The codes of the shared rules are named in S1 §4, not here. Four of them are codes of the text that Works already had: `file_too_large`,
`yaml_syntax`, `duplicate_key` and `yaml_alias_limit` came into the shared list with `@ever-co/app-spec` 0.9.0, and have been the first four of
`APP_SPEC_ISSUE_CODES` since version 1. They keep Works' sentences, which have parameters (`bytes`, `maxBytes`, `key`, `max`, `limit`), so the codes
appended as the shared rules' (`APP_SPEC_SHARED_ISSUE_CODES`) stay 26 (decided by the lead on 2026-12-20).

### 2.4 Rights

`packages/agent/src/app-spec/app-rights.service.ts` (new) owns both new tables. It is called by the evaluation after a version became effective, by the first-install
dialog, and by the answer route. It offers `grantedFor(workId, environment)`, the only source that APW-15 (Deployment), APW-17 (policy) and APW-19 (services) read. A change
emits the in-process event `app.rights.changed` with ids only. Existing App Works on version 1 have no row; a missing row means _version 1 rules_, so nothing changes for
them.

### 2.5 The YAML step and the round trip (decided by the lead on 2026-12-20, from spike 4)

**Which files.** Today's reading decides whether a file is of version 2, as S1 §1 says: the switch `EVER_WORKS_APP_SPEC_V2_ENABLED` is on and `spec.appSpecVersion`, as
today's YAML step reads it, is a number above 1, or is there but is not a version at all (a text, a boolean, `null`, a block, a list, zero, a negative
number or a fraction below 1, as the shared `appSpecVersionOf` reads it). Such a statement is read by the newest version (`newestAppSpecVersion`, 2), whose rules refuse it as they always did. A file
with no `appSpecVersion` is of version 1. When today's step cannot make a value at all (its alias limit of 99, an unknown alias, an alias inside its own anchor), the
version is read from the parsed document without expanding anything. Such a file goes through the YAML step of S1 §1 (`schema/v2/app-spec-v2.yaml-step.ts`) instead of
the rest of today's step. A version 1 file, and every file with the switch off, is read exactly as today: `duplicate_key` not fatal, `%YAML 1.1` honoured, depth counted
from `spec` with the limit 12, tags read. `validateAppSpecObject` leaves depth to the shared rules for an object of version 2 and newer and keeps its own check of 12
levels from `spec` for version 1.

**The step.** It reads YAML 1.2 with the core schema only: `-0` is 0 and `<<` is a plain key. As the shared rules' README says (section "The text"), the whole text is
judged first — its size (more than 256 KiB is `file_too_large`, as today), a carriage return alone as a line end, a directive other than `%YAML 1.2`, more than one
document and every other syntax error, each `yaml_syntax` at the root — and then every place in the order of the text, where the first refusal counts:

- `yaml_syntax` for any tag, an escape that is a lone surrogate (a pair is one character), an alias whose anchor is not defined and an alias inside its own anchor;
- `invalid_type` for a key that is not text, and `yaml_syntax` for a tagged key or a key with a lone surrogate, at the block that holds the key; `duplicate_key` for a
  key that is there twice, at the key itself (its own path);
- `out_of_range` for a number that is not finite or a whole number beyond ±9,007,199,254,740,991 in any form (`1e20` too), at its place;
- `yaml_alias_limit` for more than 100 alias nodes, or more than 10,000 nodes made by them, at the alias that passes the limit. A node is a block, a list or a value;
  keys do not count. Each alias counts every node of the value it stands for, the aliases inside it expanded. The node limit is given in the existing parameter `limit`;
- `out_of_range` for more than 128 levels (the root is level 1, a value adds none), at the first place that is too deep. Depth 12 from `spec` is left to the shared
  rules.

Before all of these, a reader that has the file's bytes (`getFileBytes`, the GitHub provider today: `AppSpecService` and the source initializer) refuses a
file whose bytes are not UTF-8 as `yaml_syntax` at the root, `reason` `NOT_UTF8`, at the first such byte (`schema/v2/app-spec-v2.text-bytes.ts`,
`validateAppSpecBytes`). A version 1 file reads each such byte as U+FFFD, as today. The source initializer, which writes the file, leaves a file with such
a byte untouched as `works_yml_unparseable` in every version, so the person's bytes are never written back as U+FFFD. That read asks for
`APP_SPEC_FILE_MAX_BYTES` at most: a larger file is not downloaded, and is `file_too_large` on the size the provider answers (the source initializer
leaves it untouched as `works_yml_unparseable` too).

A refused file has one error and the rules do not run; its result still carries `appSpecVersion` and a version 2 reading that holds the one problem. No issue code is
new. The loader (`works-yaml.ts`) allows 128 levels in every version (`MAX_WORKS_YAML_DEPTH`, 64 before), so a file the step reads is never refused by the loader for
its depth. The 191 rows of the shared `yaml.json` are a test of the step end to end through `validateAppSpecDocument`, and the rows at 128 and 129 levels through the
loader too (`schema/v2/__tests__/yaml-vectors.spec.ts`).

**The round trip.** `patchWorksYamlText` (`works-config/works-yaml-patch.ts`) splices the changed node into the text in blocks, in lists (block and flow: an item
changed, added after the last one or removed, a new key in a flow mapping inside a list) and in block texts (literal and folded: the style stays when the new text allows
it, the chomping follows the new text). A path may hold list indexes. A change it cannot write so is refused with `WorksYamlNotWritableError` (`reason`, `path` and the
`value` that was to be written), and nothing is written; S1 §8 says the document is never written anew:

- `aliased_value`, in every version: the path passes a YAML alias. A change of the value under an anchor is written there, so its aliases read the new value.
- `not_spliceable`: the splice cannot make the change, or its result does not read back as the document the caller computed. A file of version 1 keeps the Document
  fallback (comments kept, layout re-rendered) as before; a file of version 2 and newer never takes it. The version is read from the text being patched with the gate's
  own reading (`appSpecVersion2OfDocument` of `app-spec.validate.ts`). Writing the document anew (`yaml.stringify`) is refused in every version, and so is a text that
  does not parse.

Over the 1,540 changes of spike 4's corpus, 1,535 are spliced, 5 are refused (`aliased_value`) and none needs a fallback. What a splice cannot make, so the Document
fallback in version 1 and `not_spliceable` in version 2: a file with a `__proto__`, `constructor` or `prototype` key, removing the only key of a block or the only item
of a block list, removing the first key of a list item when a comment stands before the next key, a block text whose first line starts with a blank or whose header has
an indentation indicator, a block item replaced by a value of another kind, and a file whose root is not a mapping. A path into a list item that is a text, and an index
past the end of a list, are `not_spliceable` in every version.

The callers answer one code for both reasons: the ready handler fails with `works_yml_not_writable` and its `app.source.failed` Activity row carries `notWritable`
(`reason`, `path`, `value`); the Blueprint apply refuses with `worksYmlNotWritable` (its camelCase spelling, beside `worksYmlUnparseable`) and the same `notWritable`, which
the ready handler records as `blueprint_worksYmlNotWritable`. The App source card shows both with one sentence (`failedReasons.works_yml_not_writable`, 21 locales) that sends the person to the Work's Activity, with an
**Open Activity** link (decided by the lead on 2026-12-20, Q-Y7). There the failed entry's summary names the change: the file, the path joined with dots and the value,
plain or as compact JSON and cut to 200 characters ending with "…" (`works-config/works-yaml-change-summary.ts`, within the 500 characters of
`activity_log.summary`); the details keep the whole value. A value that may hold a secret is shown as "(hidden)" and kept as `valueHidden: true` without the value: a
path under `env`, `secrets` or build arguments, a key whose name says secret (`redactBody`'s names), a URL with credentials (`redactUrl`'s rule, now in
`utils/url-credentials.ts`), a token-like query (`token`, `access_token`, `key`, `sig`, `…signature`) and a value the shared `containsSecret` flags.
`works_yml_unparseable` and `blueprintUnparseable` stay for a file that does not parse. The 239 rows of the shared `patch.json` are a test of this product
(`works-config/__tests__/works-yaml-patch.vectors.spec.ts`), with the switch on and off: 234 give their `written` text byte for byte, 5 are refused as `aliased_value`.
Both vector files are pinned with the shared rules at `f05f209e` (`@ever-co/app-spec` 0.9.0) (`packages/contracts/vendor/primitives/PIN.json`) and read where they are vendored.

## 3. Data model

Migration `1798400000000-AddAppSpecV2State.ts` — columns on `work_app_spec_states`, all nullable or with a default:

| Column              | Type                                    | Use                                                        |
| ------------------- | --------------------------------------- | ---------------------------------------------------------- |
| `specPath`          | varchar 200, default `.works/works.yml` | The file of this App                                       |
| `appSpecVersion`    | int null                                | Declared version of the head                               |
| `acceptedNewerHash` | varchar 64 null                         | FR-6: hash of a newer file a manager accepted              |
| `headFileHash`      | varchar 64 null                         | FR-6: sha256 of the head's file bytes as read (T6)         |
| `comparison`        | simple-json null                        | Last result per target id: problems, report time           |
| `fileState`         | varchar 16, default `present`           | `present` · `missing` · `asked`                            |
| `draft`             | simple-json null                        | Origin per line, left-out list, until the first valid file |

`headFileHash` has its own migration, `1798400001000-AddAppSpecHeadFileHash.ts` (T6): the sha256, as 64 lowercase hex digits, of the file bytes exactly as read, with
no newline or encoding normalisation, written by every evaluation that read the file (`null` when the file is missing). The GET state shows it, with `newerAccepted`,
only while the head is a newer file and the switch is on; accept-newer compares the hash it is sent with it, so a manager accepts exactly the file that was read.

Migration `1792180100000-CreateWorkAppRights.ts`:

- `work_app_rights`: `id`, `workId` (cascade), `environment` varchar 48, `granted` simple-json, `refused` simple-json, `specHash`, `grantedByUserId` null, `grantedAt`,
  `tenantId`, `organizationId`, timestamps; unique (`workId`, `environment`).
- `work_app_rights_requests`: `id`, `workId` (cascade), `environment`, `state`, `lines` simple-json, `linesHash`, `commitSha`, `specHash`, `answeredByUserId`, `answeredAt`,
  `expiresAt`, scope columns, timestamps; index (`workId`, `state`). One open row per App and environment: checked under the evaluation lock of `app-spec.service.ts` and by
  a unique `openKey` (null when closed).

Backup (R-25): both tables join the `works` domain in `packages/agent/src/account-transfer/backup/collectors/domain-specs.ts`, record-only; a restored App keeps its granted
rights but every open request is restored as `expired`. Retention: answered requests 24 months. Shared types in `packages/contracts/src/apps/`: `app-spec-v2.types.ts`,
`app-capability-report.ts` (type of S1 §6 from `@ever-co/app-capability`, filled by APW-15), `app-rights.types.ts`; exported from its `index.ts`.

## 4. API

Controller `apps/api/src/works/work-app-spec.controller.ts` (extended) unless said otherwise. Errors use `{ status, code, message }`.

| Route                                                                                                 | Role                                          | Human only  | Chat, MCP, CLI |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------- | -------------- |
| `GET :id/app-spec?target&environment` (extended)                                                      | viewer                                        | no          | existing tool  |
| `POST :id/app-spec/validate` (extended: `target`)                                                     | viewer                                        | no          | existing tool  |
| `POST :id/app-spec/edit` → 202, pull request or commit; body: base commit, changes by path, or text   | editor                                        | no          | CLI            |
| `GET :id/app-spec/upgrade` and `POST :id/app-spec/upgrade` → 202                                      | editor                                        | no          | CLI            |
| `GET :id/app-spec/files`, `POST :id/app-spec/files/adopt` (`same` or `new`)                           | viewer; manager                               | adopt: yes  | no             |
| `POST :id/app-spec/accept-newer` (hash)                                                               | manager                                       | yes         | no             |
| `POST api/works/app-source/draft` → draft of a repository before creation                             | member                                        | no          | CLI, MCP       |
| `GET :id/app-rights`, `POST :id/app-rights/requests/:rid/answer` (`linesHash`, lines)                 | viewer; manager, owner for the lines of FR-34 | answer: yes | read only      |
| `GET :id/app-setup` (missing things, groups)                                                          | viewer                                        | no          | CLI, MCP       |
| `GET api/schema/app-spec.v1.schema.json`, `…/app-spec.v2.schema.json` in `works-schema.controller.ts` | public                                        | no          | —              |

`GET api/schema/app-spec.schema.json` stays and becomes a short document that selects version 2 when `appSpecVersion` is 2 and version 1 otherwise; so every editor that
points there keeps working. New codes: `rights_list_changed` 409, `rights_answer_human_only` 403, `spec_base_moved` 409, `app_file_limit` 429 (cap
`EVER_WORKS_APPS_MAX_PER_REPOSITORY`, default 10), `spec_v2_off` 503.

`POST :id/app-spec/accept-newer` (T6, decided by the lead on 2026-12-20), body `{ hash }` (the GET state's `headFileHash`), in this order: `404 not_found` (not visible to
the caller), `422 notAnAppWork`, `403 managerOnly`, `403` when the caller is not a person in a signed-in session, `503 spec_v2_off`, `409 spec_base_moved` (the hash is
not the newer file at the head), `429` from the throttle (10 per minute per member). Success is `202` with one evaluation requested; accepting the same hash again
answers `202` with `alreadyAccepted` and does nothing more.

## 5. Jobs

- `app-spec-evaluate` (existing id in `packages/agent/src/tasks/app-works-jobs.ts`, task in `packages/tasks/src/tasks/trigger/app-spec-evaluate.task.ts`): one push starts
  one read of the tree and one evaluation per App Work of that repository.
- `app-spec-edit` (new): applies an edit or upgrade through `GitFacadeService.commitFiles` and `createPullRequest`; branch `ever-works/app-spec-<short id>`; one open edit
  branch per App, later edits are added to it.
- `app-rights-expire` (new, daily `40 3 * * *`): FR-36. Drafting runs in the request (read-only, at most 30 files of 256 KiB, 8 s); the agent path uses `app-provision` of
  APW-04.

## 6. Web

Route `apps/web/src/app/[locale]/(dashboard)/works/[id]/settings/app-spec/page.tsx` stays. New under `apps/web/src/components/works/detail/settings/app-spec/`:

| Component              | Use                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppSpecViewPicker`    | Target and environment; origin badge per value                                                                                                          |
| `AppSpecFitCard`       | One line per target: _Fits_, _Does not fit_ (problems), _Unknown_                                                                                       |
| `AppSpecEditor`        | Two tabs _Form_ and _Text_; forms `RuntimeForm`, `NeedsForm`, `AccessForm`, `RightsForm`, `SettingsForm`, `OverridesForm`, `DesktopForm`, `CatalogForm` |
| `AppRightsRequestCard` | Request with lines, reason, checkboxes, **Allow selected**, **Refuse**                                                                                  |
| `AppSpecFilesCard`     | Further files, renamed and missing files                                                                                                                |
| `AppSpecUpgradeDialog` | Difference and _Result is the same_                                                                                                                     |
| `AppDraftReview`       | Used by `AppWorkForm.tsx` in the create flow: _Found_ and _Guessed_ lines                                                                               |
| `AppSetupCard`         | Numbered groups of APW-07's setup values, needs and connections                                                                                         |

`AppSpecSections.tsx` gets the sections `runtime`, `needs`, `access`, `rights`, `desktop`, `catalog`, `overrides`.

Main strings (leaf names under `dashboard.workDetail.settings.appSpec`): `fit.yes` "Fits", `fit.no` "Does not fit here", `fit.unknown` "We could not ask {target}",
`fit.other` "Fits on {target}", `rights.title` "This version asks for more", `rights.note` "The app runs with its current rights until you answer.", `rights.author` "Reason
given by the author", `rights.changed` "The list changed while you read it. Check it again.", `edit.save` "Open pull request", `edit.conflict` "Somebody changed this value
after you opened the page.", `upgrade.same` "The result is the same as today.", `draft.found` "Found", `draft.guessed` "Guessed", `draft.leftOut` "Not copied",
`setup.closed` "This app is not ready yet. {people} can finish its setup.". All locale files in `apps/web/messages/` in the same pull request.

## 7. Detection and the agent

`app-repository-detector.ts` keeps its function and result; new optional fields `form`, `entry`, `assetsDir`, `installCommand`, `devCommand`, `needs`, `origins`, `leftOut`.
Frameworks come from the data table of APW-16, so there is one list. New probe files: framework configuration files as text (never run), `wrangler.toml`, `wrangler.json`,
`wrangler.jsonc`, workspace files. The reader of the Cloudflare file takes `main`, `assets.directory`, `compatibility_date`, `triggers.crons`, and from bindings only type
and name; every other key lands in `leftOut` by name without value. The writer for version 2 sits in `packages/agent/src/app-works/app-spec-draft.ts` (new). The output
guard of APW-04 accepts `.works/apps/<name>.yml` for the App it works on and refuses a draft with wider access than `members`.

## 8. Switches, telemetry, failure

`EVER_WORKS_APP_SPEC_V2_ENABLED` (default `false` until ACC-18-01 and ACC-18-02 are green on stage, then `true`); read strictly as R-30 says. Web flag `works-app-spec-v2`.
Counters: `app_spec_version`, `app_spec_issue`, `app_spec_fit`, `app_rights_request`, `app_draft`; labels are codes and kinds only.

Activity (type `app_spec`): `app.spec.drafted`, `app.spec.upgrade_proposed`, `app.spec.file_missing`, `app.spec.file_adopted`, `app.spec.newer_accepted`,
`app.rights.requested`, `app.rights.replaced`, `app.rights.allowed`, `app.rights.refused`, `app.rights.expired`, `app.setup.closed`, `app.setup.completed`; with feed
rows and "never publish" entries as R-34 asks. This list is the authority for the keys, and FR-61 names each one (decided by the lead on 2026-12-20). `app.spec.newer_accepted` (T6) records who accepted, the Work, the declared version and the first 12 hex digits of the file hash, never any file
content; its feed row is narrated by action (`FEED_ACTION_NARRATORS`, key `appSpecNewerAccepted`, 21 locales). Notification
`app_rights_requested` (manager, normal, key `work:<id>:rights`).

| Failure                                                                 | Behaviour                                                                                                                                                                         |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git provider does not answer                                            | Effective version stays; state `unreadable`; retried by the next read                                                                                                             |
| Report cannot be read                                                   | `target_unknown_now`; approval is not possible, old Deployment untouched                                                                                                          |
| Splice cannot keep the rest of the text                                 | The form save is refused; the text tab opens with the wanted value marked                                                                                                         |
| A change cannot be written in place (`aliased_value`, `not_spliceable`) | Nothing is written: the ready handler answers `works_yml_not_writable`, the Blueprint apply `worksYmlNotWritable`, both naming the change; a form save is refused as above (§2.5) |
| Two evaluations at once                                                 | Existing sequence numbers of `work_app_spec_states`; only the newest writes rights                                                                                                |
| Crash between effective version and request                             | The next evaluation computes the same difference and opens it; no right is ever granted by default                                                                                |
| Switch turned off with version 2 Apps running                           | They keep their last Deployment; new ones answer `spec_v2_off`                                                                                                                    |

## 9. Tests

- Packages `(primitives)`: every vector in both languages. Contracts (Vitest): pin check, same fields in schema and reader, all neutral documents.
- Agent (Jest, `packages/agent/src/works-config/schema/v2/__tests__/`): version 1 golden record, rules, references, overrides, comparison, rights (property tests: a subset
  never opens a request), upgrade equality, splice round trip with 200 generated files and the 234 vectors of spike 4, 1,000 broken documents, the YAML step of §2.5 in both versions.
- API (Jest next to the controllers, R-22): roles, human-only, conflicts, public schema.
- Web: unit tests per component; `apps/web/e2e/flow-app-spec-v2.spec.ts` for S2, S4, S5, S11 with keyboard and axe.
- Spike 4: `packages/agent/src/works-config/schema/v2/__tests__/one-result.spec.ts` compares this reader with the recorded answers that the Rust form wrote into the vectors, as data.

## 10. Phases and constitution

P1 rule packages, golden record, reader (spike 4) · P2 comparison, overrides, published schema · P3 rights and requests · P4 editor and upgrade · P5 several Apps · P6
drafting and setup. P1 and P2 are usable by themselves: version 2 files are read, checked and shown. Constitution — I, II: the comparison takes a report, no target name in
code. III: rights are decisions of people, the file stays the source. IV: jobs by the provider. V: additive migrations with their entities in one pull request. VI: golden
record is the first commit. VII: values never in problems; `leftOut` holds names only. X: codes appended; version 1 modules get no behaviour change (checked by T2's
record).
