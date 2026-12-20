# Feature Specification: Target-neutral App runtime

> Behaviour-first spec per [Constitution Principle IX](https://github.com/ever-co/works/blob/develop/.specify/memory/constitution.md#ix-specs-are-behaviour-first). Implementation lives in [`plan.md`](./plan.md), the work in [`tasks.md`](./tasks.md).

**Feature ID**: `APW-15-target-neutral-runtime`
**Program**: [App Works](../README.md) — second programme
**Branch**: `feat/apw-15-target-neutral-runtime`
**Status**: `Draft`
**Owner**: Product
**Size**: XL · **Depends on**: APW-06 and APW-07 (what runs today), APW-18 (reader of version 2, compares document and report), APW-14 (cloud
account), APW-16 (package), APW-17 (gateway) · **Depended on by**: APW-19, APW-20, APW-21, APW-22, APW-23, APW-24, APW-25

> **Gates.** Recording today's output may start at once; the rest of phase 1 starts after Spike 4 (the rules give one result in both languages; one package has one digest). The edge target is accepted
> after Spike 1 (limits of the edge cloud: private links per gateway, changing links without a break, one route and one DNS record per App).
>
> **Shared contracts.** [`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) §3, §5, §6; [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §2, §3, §4; [`contracts/S2-gateway-protocol.md`](../contracts/S2-gateway-protocol.md) §8. Their rules
> are named here by section and not repeated.
>
> **Additive-only (program rule 1).** Apps on an own cluster and on the managed tier keep their objects, names, states, routes and screens. Phase 1
> changes how the code is cut, and nothing a person or a cluster can see.

## 1. Overview

Today an App can run only where a cluster runs. This epic makes "where an App runs" a choice with one shape:

1. **Phase 1** cuts the deploy input into a neutral part and a part for the kind of target, moves the names of targets out of the code into what each
   target says about itself, and adds the capability report. Existing Apps deploy to byte-equal objects.
2. **Phases 2 to 4** add the edge cloud in the customer's own account: plan, needs, release stages, ledger, switching back, environments, names, removal.
3. **Phase 5** (the "second phase" of the neighbouring epics) adds a runtime image, so that a worker package also runs on clusters and servers, and containers on the edge cloud.

## 2. Why now

> "Put this app into our own cloud account. Show me first what it creates, what it may cost and who can open it. Let me go back, and let me leave."

Four places decide by fixed names where an App may run, and about fifty files compare with those names. The deploy input itself names a namespace, an
ingress class and a kubeconfig context, so no other kind of target can receive it. Adding a target today means changing all of them.

## 3. User scenarios

### 3.1 Primary

- **S1 — Nothing changed.** _Given_ an App on an own cluster and one on the managed tier, _when_ phase 1 is installed and both are deployed again,
  _then_ the cluster receives the same objects, no pod restarts because of it, and both pages look the same.
- **S2 — Choose a target.** _Given_ a workspace with a cluster and a cloud account, _when_ a person opens "Where should it run?", _then_ each target
  shows what it can do, which of this App's needs it can give, and, where it does not fit, why and which other target does.
- **S3 — Read the plan.** _Given_ a worker App that needs a database and files, _when_ the person asks for a plan on the cloud account, _then_ they see
  everything that will be created, changed and kept, the cost at rest and what can grow, the region, the migrations, who can open the App and
  what is on the internet. Nothing exists yet.
- **S4 — Approve and follow.** _When_ they approve, _then_ each stage is shown as it happens, and at the end: the address, who can open it, and "Nothing
  else is public".
- **S5 — Own domain.** _Given_ a domain in the account, _when_ the person picks it, _then_ conflicts with existing records are shown before anything
  is uploaded, and the page waits for address and certificate with progress.
- **S6 — Go back.** _Given_ five releases, _when_ the latest is wrong, _then_ one press makes an earlier one live in under 30 seconds, without changing data; a
  release that cannot come back says why.
- **S7 — Try first, then promote.** _Given_ a staging and a protected production environment with own data, _when_ staging is good, _then_ the same
  package goes to production without a new build, after a named person approved.
- **S8 — Two people at once.** _Given_ a deploy started from CI, _when_ a colleague starts another, _then_ they see who holds the lock, from where, for
  what and since when, and their own waits or is dropped, as they choose.
- **S9 — Somebody changed it by hand.** _Given_ a worker that was changed in the cloud's console, _when_ the next plan is made, _then_ the difference is
  shown and is overwritten only after a yes.
- **S10 — Rename.** _When_ the App gets a new address, _then_ the old one leads to the new one; data, resources and id stay.
- **S11 — Pause, and remove.** _When_ the App is paused, _then_ it costs no computing and keeps its data; _when_ it is removed, _then_ it closes at once,
  an export was offered, and the data goes after the waiting time, or stays because the person said so.
- **S12 — The same App on our own cluster.** _Given_ a worker package, _when_ the person chooses a cluster, _then_ it runs there in the runtime image, marked
  "preview", with the needs the report lists.

### 3.2 Unhappy paths, two people at once, and rights

| Case                                                                   | What happens                                                                                                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A need is not offered by the target                                    | stops at the check, before anything exists; names another target of the workspace that fits                                                |
| The account lost a right or the plan changed between plan and approval | approval checks again; a changed answer makes a new plan and nothing is created                                                            |
| A resource cannot be created after two others were                     | release stops at `created`; page lists what exists; "Go on" continues, "Undo" removes only what this release created                       |
| Worker dies in the middle                                              | the next run reads the ledger and continues; nothing is created twice                                                                      |
| The lock's holder disappears                                           | the lease ends after 15 minutes without a sign of life; the next one sees that it took over                                                |
| Cloud answers an unclear result to "create"                            | the claim rule of [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §4 decides; otherwise the resource is reported, not used |
| Migration fails                                                        | old release keeps serving; the message shows file, statement number and what was applied; restore point named                              |
| Test after upload fails                                                | the new version is not made live; the old one serves; the failed version stays 24 hours for looking                                        |
| Going live worked, our own record was not saved                        | the next status read takes the live digest from the target and repairs the record                                                          |
| Certificate takes longer than 15 minutes                               | the App is "Live, waiting for the certificate"; the check goes on in the background for 24 hours                                           |
| Our service is away                                                    | Apps run on; nothing is deleted, also not on the date of a removal                                                                         |
| Account is disconnected                                                | deploy, pause and remove answer "Account not connected"; the App runs                                                                      |
| A commit asks for more rights, hosts or a wider door                   | deployed with the old ones; one request to a person (rule `rights_waiting`, APW-18)                                                        |
| A member without the right to the account                              | sees the App and its state; plan and approve are refused                                                                                   |
| A protected environment and a person who may deploy but not approve    | plan is made, "Approve" is shown only to approvers                                                                                         |
| An assistant                                                           | may read and make plans; approving wider rights, loss of data, removal and "Delete now" need a person                                      |

## 4. Functional requirements

Every number is a decision; the operator can change each cap.

### 4.1 Phase 1: neutral input, same behaviour

- **FR-1** The deploy input has a **neutral part** (App, environment, release, form, components or worker or static files, jobs, schedules, tests, values,
  addresses) and exactly one **target part** whose content belongs to the kind of target: `kubernetes`, `edge-cloud`, later `node`, `local`.
- **FR-2** No neutral field names an object of one kind of target. A field that only one kind understands lives in that target part.
- **FR-3** Names of target choices stand in one list. Everything else about a target is answered by the target itself: kind, label, what it needs to
  be usable, whether it is ours or the customer's, its report. No other place compares with a name or a plugin id.
- **FR-4** The three stored values of today (`none`, `your-cluster`, `ever-works-apps`) keep their meaning. One is added: `cloud-account`.
- **FR-5** Proof: before the change, today's input and all objects are recorded for every case of the matrix in plan §10.1. After it, the same cases give
  byte-equal files. The recorded files may not change in the same pull request as the code.
- **FR-6** An older plugin that knows only today's input keeps working through an adapter. Nothing is removed.

### 4.2 Choosing a target and the capability report

- **FR-7** Every target gives the report of [`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) §6: cluster, managed tier, cloud account. It is made from what was really read, with the
  time; what could not be read is left out and counts as "not offered".
- **FR-8** This epic owns the age rule: a report is used up to 24 hours for looking, "Check again" makes a new one at any time, and it is always made again before
  approval. Limits that we know only from documentation carry a date and are checked by a test every week.
- **FR-9** The target page compares the App's document with all targets of the workspace; issues come from APW-18 with their rule codes and the target
  that fits instead. The first target that fits is proposed, none is chosen silently.
- **FR-10** Changing the target of an App that is live does not move data. It is offered as a new environment; moving is APW-24. Each need can be
  exported and imported in the formats APW-24 uses. (CAP-112)
- **FR-11** An App whose form a target cannot run is never run there in another way, and never in the worker runtime because a container engine is missing.

### 4.3 Plan and approval (CAP-076, CAP-085)

- **FR-12** Every change to a target starts from a plan. A plan only reads. It lists: created, changed, kept, removed; each need with engine, region
  and limits used; migrations with their mark; rights, outside hosts and public addresses, new ones first; cost at rest and what can grow, with the
  sentence that a limit at the cloud is not a promise; licence duties; cleared false alarms of the secret check; differences found in the target.
- **FR-13** A plan is bound to package digest, document, report and version of the ledger. If one of them changes, it is out of date and cannot be approved.
  It also ends after 24 hours. The cost comes from the price list of APW-23; a part without a price says "No price known".
- **FR-14** Approval is by a person, or by the rule "small changes" of the environment: no new need, no wider right, host or address, no `contract`
  migration, no difference found, no higher cost at rest. The rule is on by default for unprotected environments and off for protected ones.
- **FR-15** A plan that would lose data or waiting jobs (removing a need, changing an engine, removing a stateful class, shrinking a queue) stops. Approving
  it needs the name of each loss, typed or given as a flag, and an export is offered first.
- **FR-16** The same plan can be asked for and approved by page, API, command line and chat; the rights are the same.
- **FR-17** A setting changed on a page that belongs in the document is offered back as a pull request (editor: APW-18).

### 4.4 Ledger and lock in the customer's account (CAP-005, CAP-006, CAP-007, CAP-077)

- **FR-18** The first thing we create in an account is the ledger of [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §4, with the installation, its version, its owner, all
  resources, releases and leases. A failed first step leaves at most this one resource, and the page says so.
- **FR-19** Nothing is created, changed or deleted without a record in it. Our copy is for showing; when they differ, the account wins.
- **FR-20** A server that is not the owner may read and must refuse every change with `installation_owned_elsewhere`.
- **FR-21** Two kinds of lease: one for the account (gateway, shared parts) and one per App and environment. A lease names person, place (page, command line, CI, job),
  purpose and start, is renewed every minute and ends 15 minutes after the last renewal. A second request waits up to 30 minutes or is dropped.
- **FR-22** Before each change the resource is read and compared with the hash of the last settings we wrote. A difference stops the release at
  `planned` and is shown with both values. "Take over", "overwrite" and "stop" are the answers.
- **FR-23** Names are given once from permanent ids, recorded, and never used again for something else.
- **FR-24** A difference check runs daily for each live environment, reads only, and reports; it repairs nothing.

### 4.5 Needs on each target (CAP-103, CAP-104, CAP-105, CAP-106, CAP-107, CAP-108, CAP-109, CAP-250)

- **FR-25** What each target gives:

| Need                               | Own cluster, managed tier (container) | Edge cloud                                                                                                      | Runtime image on a cluster or server (preview)                   |
| ---------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `sql`                              | PostgreSQL as today (APW-07, APW-10)  | SQLite service with text search; PostgreSQL or MySQL by address through the cloud's pool                        | SQLite on one volume, one copy of the App; PostgreSQL by address |
| `files`                            | S3 as today                           | buckets; direct up- and download with short-lived addresses                                                     | any S3 store                                                     |
| `keyValue`                         | Redis where offered                   | yes, `eventual` only                                                                                            | yes, on the same volume                                          |
| `cache`                            | Redis as today                        | by address only                                                                                                 | by address only                                                  |
| `queue`                            | not offered                           | yes: batches, retries, queue for failed messages                                                                | not offered                                                      |
| `state`                            | not offered                           | yes                                                                                                             | yes, one copy of the App                                         |
| `steps` (second phase)             | not offered                           | yes, they survive a restart                                                                                     | not offered                                                      |
| `vectors`, `browser`               | not offered                           | yes                                                                                                             | not offered                                                      |
| `images`, `metrics` (second phase) | not offered                           | yes, where the cloud has them                                                                                   | not offered                                                      |
| `outbound` list                    | shown, not enforced                   | enforced only in the form with a dispatcher; otherwise shown as "not enforced"                                  | enforced                                                         |
| schedules                          | as today                              | by one shared timer of the installation that calls through the gateway, so a small plan's limit does not matter | by the supervisor of the image                                   |

- **FR-26** Every resource belongs to one App and one environment. Two Apps never share a database, bucket, store or queue.
- **FR-27** `external: allowed` takes an address from the person, or a database on another target of the same workspace that has a public address. It is tested
  before approval (from our side only to public addresses; a private one is tested by the target itself), kept as a secret, never in the ledger. With a database
  far away the App is started near it, and the plan says so. (CAP-104)
- **FR-28** Values used by several Apps (a shared mail password) come from the workspace's shared values by name; each App sees only those it names. (CAP-108)
- **FR-29** Use of each need is counted per App where the cloud tells it; showing it is APW-23.
- **FR-30** Until a need of the second phase is built, and for a need that no contract names, the report leaves it out and the check says so instead of guessing. (CAP-108)

### 4.6 Release on the edge cloud (CAP-078, CAP-086, CAP-087, CAP-025)

- **FR-31** The stages and rules of [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §3 are followed on every target that takes packages. Each is shown with start, end and result.
- **FR-32** Migrations run from our side through the cloud's API under the App's lease. Before the first one a restore point is kept; a `contract` migration
  follows the export rule. The mark comes from the package, which took it from the file, from `needs[].migrations.contract` or, for a command on a cluster or
  server, from `commandPhase`. Order and content of applied migrations must equal the beginning of the package's list, or the release stops.
- **FR-33** Marks ([`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §2) are filled in right before upload; the hash of what was sent goes to the ledger.
- **FR-34** The new version is uploaded without serving anybody, tested through the gateway as the test person, and then made live in one step.
  Exception (plan §4.4): if stateful classes change, or Spike 1 shows that an override does not pass a private link, the version goes live
  first, is tested, and the old one returns by itself on failure; the plan says "tested after the switch".
- **FR-35** After that we read back from the cloud which version serves, which links, values' names and schedules it has, and compare. A name that was kept by reference and does not exist is not refused by the cloud, so the names are compared before and after. A difference is a failed
  release. Going back is always a new version made from the kept package with its links written out, never a switch of traffic to an old version that stays: the cloud refuses a change of links or settings while the newest version is not fully live. For
  the same reason a test version of the gateway is uploaded, tested and released under the account's lock, and a change of an App's settings waits while a tested version of it is not yet released.
- **FR-36** Then we ask from outside, without signing in, for every address the cloud could have given the App. An answer other than a refusal ends the
  release with `app_is_public` and switches that address off. This is also part of the daily check.
- **FR-37** The order when the App's links change: the App's parts first, then the gateway's link, then the address. When removing: address, link, parts.
- **FR-38** An App gets only its own links. No key of the account, of another App or of our service is ever given to it. (CAP-246) Its own token for services
  (`EVER_APP_TOKEN`) is made by APW-19 for this one Deployment and handed over as a secret value; it is in no plan, ledger, history or log.
- **FR-58** A release starts from a Build, or from an accepted package digest alone: a folder upload (APW-21) or a catalogue entry (APW-22). On a cluster a package
  of form `container` uses its image by digest on today's path, with a plan made from what would be applied. The same plan can be asked for before an App Work exists;
  then nothing is stored.
- **FR-59** A target reports for billing only: size, running since, stopped at, disk. Only Ever Works Apps is priced; every other target reports
  zero.

### 4.7 Address (CAP-019, CAP-096)

- **FR-39** Without a domain an App gets a free address through its own front (APW-17). Limits are shown: fewer Apps, no previews by default.
- **FR-40** With a domain: the person picks one of the active domains of the account and a name. Reserved names and existing records are checked before the upload. A
  record that is not ours is never changed; the person picks another name or removes it.
- **FR-41** One route and one DNS record per App, both in the ledger. One record for all Apps only on a domain or part of it that is given to Apps alone.
- **FR-42** Renaming: the new address works before the old one is turned into a redirect; the old name is kept for 30 days and not given to another App. Id, data,
  resources, rights and usage records stay; nothing is created again. (CAP-096)

### 4.8 History, going back, gradual start (CAP-088, CAP-091)

- **FR-43** History shows for each release: digest, commit, who, from where, when, stages, plan, and why it ended.
- **FR-44** Going back is a release with an earlier digest and no new upload where the cloud still has it. It follows the migration rule of
  [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §3 and is refused with the reason otherwise. Restoring data is a different action with its own confirmation (APW-23).
- **FR-45** Gradual start is off by default: 10 %, then 50 %, then all, 10 minutes each, stopping by itself when errors double. Only with `expand` migrations, no change of
  stateful classes, and a target whose report allows it.

### 4.9 App environments (CAP-090)

- **FR-46** An App has `production` and up to four more named environments, each with its own target, data, values, address and history. A preview (`preview:<name>`) is
  an environment that ends; who may open it and when it starts is APW-21. Untrusted branches follow `preview_rights_withheld`. A move (APW-24) uses a hidden
  environment that does not count and cannot be deployed to by anybody else.
- **FR-47** Promoting takes the package by digest. Nothing is built again; values of the other environment apply.
- **FR-48** An environment can be protected: up to 10 approvers; the starter of the release may not approve alone when "two people" is on (default off).

### 4.10 Pause, remove (CAP-099)

- **FR-49** Pause: no traffic, no schedules, queues stop delivering, data stays. The address answers `app_closed`. Resume does not build. On Ever Works Apps a paused App
  costs only its disk.
- **FR-50** Remove follows [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §3 and §4. Choices: delete data after the waiting time (default), keep data, delete now. The second and third
  are typed. Kept data stays in the ledger as "kept" with its cost, and can be given to a new App of the same id only.
- **FR-51** Removing an App from Ever Works, or a workspace, never deletes anything in a customer's account without this confirmation.

### 4.11 Containers and the runtime image (CAP-012, CAP-014)

- **FR-52** Edge containers: an image by digest, copied into the account's own registry, behind a generated front; one part may be reached; no lasting disk;
  asleep after 10 minutes without use. Offered only when the report says so; the plan states the paid plan and the price of being awake.
- **FR-53** Runtime image: one App per process, started from a package by digest, with settings generated and checked **before** start. An unsupported
  setting stops the check. It passes the same tests as the edge target for each need it offers. It is marked "preview" until all its storage parts are stable.
  It also starts on one computer of the customer with a container engine and a data folder, without a cluster and without our service being reachable.
  Connecting such a computer as a target is APW-24. (CAP-014)
- **FR-54** The runtime image is not a wall against hostile code. On the managed tier it runs only with that tier's isolation; untrusted code is refused there.

### 4.12 Rights, switches, caps

- **FR-55** Read plan and history: members who see the Work. Make a plan, approve small changes: who may deploy it **and** may use the account. Approve loss,
  protected environments, removal: managers and named approvers, a person only. Wider rights are answered as in APW-18.
- **FR-56** The edge target has one switch for the server (off until accepted) and one for background work; switched off, nothing new starts, Apps run on, pausing works.
- **FR-57** Caps: 5 environments and 20 needs per App, 1 deploy at a time per environment, deploys a day as in the program's cap. Number and end of previews: APW-21.

## 5. Non-functional requirements

- **NFR-1** A plan for an App with 5 needs is ready in 20 seconds; a deploy of a small worker App without migrations is live 60 seconds after approval.
- **NFR-2** A stage can run twice with the same result. Killing the worker at any point never leaves a resource without a record.
- **NFR-3** Keys and values never appear in plans, ledger, history, logs or job arguments; names do.
- **NFR-4** Pages work with the keyboard, from right to left, pass the accessibility check, and all texts are in all locale files.
- **NFR-5** Measured: plans made and approved, stage times and failures by target, lock waits, differences found, going back, resources per App. Ids and counts only.

## 6. Key entities

| Entity                   | Meaning                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Target kind / choice** | where an App can run (`kubernetes`, `edge-cloud`, …) / the stored answer of a person. "Deploy target" of the vocabulary stays                                |
| **App environment**      | an App's named place, for example production or preview, with own target, data, values and address; not an agent sandbox                                     |
| **Plan**                 | what a change would do, for a person to read; ends by itself                                                                                                 |
| **Release**              | a published version of an App's Deployments for one App environment, from one package by digest with its stages; a Deployment is one attempt to make it live |
| **Ledger, lease**        | [`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §4; our copy is called the resource list                                                     |

## 7. Activity, notices

Activity kind `app_deploy`, never published; existing events stay. New: `app.plan.created`, `.approved`, `.rejected`, `.expired`; `app.release.stage_failed`, `.live`,
`.went_back`; `app.resource.created`, `.taken_over`, `.reported`, `.deleted`; `app.difference.found`, `.overwritten`; `app.environment.created`, `.protected`,
`.removed`; `app.host.changed`; `app.lease.taken_over`; `app.public_address.closed`. Each names person, place, App, environment; values by name.
Notices: plan waits for approval; difference found; App was public; removal incomplete; certificate missing after 24 hours.

## 8. Screens

```
Deploy › Plan for production                        valid until tomorrow 14:00
  Creates   database "db" (SQLite, EU) · file store "uploads" (EU) · address notes.acme.com
  Changes   nothing          Keeps   –          Differences found   none
  Data      2 migrations, both safe while the old version runs
  Who       Members of Acme.   On the internet: /share/*
  Cost      Your cloud: 0 at rest, grows with visits, files and database reads. Ever Works: 0. A limit at the cloud is not a promise.
  [ Approve and deploy ]   [ Show everything ]
```

| Where                | Text                                                                              |
| -------------------- | --------------------------------------------------------------------------------- |
| End of a deploy      | "Live at {address}. {who} can open it. {public, or "Nothing is public."}"         |
| Lock                 | "{name} is deploying {app} from {place} since {time}. Wait, or leave it?"         |
| Not enforced         | "This target shows the list of outside hosts but cannot hold the App to it."      |
| Public address found | "The App answered without signing in at {address}. We switched that address off." |

## 9. Out of scope

Gateway, its links, read-only mode and policy (APW-17). Builds and packages (APW-16). The comparison and the editor of the document (APW-18). Services, tools and app-to-app events
(APW-19). Command line, preview rules (APW-21). Logs, cost, backups (APW-23). A second real cloud, servers without a cluster and moving an App (APW-24).

## 10. Acceptance criteria

- [ ] **ACC-15-01** — S1: all cases of plan §10.1 give byte-equal input and objects before and after phase 1; a real deploy of an unchanged App on a test cluster
      changes no object and restarts no pod. (FR-5, FR-6)
- [ ] **ACC-15-02** — A source check finds no target name or plugin id outside the one list, the plugins and a list of allowed files that only shrinks. (FR-3)
- [ ] **ACC-15-03** — Every row with the three stored values reads, deploys and shows as before; a made-up fourth target from a test plugin works without a change
      outside that plugin. (FR-3, FR-4)
- [ ] **ACC-15-04** — S2: reports of the cluster, the tier and the fake cloud match the shared shape; a document that does not fit gets its codes and the fitting target.
      (FR-7–FR-11)
- [ ] **ACC-15-05** — S3: making a plan causes zero writing calls; the plan lists each item of FR-12 for the sample App. (CAP-076)
- [ ] **ACC-15-06** — A changed package, document, report or ledger makes the plan unapprovable; so does hour 25. (FR-13)
- [ ] **ACC-15-07** — The rule "small changes" approves a text change and stops each of its six exceptions. (FR-14)
- [ ] **ACC-15-08** — Removing a need from the document stops the release; it goes on only with the named loss. (CAP-085; FR-15)
- [ ] **ACC-15-09** — The worker is killed after each stage, and after each single create call: the second run ends live, and the fake holds exactly the planned
      resources. (CAP-005, CAP-078; NFR-2)
- [ ] **ACC-15-10** — S8: two starts, one deploy; the second sees person, place, purpose and time; a dead holder is replaced after 15 minutes. (CAP-006)
- [ ] **ACC-15-11** — A second server with the same account reads and is refused on every change. (CAP-005; FR-20)
- [ ] **ACC-15-12** — S9: a change by hand is shown before it is overwritten; a resource with our name but no record is reported and untouched; a
      setting changed on a page is offered as a pull request. (CAP-007, CAP-076; FR-17, FR-22, FR-24)
- [ ] **ACC-15-13** — Deleted and recreated Apps get new names; a name in the ledger is never used twice. (CAP-077)
- [ ] **ACC-15-14** — The sample App uses SQL with text search, files with a direct upload, key-value and a queue with a failing message; each works on the edge target and
      its data is not visible to a second App. (CAP-103, CAP-105, CAP-106; FR-26)
- [ ] **ACC-15-15** — The sample App with PostgreSQL by address works on the edge target; a wrong address is refused before approval. (CAP-104)
- [ ] **ACC-15-16** — Stateful class and a job of three steps that goes on after a restart; search by vectors; a page opened in the browser need; a shared value seen by name
      only by the App that names it. (CAP-107, CAP-108)
- [ ] **ACC-15-17** — 12 schedules in one account on the smallest plan run at their minute, once each. (CAP-109)
- [ ] **ACC-15-18** — A listed host answers and an unlisted one is refused where the report says enforced; elsewhere the plan says "not enforced". (CAP-250)
- [ ] **ACC-15-19** — S5: a conflicting record stops before the upload; progress of address and certificate is shown; nothing not ours was changed. (CAP-019)
- [ ] **ACC-15-20** — After each deploy the App answers nothing outside the gateway; the test switches the free address on by hand and the daily check closes and reports it.
      (CAP-025; FR-36)
- [ ] **ACC-15-21** — The version that serves is read back and equals the planned digest; a wrong one ends in the old version. (CAP-086)
- [ ] **ACC-15-22** — A failing second migration leaves the old release serving; an applied migration with another content stops the release; `contract` exports, restores into a
      scratch database and compares first. (CAP-087)
- [ ] **ACC-15-23** — S6: back in under 30 seconds with history of who and when; a release behind a `contract` migration is refused with the reason. (CAP-088)
- [ ] **ACC-15-24** — S7: staging and production hold different data; promoting builds nothing; only an approver can approve. (CAP-090)
- [ ] **ACC-15-25** — Gradual start sends 10 % ± 3 of 2,000 visits to the new version and stops when errors double. (CAP-091)
- [ ] **ACC-15-26** — S10 and S11: old address leads to the new one, and data, rights and usage records are the same as before (CAP-096); pause stops schedules and keeps data; removal closes at once, day 13 can be cancelled, day 14 leaves nothing
      of ours; with "keep data" the data stays and is listed. (CAP-099)
- [ ] **ACC-15-27** — A test App tries to list, read and write everything it can reach: only its own links answer; no key is in its values. (CAP-246)
- [ ] **ACC-15-28** — A container App on the edge answers, sleeps after 10 minutes, wakes, and is refused on an account without the paid plan. (CAP-012)
- [ ] **ACC-15-29** — The sample worker package runs in the runtime image on a test cluster and passes the same tests for each need its report offers; an unsupported setting
      stops at the check. The same digest then runs on one machine without a cluster, keeps its data over a restart, and answers while our service is off. (CAP-014; FR-53)
- [ ] **ACC-15-30** — Export of each need from the edge target is read by a second environment on another target, row for row and file for file. (CAP-112; FR-10)
- [ ] **ACC-15-31** — Both switches: nothing starts, running Apps answer, pause works. (FR-56)
- [ ] **ACC-15-32** — One person reads the plan of the sample App and says, without help, what is created, who can open it and what costs money. (FR-12)
- [ ] **ACC-15-33** — The web interface of `ever-co/teams`, front end only, runs on the edge target, its API
      in a container elsewhere, against a test installation only: the package carries no settings of the repository, and with no API address set the app answers that the address is missing and opens no
      connection to any host; the ready route answers 200 with a running API and 503
      within 4 seconds after it was stopped; the API's public routes answer through its gateway and nothing else does; a test person signs in, creates a team and a task,
      runs the timer and finds both after a reload; a renewed access token needs no new sign-in; a person without access gets no byte of the app; a second release goes live
      and back under load without a failed request; removal deletes exactly the resources of the ledger and leaves the API as it was. The script refuses a hosted product
      address. (FR-12, FR-31)
- [ ] **ACC-15-34** — A package digest without a Build goes live on the edge target and, as `container`, on a cluster; its plan asked for before the App Work exists stores nothing
      and equals the later one. (FR-58)
- [ ] **ACC-15-35** — For the same App on the edge target, a cluster, a server and Ever Works Apps the billing report is zero, zero, zero and the
      exact running time of the reserved size; after a pause only the disk counts. (FR-49, FR-59)

## 11. Open questions

- **Can one environment use needs from two targets?** _Default: only through an address (FR-27)._
- **Does a cluster App get a ledger too?** _Default: only Apps that run a package there (phase 5). Container Apps of today keep their records._
- **How are limits of a cloud known that its API does not tell?** _Default: a dated table in the plugin, checked weekly against the public description._
- **Who pays for what is created while testing a plan?** _Default: nothing is created by a plan; previews use the person's account and end by themselves._

## 12. Constitution gates and references

- **I, II** targets describe themselves; no plugin id outside plugins. **III** the document stays in the repository (FR-17). **IV** every change is a job. **V** one
  migration block, additive. **VII** NFR-3. **X** FR-5, FR-6. **VI** golden files come first; **Constitutional gap flagged (R-22)**: API tests live under `apps/api/src/**`.
- [`plan.md`](./plan.md) · [`tasks.md`](./tasks.md) · [CONTRACTS](../CONTRACTS.md) · [APW-06](../APW-06-app-runtime/spec.md) ·
  [APW-07](../APW-07-app-env-and-dependencies/spec.md) · APW-14 · APW-16
