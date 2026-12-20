# Implementation Plan: Target-neutral App runtime

**Epic ID**: `APW-15-target-neutral-runtime` · [`./spec.md`](./spec.md) · [`./tasks.md`](./tasks.md) · **Status**: `Draft`

> Every existing path below was opened in the source tree (`develop` @ `9af5bb47`). Paths marked **(new)** are created by this epic.

## 1. Current state in the codebase

| Layer           | File                                                                                        | What it does today                                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deploy input    | `packages/plugin/src/contracts/capabilities/app-deployment.types.ts`                        | `AppRenderInput`, `AppTargetRef { workId, namespace, target, kubeContext?, clusterFingerprint? }`, results, snapshots, `AppDeployHooks`                                                                                              |
| Plugin contract | `packages/plugin/src/contracts/capabilities/deployment.interface.ts`                        | optional App members (`supportsApps`, `deployApp`, `getAppStatus`, `runAppJob`, `destroyApp`, `scaleApp`, `getAppLogs`, `checkAppCluster`, `prepareAppNamespace`, `publishAppHosts`, `readNamespaceExpiry`), `isAppDeploymentPlugin` |
| Builder         | `packages/agent/src/app-runtime/app-render-input.builder.ts`                                | `AppRenderInputBuilder.build` makes the input from spec, Build, values, hosts                                                                                                                                                        |
| Orchestrator    | `packages/agent/src/app-runtime/app-deploy.orchestrator.ts`                                 | phases, lock, results                                                                                                                                                                                                                |
| Facade          | `packages/agent/src/facades/app-runtime.facade.ts`                                          | picks the plugin, opens the kubeconfig, worker only                                                                                                                                                                                  |
| Renderer        | `packages/plugins/k8s/src/app/app-manifest.renderer.ts` and its neighbours                  | objects from `AppRenderInput`                                                                                                                                                                                                        |
| State           | `packages/agent/src/entities/work-app-runtime-state.entity.ts`, `work-deployment.entity.ts` | one row per Work; attempts with `appTarget`, `appTrigger`, `buildId`, `appRender`                                                                                                                                                    |
| Lists           | `packages/contracts/src/apps/app-runtime.ts`                                                | phases, states, outcomes; append-only                                                                                                                                                                                                |

### 1.1 Where names of targets are fixed today

1. `packages/contracts/src/apps/app-source.ts` (`APP_DEPLOY_TARGET_CHOICES`), re-exported as `APP_DEPLOY_TARGETS` in `app-runtime.ts`; the plugin package repeats the union by hand in `app-deployment.types.ts`.
2. `packages/agent/src/database/repositories/work-app-runtime-state.repository.ts`: `deriveAppDeployTarget`, `MANAGED_APPS_DEPLOY_PROVIDER_ID`,
   `APP_CAPABLE_DEPLOY_PROVIDER_IDS`.
3. `packages/agent/src/facades/app-runtime.facade.ts`: `APP_MANAGED_DEPLOY_PROVIDER_ID`, `APP_TIER_CAPABILITY`, `isAppDeploymentTarget`, `normaliseTarget`, `buildRef`.
4. `packages/agent/src/app-runtime/app-target.service.ts`: `ensureDeployProvider` with the literal `'k8s'`, and `isYourClusterPlugin`.

Fifty source files (tests and migrations not counted) compare with one of the literals. Most ask one of four questions: is it ours or the customer's; does it
need cluster access; may it have this dependency provider; which words does the page show. §4.1 turns those questions into fields.

**Cluster-shaped in today's input**: `ref.namespace`, `ref.kubeContext`, `ref.clusterFingerprint`; `ingress.*`; `network.*`; `policy.podSecurity`, `runtimeClassName`, `quota`, `limitRange`,
`requireIsolationEnforced`; a component's `internalUrl`; `storageClass` (the storage class for new volume claims; a claim that exists keeps its own class). Neutral: identity, release, image, components, jobs, schedules, tests, values, hosts, preview.

## 2. Architecture

```
document + Build/package + values + hosts
        │ AppDeployInputBuilder (neutral part)            AppTargetRegistry (what each plugin declares)
        ▼                                                          │ driver for a choice and an account
AppDeployInput { core, target: {kind:'kubernetes'|'edge-cloud'|…} } ─┤
        ├─ kubernetes ► toAppRenderInput() ► deployApp() of today's plugins, unchanged
        └─ edge-cloud ► driver.plan / apply(stage) ► cloud API ► ledger in the account
```

The orchestrator of today keeps clusters. A second one, `AppReleaseOrchestrator`, runs the stages of [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §3 for drivers that take packages.

## 3. Data model

All additive. Block `1792150000000`, reserved by name only: each migration takes a timestamp above the newest one on `develop` when its pull request opens (the re-stamp rule of [data-model.md](../data-model.md) §4).

| Migration                                 | Content                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `1792150000000-AddAppTargetCloudAccount`  | `work_app_runtime_states.cloudAccountId` uuid null, set null when the account object goes |
| `1792150100000-CreateAppEnvironments`     | table `work_app_environments`                                                             |
| `1792150200000-CreateAppPlansAndReleases` | tables `work_app_plans`, `work_app_releases`; `work_deployments.releaseId` uuid null      |
| `1792150300000-CreateAppResources`        | table `work_app_resources`                                                                |

| Table                   | Columns (beside id, `workId`, `tenantId`, `organizationId`, dates)                                                                                                                                                                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `work_app_environments` | `name` (48), `kind` (`production`, `named`, `preview`, `move` for APW-24), `target` (24), `cloudAccountId`, `region`, `state`, `liveReleaseId`, `host`, `hostState`, `autoApproveSmall`, `protected`, `approvers` json, `twoPeople`, `report` json, `reportAt`, `pausedAt`, `closedAt`, `deleteAfter`, `keepData`; unique (`workId`, `name`) |
| `work_app_plans`        | `environmentId`, `packageDigest`, `specHash`, `reportHash`, `ledgerVersion`, `items` json, `losses` json, `state` (`open`, `approved`, `rejected`, `expired`, `used`), `decidedBy`, `decidedAt`, `expiresAt`                                                                                                                                 |
| `work_app_releases`     | `environmentId`, `buildId` null, `planId`, `packageDigest`, `sentHash`, `commitSha`, `form`, `stage`, `stages` json, `state`, `errorCode`, `errorDetail` json (names only), `startedBy`, `place`, `liveAt`, `endedAt`; index (`environmentId`, `createdAt`)                                                                                  |
| `work_app_resources`    | copy of the ledger: `cloudAccountId`, `environment`, `kind`, `providerId`, `name`, `region`, `state` (`claimed`, `owned`, `kept`, `deleted`), `packageDigest`, `settingsHash`, `ledgerVersion`, `syncedAt`; unique (`cloudAccountId`, `kind`, `name`)                                                                                        |

`work_app_runtime_states` stays the record for clusters. An environment row `production` is made for a Work when it first uses a driver that takes packages. Release rows
older than the last 200 per environment lose `stages` detail, never their line. Registered, backed up and classified like every new table (R-25).

**Ledger in the account.** One small SQLite service database, `ever-ledger-<installation id>`, with tables `installation`, `resources`, `releases`, `leases`. Every write is one batch
with `WHERE version = :read`; zero changed rows means "somebody else was first". A driver for another kind of target brings its own store with the same port:
`AppLedgerPort { open, read, claim, own, update, release, lease, renew, end, handOver }`. `handOver` changes the owning server: signed by the old and the new one, one compare-and-set, refused while a
lease is held (used by APW-25). On a cluster (phase 5) the ledger is one config object in the App's namespace with the server's own version check.

## 4. Contracts and services

### 4.1 Plugin contract (additive), `packages/plugin/src/contracts/capabilities/app-target.interface.ts` **(new)**

```ts
export interface AppTargetDescriptor {
  readonly choice: string;                    // a value of APP_DEPLOY_TARGET_CHOICES
  readonly kind: 'kubernetes' | 'edge-cloud' | 'node' | 'local';
  readonly cloudId?: string;                  // matches the cloud of a connected account (APW-14)
  readonly operatedBy: 'customer' | 'platform';
  readonly access: 'cluster-credential' | 'cloud-account' | 'platform-tier'
    | 'fleet-node' | 'platform-token' | 'local-shell';     // the last three: APW-24, APW-25
  readonly takes: ReadonlyArray<'render-input' | 'package'>;
}
export interface IAppTargetDriver {
  readonly targets: readonly AppTargetDescriptor[];
  report(ctx: AppTargetContext): Promise<AppCapabilityReport>;               // S1 §6, shared type
  plan?(input: AppDeployInput, ctx: AppTargetContext): Promise<AppPlanPart>;      // reads only
  apply?(stage: AppReleaseStage, input: AppDeployInput, ctx: AppTargetContext): Promise<AppStageResult>;
  readBack?(env: AppEnvironmentRef, ctx: AppTargetContext): Promise<AppLiveState>;
  serve?(env: AppEnvironmentRef, action: AppServeAction, ctx: AppTargetContext): Promise<AppStageResult>; // live, share, pause, resume, hold, host, values
  remove?(record: AppLedgerRecord, ctx: AppTargetContext): Promise<'deleted' | 'gone' | 'changed'>;
  exportNeed?(…): Promise<AppExportResult>;  importNeed?(…): Promise<void>;    // one record, a stream, the context
}
```

`IDeploymentPlugin` gets one optional member, `appDriver?: IAppTargetDriver`. Plugins without it that pass `isAppDeploymentPlugin` are wrapped by `legacyClusterDriver`, whose `plan` lists today's render input. `hold` stops schedules and queues and keeps reading open (APW-23, APW-24); `values` replaces secret values without new code (APW-19).
`AppCapabilityReport` is the shared type of APW-18 in `packages/contracts/src/apps/app-capability-report.ts`; the comparison is `@ever-co/app-capability` (APW-18). Other epics add optional members to this interface in files of their own (APW-23: observe and data).

### 4.2 Deploy input

`app-deploy-input.types.ts` **(new)**: `AppDeployInput { core: AppDeployCore; target: KubernetesTargetPart | EdgeCloudTargetPart }`. `toAppRenderInput(input)` in
`packages/plugin/src/app-target/` **(new)** is pure, has no clock and no I/O, and is the only place that knows both shapes. The duplicate union is replaced by the type from
`@ever-works/contracts`.

### 4.3 Agent services (`packages/agent/src/app-targets/` **(new)**)

| File                               | Duty                                                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `app-target.registry.ts`           | drivers by capability on the materialised plugins; answers the four questions of §1.1; replaces the four places                       |
| `app-capability-report.service.ts` | fresh or stored report; joins cloud account facts, plugin limits and what was read                                                    |
| `app-plan.service.ts`              | plan, out-of-date check, "small change" rule, losses, approval; `draft(spec, digest, target)` without a Work, stores nothing (APW-22) |
| `app-release.orchestrator.ts`      | stages, repeat, undo, read back, public address test                                                                                  |
| `app-ledger.service.ts`            | ledger port, leases, copy, differences                                                                                                |
| `app-migration.service.ts`         | reads the list of the package, compares, restore point, runs, records hash                                                            |
| `app-environment.service.ts`       | environments, promote, protect, rename, pause, remove                                                                                 |

Ports to other epics: `AppPackageSource` (APW-16), `GatewayLinkPort { link, unlink, setHost, setReadOnly, close, reopen, testAs }` (type here, implemented by APW-17 T46 and T48), `CloudSession` (APW-14), `AppSpecCheck` (APW-18),
`AppTokenIssuer` (APW-19), `estimateAppCost` (APW-23 T18, a pure function that may be built first). Each has a fake, so phases 1 to 3 do not wait for them.

### 4.4 First edge driver: `packages/plugins/cloudflare-apps` **(new)**, category `deployment`

| Need or step          | Service of the cloud                                                          | Notes                                                                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Code and static files | Workers with static assets                                                    | upload session sends only unknown files; fixed compatibility date; the two public address switches are written off and read back                                   |
| `sql` SQLite          | D1                                                                            | one per need and environment; region at creation; text search works, but a database with it cannot be exported by the cloud: the export then copies table by table |
| `sql` by address      | Hyperdrive + placement hint                                                   | 10 pools on the small plan, 100 on the paid one                                                                                                                    |
| `files`               | R2                                                                            | region at creation; signed addresses made by us or the SDK with a key for this bucket only                                                                         |
| `keyValue`            | Workers KV                                                                    | `strong` is reported as not offered                                                                                                                                |
| `queue`               | Queues + dead letter queue                                                    | the App's `consumer.path` is called by a generated wrapper                                                                                                         |
| `state`, steps        | Durable Objects, Workflows                                                    | changes to classes cannot go back and cannot start gradually; the plan says so                                                                                     |
| `vectors`, `browser`  | Vectorize, Browser Rendering                                                  |                                                                                                                                                                    |
| Schedules             | one timer worker per installation, one cron trigger, list in its own KV store | calls `http` schedules through the gateway as the `service` person with a run id                                                                                   |
| `outbound`            | outbound worker, only with the dispatch form                                  | else `enforced: false` in the report's limits                                                                                                                      |
| Containers (phase 5)  | Containers + generated front worker                                           | amd64, image by digest in the account's registry, no lasting disk                                                                                                  |

Generated wrapper: a module around the App's entry that maps queue, schedule and steps to HTTP paths and gives the private link `EVER`. It is part of the **sent** bytes, not of
the package. **Going live**: a new version with 0 %, tested by a version override, then 100 %. If stateful classes change, or Spike 1 shows that an override does not pass a
private link, the version goes live first, is tested, and the old one returns by itself on failure; the plan says "tested after the switch". The cloud's documents say
(version overrides): an override is applied only to a version that is part of the current
deployment (0 % counts), and through a private link only for calls made with `fetch()`, never for calls by method name. So the gateway reaches an App only with `fetch()` over the
link, the test call sets the override header itself (the gateway removes it from every outside request, S2 §2 step 2), and one App has at most one release between `uploaded` and
`live` at a time, because a deployment holds two versions. **At `checked`** (S6 §3) start time and memory of the package's test start are compared with `startMs` and `memoryMb`
of the report (S1 §6): more memory than allowed stops with `limit_above_target`; a start time above the limit is a warning in the plan, because it was measured on a build
computer, and the cloud's answer at `uploaded` decides.

### 4.5 Runtime image (phase 5): `packages/app-runtime` **(new)**

An image with `workerd` (Apache-2.0, notice included) and a small `prepare` command: pulls the package by digest, checks signature and digest, fills marks, writes the
configuration, refuses unsupported settings, then starts the runtime. On a cluster it is one ordinary component in today's `AppRenderInput`, so the renderer does not
change. One JavaScript thread per process: more load means more copies, and one copy only if it has SQLite or `state`. On one computer the same image starts with a data folder and a settings file; `prepare` needs the registry only for a new digest.

## 5. API

| Route                                                                                                          | Right                                                                   |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `GET /api/works/:id/app-target`, `PUT …/app-target`                                                            | as today; `PUT` accepts `cloud-account` with `cloudAccountId`, `region` |
| `GET /api/works/:id/app-targets`                                                                               | member; all targets of the workspace with report and issues             |
| `GET, POST /api/works/:id/app-environments`, `PATCH …/:name`, `POST …/:name/{pause,resume,rename}`             | member reads; editor changes; protect: manager                          |
| `POST /api/works/:id/app-environments/:name/plans` `{ buildId }` or `{ packageDigest }`, `GET …/plans/:planId` | who may deploy and use the account                                      |
| `POST …/plans/:planId/approve` `{ losses? }`, `…/reject`                                                       | spec FR-55; `@HumanOnly()` for wide rights, loss, protected             |
| `GET …/:name/releases`, `POST …/releases/:rid/{continue,undo,go-back}`, `POST …/promote` `{ from }`            | member reads; deploy right                                              |
| `GET …/:name/resources`, `POST …/differences/:id` `{ answer }`                                                 | member reads; manager                                                   |
| `POST …/:name/removal`, `…/removal/confirm`, `DELETE …/removal`                                                | manager, `@HumanOnly()`                                                 |

New file `apps/api/src/works/work-app-environments.controller.ts` **(new)**. Writing routes answer `202`. `POST /api/deploy/works/:id` keeps working: for an App on a cloud account
it makes a plan and approves it only under the "small changes" rule. Refusal codes: `target_not_usable`, `plan_out_of_date`, `plan_needs_person`, `loss_not_confirmed`,
`need_not_offered`, `lease_held`, `difference_found`, `app_is_public`, `cannot_go_back`, `environment_limit`, `host_taken`, `host_conflict`.

## 6. Web

`apps/web/src/components/works/detail/deploy/app/`: `AppTargetCard.tsx` and `apps/web/src/components/works/app/AppDeployTargetPicker.tsx` take their rows from the registry. New: `AppPlanPage`,
`AppReleaseProgress`, `AppEnvironmentsBar`, `AppResourcesTable`, `AppDomainStep`, `AppRemovalDialog`. Strings below `dashboard.workDetail.deploy.app.*`, all locale files.

## 7. Background work, switches, caps

| Job                              | Start                                                            | Note                                                 |
| -------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------- |
| `app-deploy` (exists)            | as today                                                         | chooses the orchestrator by the descriptor's `takes` |
| `app-target-op` **(new)**        | report, read back, pause, resume, host, share, difference answer | like `app-cluster-op`, without cluster access        |
| `app-difference-check` **(new)** | daily, spread, 200 environments a run                            | reads only; includes the public address test         |
| `app-removal-due` **(new)**      | hourly                                                           | only when ledger, account and date agree             |

Switches: flag `works-app-cloud-target` and `EVER_WORKS_APP_CLOUD_TARGET_ENABLED` (`false`); `EVER_WORKS_APP_CLOUD_OPS_ENABLED` (`true`, background work);
`EVER_WORKS_APP_AUTO_DEPLOY_ENABLED` covers deploys on push as today; `EVER_WORKS_APP_NEUTRAL_INPUT` = `off`, `shadow`, `on` (default `false`). Caps: `EVER_WORKS_APP_ENVIRONMENTS_MAX` 5,
`EVER_WORKS_APP_NEEDS_MAX` 20. Signals: release in one stage over 15 minutes; lease older than 1 hour; removal over its date by 24 hours;
any `app_is_public`. CONTRACTS §4 to §7A, §11 and §12 get their rows in the pull request that adds them.

## 8. Rolling out phase 1

`shadow`: the old builder's result is used; the new path builds it too, and a difference is logged with the path of the field, never the value. After 14 days and 200 real deploys
without a difference the default becomes `on`. `off` stays for one release. Data: no rewrite; `deriveAppDeployTarget` gives the same answer from the registry, proved by a table test.

## 9. Failure modes

- Cloud says "already exists": claim rule of the ledger. Cloud time-out after a write: read by full name before any repeat.
- Ledger cannot be read: every change is refused; showing uses our copy with its age. Ledger deleted by hand: the App runs on; a repair plan rebuilds it from what carries our full
  names and an exact copy of ours, and a person approves it.
- Restore point missing: the migration does not start. Gateway not reachable for the test: `verified` fails with `gateway_unreachable`, old release serves.

## 10. Test plan

### 10.1 Golden files of today

Cases: one web component; web + worker + volume; two web components; jobs and schedules; dependencies; managed address with previous hosts; verification; preview × own cluster, own cluster with
allowed root and storage class, managed tier (22 useful pairs). Fixed ids and clock. Recorded: the builder's output and every object (namespace, policies, workload, jobs, schedules, hosts). They
extend `packages/plugins/k8s/src/app/__tests__/fixtures/` (today: 4 inputs, 8 expected files) and a new `packages/agent/src/app-runtime/__tests__/golden/`. A check refuses a pull request
that changes golden files and code together.

### 10.2 Levels

| Level                     | Where                                                                                        | Proves                                 |
| ------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------- |
| Golden, adapter, registry | the folders above; `packages/plugin/src/app-target/__tests__/` **(new)**                     | ACC-15-01 to -03                       |
| Driver contract suite     | run by the fake cloud of APW-14, the first driver on recorded answers, and the runtime image | ACC-15-04, -14 to -18, -29             |
| Services with the fake    | `packages/agent/src/app-targets/__tests__/` **(new)**                                        | ACC-15-05 to -13, -19 to -27, -30, -31 |
| Kill at every step        | `app-release.kill.spec.ts` **(new)**: one run per call to the fake                           | ACC-15-09                              |
| API                       | `apps/api/src/works/work-app-environments.controller.spec.ts` **(new)**                      | rights, ACC-15-24                      |
| Browser                   | `apps/web/e2e/flow-app-plan.spec.ts`, `flow-app-environments.spec.ts` **(new)**              | ACC-15-05, -10, -19, -24, -26          |
| Real account, nightly     | a test account with `first-app` from the samples repository of APW-16, removed at the end    | ACC-15-14 to -28; -33 weekly (T40)     |

## 11. Phases

1 neutral input and report (after Spike 4) · 2 sample App with a domain on the edge: ledger, lease, plan, release (after Spike 1) · 3 all needs, migrations, history, environments, names, removal ·
4 external databases, state, search, browser, outside hosts, gradual start, difference answers · 5 runtime image, edge containers.
