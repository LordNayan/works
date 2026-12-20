# Task Breakdown: Target-neutral App runtime

> Ordered tasks derived from [`plan.md`](./plan.md). One task is one pull request of at most about 800 changed lines (golden files not counted), with its tests.

**Epic ID**: `APW-15-target-neutral-runtime` · **Spec**: [`./spec.md`](./spec.md) · **Status**: `Draft`

## How to use

- Sequential by default; `(parallel)` may run beside its predecessor. New tasks go to the end, numbers are never reused.
- **Spike 4** (one document, two languages, one digest) must pass before T3; T1 and T2 only record. **Spike 1** (limits of the edge cloud) must pass before T11 is accepted on a real
  account; T10 to T13 can be built against the fake cloud of APW-14 before that.
- Ports with a fake until the other epic lands: `CloudSession` (APW-14), `AppPackageSource` (APW-16), `GatewayLinkPort` (APW-17), `AppSpecCheck` (APW-18), `AppTokenIssuer` (APW-19).
- "Register" means: entity in the three inventory files, backup collector and redaction row, CONTRACTS rows, Activity types, all locale files.
- Never change in the same pull request: golden files and the code they prove.

## Phase 1 — The same behaviour behind a neutral input

- [ ] **T1. Bring the epic in.** Create `docs/specs/features/app-works/APW-15-target-neutral-runtime/` from these files; program README row, TRACKER, vocabulary
      (Environment, Plan, Release), block `1792150000000` in `data-model.md`, criteria in ACCEPTANCE. **Done when**: docs build green, links resolve.
- [ ] **T2. Record today.** Add the matrix of plan §10.1: builder output and objects for 22 pairs, fixed ids and clock, and the check that keeps golden files and
      code apart. No product code. **Test**: the new specs are green on unchanged code, run twice. (ACC-15-01)
- [ ] **T3. Neutral types and the adapter.** Create `app-deploy-input.types.ts`, `packages/plugin/src/app-target/` with `toAppRenderInput`; replace the repeated union in
      `app-deployment.types.ts` by the contracts type. **Test**: adapter of every recorded case is deep-equal and byte-equal. (ACC-15-01)
- [ ] **T4. Driver contract and registry.** Create `app-target.interface.ts`, optional `appDriver` in `deployment.interface.ts`, `legacyClusterDriver`,
      `app-target.registry.ts`; descriptors for `k8s` and the managed tier. **Test**: registry on materialised plugins; a test plugin with a made-up target. (ACC-15-03)
- [ ] **T5. The four places.** Move the state repository, the facade, the target service and the contracts list to the registry. **Test**: table test of
      `deriveAppDeployTarget` for every provider id of today; existing specs unchanged. (ACC-15-02, ACC-15-03)
- [ ] **T6. The other literals, agent.** Replace comparisons in `packages/agent` by descriptor fields; add the source check with its shrinking list. **Test**: source check;
      golden files. (ACC-15-02)
- [ ] **T7. The other literals, API, web, plugins (parallel).** The same for `apps/api`, `apps/web`, `packages/plugins/k8s`. **Test**: source check list is down to contracts and
      plugins; screens unchanged in the existing browser tests. (ACC-15-02, ACC-15-03)
- [ ] **T8. Shadow, then on.** Add `AppDeployInputBuilder`, `EVER_WORKS_APP_NEUTRAL_INPUT`, the comparison with field paths only. **Test**: forced difference is logged without a
      value and the old result is used. **Done when**: 14 days and 200 deploys without a difference, then the default changes in its own pull request. (ACC-15-01)
- [ ] **T9. Capability report.** Fill the type of APW-18 T11 for the own cluster (from `checkAppCluster`; `privateNetwork` from its isolation test) and the managed tier, the service, `GET …/app-targets`, rows in the picker and target
      card. **Test**: shared shape fixtures; unread value left out; document that does not fit names the other target. (ACC-15-04)

**Useful here**: nothing changed for existing Apps, and a person sees what each target can do before choosing it.

## Phase 2 — One sample App with a domain in a customer's account

- [ ] **T10. Tables.** Four migrations of plan §3, entities, repositories. Register. **Test**: up on PostgreSQL and SQLite; old rows untouched; redaction. (ACC-15-03)
- [ ] **T11. Ledger and leases.** Create the port, its fake, the store for the edge cloud, our copy, owner check, claim rule, `handOver`. **Test**: compare-and-set with two writers; second
      server refused, also an owner change with one signature; lease ends after 15 minutes; foreign resource reported. **Gate**: Spike 1. (ACC-15-10, ACC-15-11, ACC-15-13)
- [ ] **T12. Edge driver, code and static files.** Create `packages/plugins/cloudflare-apps` with client, upload, both public address switches, read back, serve, report. **Test**: contract
      suite on recorded answers; unknown files only are sent; weekly check of limits. (ACC-15-04, ACC-15-21)
- [ ] **T13. Plan and approval.** Create the plan service, routes, rule "small changes", losses, `draft` without a Work, the list for clusters. Cost through APW-23 T18; until then "No price known". **Test**: zero writing calls; six ways out of date; each exception of the
      rule; a person only where marked. (ACC-15-05, ACC-15-06, ACC-15-07, ACC-15-08)
- [ ] **T14. Release stages.** Create `app-release.orchestrator.ts`, choice in `app-deploy`, continue and undo, marks filled before upload, gateway link through the port. **Test**: kill
      after every call to the fake. (ACC-15-09)
- [ ] **T15. Public address test.** Add the test after each deploy and its switch-off. **Test**: address switched on by hand is found and closed; Activity and notice. (ACC-15-20)
- [ ] **T16. Domain step.** Add domain choice, conflict check, route and record in the ledger, waiting with progress, the 24 hour follow-up. **Test**: foreign record untouched; slow
      certificate. (ACC-15-19)
- [ ] **T17. Plan page and progress.** Create the page, progress, resource table, history; target picker offers cloud accounts. **Test**: browser test of S2 to S5, keyboard,
      accessibility. (ACC-15-05, ACC-15-19, ACC-15-32)
- [ ] **T18. First real App.** The nightly test on a test account: `first-app` (APW-16 T3) behind the gateway, changed, removed by hand script from the ledger. **Needs**: APW-16 T13, APW-17 worker
      form with T48. **Done when**: 10 nights green. (ACC-15-20, ACC-15-21)

**Useful here**: an App runs in a customer's account, behind the gateway, with a plan before and a history after.

## Phase 3 — Needs, data, environments, leaving

- [ ] **T19. SQL and migrations.** Add the SQLite service need, restore point, migration service, export and compare before `contract`. **Test**: failing second migration; changed
      content; text search; export with text search. (ACC-15-14 part, ACC-15-22)
- [ ] **T20. Files and key-value (parallel).** Add buckets with short-lived addresses and stores. **Test**: direct upload; key opens one bucket only; second App sees nothing.
      (ACC-15-14, ACC-15-27)
- [ ] **T21. Queue and schedules (parallel).** Add queue, failed-message queue, wrapper, the timer worker and its list. **Test**: batch, retry, failed messages; 12 schedules on the small plan.
      (ACC-15-14, ACC-15-17)
- [ ] **T22. Going back.** Add history actions and the migration rule. **Test**: under 30 seconds; refused behind `contract`; cloud no longer has the version. (ACC-15-23)
- [ ] **T23. Environments and promote.** Add environments, protection, approvers, own values, promote by digest, previews as environments for APW-21. **Test**: no build on promote; starter
      cannot approve alone; untrusted preview gets no production need. (ACC-15-24)
- [ ] **T24. Rename, pause, hold, new values.** Add them with the gateway port. **Test**: redirect, name kept 30 days, schedules and queues stop and start again; a replaced value needs no new release. (ACC-15-26)
- [ ] **T25. Removal.** Add inventory, export, two steps, keep data, delete now, job `app-removal-due`; the removal port for APW-14. **Test**: clock moved; our service away on the date deletes
      nothing; changed resource is reported, not deleted. (ACC-15-26)
- [ ] **T26. Daily difference check.** Add the job, the three answers, the settings-back pull request through APW-18. **Test**: change by hand at code, value, schedule, link. (ACC-15-12)
- [ ] **T27. What an App may reach.** Add the test App that tries everything, to the nightly run. (ACC-15-27)

**Useful here**: an App with database, files and schedules lives in a customer's account, goes back, and leaves completely.

## Phase 4 — The rest of the needs

- [ ] **T28. Databases by address.** Pool, test before approval, start near the database, shared values by name. (ACC-15-15, ACC-15-16 part)
- [ ] **T29. State and steps.** Stateful classes, steps that survive a restart, plan texts for what cannot go back. (ACC-15-16)
- [ ] **T30. Vectors and browser (parallel).** (ACC-15-16)
- [ ] **T31. Outside hosts.** Enforced in the dispatch form, "not enforced" elsewhere. (ACC-15-18)
- [ ] **T32. Gradual start.** Shares, error watch, stop by itself. (ACC-15-25)
- [ ] **T33. Export and import per need.** Formats agreed with APW-24; round trip between two accounts and to PostgreSQL where the engine is the same. (ACC-15-30)

## Phase 5 — Packages on clusters and servers, containers on the edge

- [ ] **T34. Runtime image.** Create `packages/app-runtime` with `prepare`, generated configuration, refusal of unsupported settings, licence notices, pinned by digest. **Test**: same
      driver suite for the needs it offers; unsupported setting stops before start. (ACC-15-29)
- [ ] **T35. On a cluster.** Report offers `worker` and `static` as "preview"; package becomes one component; ledger as a config object; tier only with its isolation. **Test**: sample App on
      a test cluster; untrusted code refused on the tier; golden files unchanged. (ACC-15-29, ACC-15-01)
- [ ] **T36. Containers on the edge.** Copy by digest, generated front, sleep, report only with the paid plan. **Test**: sleep and wake, refusal on the small plan. (ACC-15-28)
- [ ] **T37. Switches and alerts.** Both switches in every dispatcher, signals, operator page. **Test**: nothing starts, Apps answer, pause works. (ACC-15-31)
- [ ] **T41. Billing report of a target (phase 3, after T9).** Size, running since, stopped at, disk; zero for every target but Ever Works Apps. **Test**: the
      same App on four targets, pause, changed clock. (ACC-15-35)
- [ ] **T39. Release from a package alone (phase 3, after T22).** Start from an accepted digest without a Build; `container` packages on a cluster over today's path. **Test**: folder package, catalogue package, withdrawn digest refused, plan before the Work equals the later one. Used by APW-21 T29 and APW-22 T12. (ACC-15-34)
- [ ] **T40. Second real App (phase 4).** The web interface of `ever-co/teams` on the edge target, its API elsewhere. One script runs the steps of the criterion, weekly, against a test installation. (ACC-15-33)
- [ ] **T38. On one computer (after T35).** Start command with data folder and settings file, start from the digest that is already there, description for APW-24. **Test**: one virtual machine
      without a cluster: same digest, restart keeps data, our service unreachable. (ACC-15-29)
