# Task Breakdown: App spec version 2

> Ordered tasks derived from [`plan.md`](./plan.md). One task is one pull request of at most about 800 changed lines (generated
> files and test documents not counted) and ships with its tests (Constitution VI).

**Epic ID**: `APW-18-app-spec-v2` · **Spec**: [`./spec.md`](./spec.md) · **Plan**: [`./plan.md`](./plan.md) · **Status**: `Draft`

## How to use

- Sequential by default; `(parallel)` may run beside the task before it. Add new tasks at the end, never renumber.
- `(ACC-18-nn)` names the criteria a task closes. **Done when** can be checked without reading the difference.
- **Gate: spike 4 is T4** (its package half is APW-16 T3). Nothing after T4 starts before it is green. If it fails, the finding goes
  back to the owner of [`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md); the reader is not bent around a wrong contract.
- `(primitives)` marks a pull request in the separate repository of the shared rule packages: package, vectors and Rust form together, described without this
  programme. The task here then pins the exact version and its hash.
- `app-spec.schema.ts`, `app-spec.rules.ts` and the version 1 test documents are not edited by any task.

## P1 — Reading version 2 (first slice)

- [ ] **T1. Copy the epic and the contracts.** Put this folder and `contracts/S1` to `S6`, in their public form (no names of other
      products, no private links, no internal notes), under `docs/specs/features/app-works/`; the other epics of this programme only refer to them. Add the new words (_need_, _right_, _rights request_, _runtime form_) to README §1, the new
      routes, codes, events, cap and switch to CONTRACTS §3 to §12. Criteria into ACCEPTANCE.md. **Done when** `docs/specs/features/app-works/tools/verify-spec-tree.mjs` passes.
- [ ] **T2. Golden record of version 1.** Record problems, effective spec, hash, build input and render input for every version 1
      document of today beside the tests of the reader, with a test that compares. No product code. **Done when** the test is green on the unchanged
      code. (ACC-18-01)
- [ ] **T3. Rule package and pin.** `@ever-co/app-spec` with schema, rules, references, overrides and vectors `(primitives)`; here the
      pinned version, the check script and its test: one changed byte fails. Pinned from `app-spec` 0.3.0 on, because 0.2.0 does not check references
      (R5, R6, R9, R11, R15, R16). The product passes its own scanner for secrets (`looksSecret`), the class of a licence and whether the repository is public,
      and asks for `source` itself; without them these checks are silent. Test: one document for each of the four. (ACC-18-22)
- [ ] **T4. SPIKE 4 — the reader.** `app-spec-v2.schema.ts`, dispatch in `app-spec.validate.ts`, types in
      `packages/contracts/src/apps/app-spec-v2.types.ts`; all neutral documents pass; problems and resolved values compared as data with the
      recorded answer of the Rust form; schema and reader have the same fields. Switch `EVER_WORKS_APP_SPEC_V2_ENABLED`, default off.
      (ACC-18-02, ACC-18-22)
- [ ] **T5. Rules and problem texts.** `app-spec-v2.rules.ts`, `app-spec-v2.refs.ts`, new codes appended, `describeIssue` sentences, both
      spellings of references. **Test**: one document per code; no secret in any output. (ACC-18-04)
- [ ] **T6. Newer files.** FR-6: unknown block blocks the effective version; route `accept-newer`; `acceptedNewerHash`; `headFileHash` (own migration, plan §3); Activity `app.spec.newer_accepted`. (ACC-18-07)
- [ ] **T7. State and migration.** `1798400000000-AddAppSpecV2State.ts` with entity fields, backup classification, evaluation of
      version 2 by the existing job; last good version rule. (ACC-18-03)
- [ ] **T8 (parallel). Robustness and limits.** Generated broken documents, time and memory limits as a nightly measurement.
      (ACC-18-25)
- [ ] **T9. Show it.** New sections in `AppSpecSections.tsx`, strings in all locales, flag `works-app-spec-v2`. **Done when** the example
      of S1 §2 is shown completely. (ACC-18-10)

## P2 — Does it fit, overrides, published schema

- [ ] **T10. Overrides.** `app-spec-v2.resolve.ts` with origins; table test for all pairs; `AppSpecViewPicker`. An `env` entry with `generate` leaves the
      resolver with `secret: true`, also when the document leaves `secret` out (S1 section 3.4): the settings card and the build hide a value
      only when that field is true. Test: such an entry is masked in both. (ACC-18-09)
- [ ] **T11. Report type and comparison.** `@ever-co/app-capability` with recorded reports `(primitives)`; `app-capability-report.ts`,
      `app-spec-v2.compare.ts`; other target named. (ACC-18-11)
- [ ] **T12. Comparison in the API and the tab.** `target` on validate and state, stored `comparison`, age of a report by APW-15's rule,
      `AppSpecFitCard`; a fake target that counts creations. Uses a static report for the cluster target until APW-15 fills it.
      (ACC-18-11)
- [ ] **T13 (parallel). Published schema.** Emitter for version 2, two versioned addresses, the selecting document at the old address,
      description on every field. **Test**: verdict equality with a JSON Schema validator. (ACC-18-05)

## P3 — Rights that grow

- [ ] **T14. Rights as data.** Rights and their difference in `@ever-co/app-spec` with property tests `(primitives)`; `app-rights.types.ts`,
      `app-spec-v2.rights.ts`. (ACC-18-14)
- [ ] **T15. Tables and service.** `1792180100000-CreateWorkAppRights.ts`, entities, `app-rights.service.ts`, event `app.rights.changed`,
      backup classification, retention. (ACC-18-14)
- [ ] **T16. Requests.** One open request, replacement, `linesHash`, answer route (rights of FR-34, interactive session), refusal memory,
      `app-rights-expire`. **Test**: outdated list, editor, API key, agent. (ACC-18-15, ACC-18-16)
- [ ] **T17. Request screen.** `AppRightsRequestCard`, notification, Activity rows. (ACC-18-15, ACC-18-24)
- [ ] **T18. First install.** Proposed access, the person's choice becomes the admins' setting, later proposals are suggestions.
      (ACC-18-23)
- [ ] **T19. Pull requests and previews.** _Asks for more_ in the change guard; withheld rights for untrusted branches as a function
      APW-15 calls. (ACC-18-16, ACC-18-20)

## P4 — Editor and upgrade

- [ ] **T20. Splice list items.** Extend `works-yaml-patch.ts`: items by index or by `name`, insert, remove; option `strict` that
      refuses the fallback. **Test**: 200 generated files, only lines of the value differ. (ACC-18-06)
- [ ] **T21. Edit job and route.** `app-spec-edit`, branch, pull request, moved base commit, conflict answer. (ACC-18-06)
- [ ] **T22. Forms, part one.** Runtime, needs, access, settings. (ACC-18-06, ACC-18-25)
- [ ] **T23. Forms, part two, and text.** Overrides, rights with reasons, desktop, catalog; text tab with schema help and problems.
      (ACC-18-06, ACC-18-25)
- [ ] **T24. Upgrade.** `app-spec-v2.upgrade.ts`, dialog, equality proof over all version 1 documents. (ACC-18-08)

## P5 — Several Apps in one repository

- [ ] **T25. File per App.** `specPath` through evaluation, effective read and guards; the create check of `app-work-create.service.ts`
      compares repository **and** file; limit 10. (ACC-18-12)
- [ ] **T26. One push, several Apps.** One tree read, one evaluation each, broken file isolated. (ACC-18-12)
- [ ] **T27. Missing and renamed files.** `fileState`, `AppSpecFilesCard`, adopt route. (ACC-18-13)

## P6 — First draft and setup

- [ ] **T28. Detection, facts.** New optional fields and probe files in `app-repository-detector.ts`; 20 small test repositories; the
      test proves that no process is started. (ACC-18-17)
- [ ] **T29. Detection, hints of a cloud's file.** Reader for the Cloudflare file, `leftOut`. (ACC-18-18)
- [ ] **T30. Draft writer and review.** `app-spec-draft.ts`, route for a draft before creation, `AppDraftReview` in the create form; no
      secret, no wide access. (ACC-18-17, ACC-18-18)
- [ ] **T31. Provisioner writes version 2.** Output guard, brief, failing step returned, three attempts, readable end. Runs against a
      scripted agent. (ACC-18-19)
- [ ] **T32. Setup groups and closed App.** `app-spec-v2.setup.ts`, `GET app-setup`, `AppSetupCard`, state for the gateway, hidden tools;
      opens within 30 seconds. (ACC-18-21, ACC-18-23)
- [ ] **T33. Switch, measurement, documents for people.** Switch behaviour with running Apps, counters, `docs/features/` page and the
      field reference generated from the schema. (ACC-18-24)
- [ ] **T34. Stage run and default.** All criteria on stage with the public example repositories; a person looks at the request card and
      the setup page and confirms that a reader without background understands what is asked; then the switch defaults to on. (ACC-18-01 to
      ACC-18-25)

## Dependencies

| Needs                                             | From           | Until then                                                                                   |
| ------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------- |
| Capability report of a real target                | APW-15         | Static report for the cluster target, recorded ones in tests                                 |
| Enforcement of rights at the door and in services | APW-17, APW-19 | Rights are recorded and shown; what has no enforcer is marked _not available on this target_ |
| Build of worker and static forms                  | APW-16         | The file is read and compared; a Deployment answers `form_unavailable`                       |
| Setup page at the gateway                         | APW-17         | The page in the App Work                                                                     |

- [ ] **T35. Need of type `app` (after T5).** Type and choice on the setup page, changed address, health question as a hook for APW-15's `verified` step, list of
      dependents before a removal. **Test**: the cases of ACC-18-26. (ACC-18-26)

## Added tasks

- [ ] **T36. Old readers do not run a version 2 file (right after T2, before T4; the first change to product code).** In today's reader a declared version above the supported
      one is the error `newer_version_not_effective`, and the evaluation keeps the last effective version; the golden record of T2 gets this one expected difference. The lowest
      product version is written into the schema's description (T13) and the field reference (T33). **Test**: a version 2 container file with `access` on the reader without
      version 2, and with the switch off. (ACC-18-27)
- [ ] **T37. Human only means a browser session (before the first route that needs it).** A mark on the session that says where it was made (page, command line, desktop shell); the guard
      refuses all but the page; the command line gets a request id and waits. **Test**: every session kind, key, Agent and assistant at one guarded route. (ACC-21-27)
