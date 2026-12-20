# Feature Specification: App spec version 2

> Behaviour-first spec per [Constitution Principle IX](https://github.com/ever-co/works/blob/develop/.specify/memory/constitution.md#ix-specs-are-behaviour-first).
> Describes **what** the system does for the user. Implementation lives in [`plan.md`](./plan.md). Shared shapes are in
> [`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) and are never repeated here.

**Feature ID**: `APW-18-app-spec-v2`
**Program**: [App Works](../README.md) — second programme
**Branch**: `feat/apw-18-app-spec-v2`
**Status**: `Draft`
**Owner**: Product
**Size**: L · **Depends on**: APW-03 (version 1: schema, rules, evaluation, App spec tab), APW-04 (App Provisioner) ·
**Depended on by**: APW-15 (deploy input, capability report, plan), APW-16 (build form), APW-17 (access proposal), APW-19 (model classes, connections, tools),
APW-20 (desktop block), APW-21 (starters, command line), APW-22 (entry data)

> **Gate.** Spike 4 must pass before any task after T4 starts: one document gives one result in the TypeScript and the Rust form of the
> rules ([`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) §8). Its other half, one package with one digest, is APW-16 T3. It freezes both contracts.
>
> **Additive-only (program rule #1, R-26).** Version 1 stays supported without an end date. Every App Work that has a
> version 1 App spec today keeps the same result, the same problems, the same hash and the same Deployment. No file in a
> user's repository is changed unless a person asks.

---

## 1. Overview

The App spec is the one YAML file that says how an App Work is built and run. Version 1 describes containers on a cluster. Version 2 adds what an app needs to
run in a cloud account, on a server, on a cluster and on a computer: the **runtime form** (container, worker, static files), the **needs** (database, files,
queue and more, named by the app and mapped by the target), the **access** proposal, the **model classes, connections, tools, events and mail** it asks for, the
**desktop** block, the **catalog** texts, and overrides per target and per environment.

Version 2 also changes what the platform does with the file. It compares the file with what the chosen target can do and says what does not fit **before anything
is created**. It keeps apart what the file asks for and what a person has granted: a commit that asks for more is deployed with the old rights, and one request
goes to a person. It helps write the file: forms in the App spec tab, help while typing, an upgrade from version 1, and a first draft for a repository that has
none.

The format is open. JSON Schema, rule list, test documents and the pure rules are public packages of their own; this product uses them in a version pinned by
hash and must pass every test document.

## 2. Why now

The user asks: _"My app is a small worker with a database. Where does it fit, what will it ask for, and do I have to rewrite the file when I move it?"_ The gaps,
all of them ours:

1. The file can describe only containers. A worker or a folder of static files has no place in it.
2. A database is a Postgres or nothing. An app that also runs on another engine cannot say so.
3. The file cannot say who may open the app, which models or accounts it wants, or why. A person sees no list to agree to.
4. A problem with the target is found during the Deployment, not before it.
5. A repository can hold one App only, and the App spec tab shows the file but does not help to change it.

## 3. User scenarios

### 3.1 Primary

- **S1 — Nothing changes.** Given an App Work with a version 1 file, when this epic is switched on, then the problems list, the effective version, its hash and the next Deployment are the same as before. (ACC-18-01)
- **S2 — A worker with a database.** Given the example of [`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) §2 in a repository, when a person opens **Settings ▸ App spec**, then the tab shows the form _Worker_, the needs _db_ and _uploads_, the access proposal, the one public route, and for each target of the workspace whether the app
  fits. (ACC-18-02, ACC-18-10)
- **S3 — It does not fit here.** Given an app that needs Postgres and a target that offers only SQLite, when the person chooses that target, then the check says
  which need does not fit and names a target of the workspace that does. Nothing has been created. (ACC-18-11)
- **S4 — Asks for more.** Given a running App, when a commit adds the model class _reasoning_ and a public route, then the new version goes live with the old
  rights, the new route answers as if it were not there, and the owner sees one request that lists both additions with their reasons. After **Allow** they work
  without another commit. (ACC-18-14, ACC-18-15)
- **S5 — Change a value in a form.** Given a file with comments, when a person changes the memory limit in the form, then the pull request changes one line and
  every comment and `x-` key is still there. (ACC-18-06)
- **S6 — Help while writing.** Given an editor that understands JSON Schema, when a person types under `runtime:`, then the editor offers `form`, its three
  values and their description. (ACC-18-05)
- **S7 — Upgrade.** Given a valid version 1 file, when a person chooses **Upgrade to version 2**, then a pull request with the smallest possible change opens and
  states that the result is the same; after merging, the next Deployment is the same. (ACC-18-08)
- **S8 — Two Apps, one repository.** Given `.works/works.yml` and `.works/apps/admin.yml`, when the second file appears, then the App Work offers **Add _admin_
  as an App**; each App then has its own problems, env, target and Deployments. (ACC-18-12)
- **S9 — A repository without a file.** Given a repository of a known framework, when a person creates an App Work from it, then within a minute a draft is shown
  in which every line is marked _Found_ or _Guessed_ with its source, and the targets that fit are listed. (ACC-18-17)
- **S10 — A repository nobody understands.** Given a repository that detection cannot place, when a person chooses **Let the App Provisioner try**, then an agent
  proposes a file in a pull request, the proposal is built and tested, and a failed build gives the agent the failing step for at most two more attempts.
  (ACC-18-19)
- **S11 — A required value is missing.** Given an app whose live version lacks a value it declares as required, when somebody opens it, then people who may set
  it see the setup page, other people see that the app is not ready and whom to ask, a program gets a stable code, and agents do not see the app's tools.
  (ACC-18-21)
- **S12 — Different in a preview.** Given `environments.preview` with smaller resources and `targets.edge-cloud` with another engine, when a person selects a
  target and an environment in the tab, then the tab shows the resulting values and where each one comes from. (ACC-18-09)

### 3.2 Unhappy paths

- **S13 — The last good version stays.** A commit breaks the file. The old version keeps running and stays the effective one; the tab shows code, line and fix.
  (ACC-18-03)
- **S14 — A version 2 block in a version 1 file.** The problem names the one line to change. (ACC-18-04)
- **S15 — A newer file than this installation knows.** The file says version 3. The App keeps its last effective version. The tab says what is not understood.
  Nothing is ignored silently. (ACC-18-07)
- **S16 — The target changed after the check.** The account lost its paid plan between the check and the approval. The check runs again at approval and the
  approval is refused with the new problem. (ACC-18-11)
- **S17 — The cloud's own configuration file holds an account number.** The draft uses the facts of the file, never the account number, and says so. (ACC-18-18)
- **S18 — The agent cannot do it.** After the last attempt the App Work says what was tried, at which step it stopped, and what a person can enter by hand. The
  App stays without a Deployment. (ACC-18-19)

### 3.3 Race and permission edges

- **S19 — Two people edit.** Both saved forms are based on the same commit. The second is applied if it touches another value; if it touches the same value, the
  person sees both values and chooses. (ACC-18-06)
- **S20 — The request changed while it was read.** A new commit changes what the app asks for while a manager reads the request. **Allow** answers only for the
  list the manager saw; the platform refuses and shows the new list. (ACC-18-16)
- **S21 — An editor is not a manager.** An editor sees the request and cannot answer it. An agent or an API key can never answer it. (ACC-18-16)
- **S22 — The file was renamed.** `.works/apps/admin.yml` becomes `back-office.yml`. The App keeps running. The platform asks whether it is the same App; it
  never guesses. (ACC-18-13)
- **S23 — A branch nobody trusts.** A preview from such a branch gets no production needs, no connections and nothing that acts as the app. (ACC-18-20)

## 4. Functional requirements

### 4.1 Reading version 2 and keeping version 1

- **FR-1.** The platform reads App spec version 1 and version 2. The version in the file decides which set of fields and rules applies. Both versions share one
  limit set and one problem shape.
- **FR-2.** A version 1 file gives exactly the result it gives today: same problems in the same order, same effective version, same hash, same build and deploy
  input. A recorded result for every existing test document proves it.
- **FR-3.** A version 2 block in a version 1 file is one problem (`needs_spec_version_2`) whose fix is the one line to change.
- **FR-4.** Version 2 keeps every version 1 block with the same meaning. `dependencies` stays allowed as the short form that S1 §3.2 describes.
- **FR-5.** In version 2, `runtime.form` may be left out only when the build strategy already implies a container. With automatic build the form must be written,
  so the same file never means two things.
- **FR-6.** A file that names a version newer than this installation supports never becomes the effective version by itself. The known part is checked, every
  unknown block is listed as a warning, the last effective version keeps running, and a manager may accept the new file as it is read, after seeing what is
  ignored.
- **FR-7.** The platform never runs code from a repository to learn the configuration.
- **FR-8.** The file is read on each push to the tracked branch, after a merged pull request, on request, and when the platform notices that its state is old.
  The last version without errors is the effective one. Reading starts within 10 seconds of the push and one slow reading never hides a newer one.

### 4.2 Problems

- **FR-9.** A problem has a stable code, a severity, the place (line, column and path), a sentence in plain words and a fix. Codes are never reused or removed.
  For a rule of S1 §4 the problem also carries the rule number.
- **FR-10.** The problem list of one file and one target is the same data in every program that uses the rule packages.
- **FR-11.** An unknown field is an error with the closest known name. Fields that start with `x-` are kept and have no effect.
- **FR-12.** A value that looks like a secret is an error; the value itself is never repeated in the problem, in Activity or in a log. A false alarm is cleared
  by moving the value to a prompted setting.
- **FR-13.** At most 200 problems are listed, errors first; the number of all problems is always shown.

### 4.3 What version 2 can say

- **FR-14. Identity.** An App has a permanent id given by the platform, a name (the file name for further Apps), a title, a short description, an icon and
  categories. Changing name, title or host never changes the id. The categories are those of the shared list (S1 §3.6), which the Apps catalog uses too; an
  unknown one is a warning and is shown as _Other_.
- **FR-15. Runtime.** The file states container, worker or static, the entry, the fixed compatibility date, the limits and optional alternatives (S1 §3.1). The
  first form a target supports is used, and the Deployment records which one.
- **FR-16. Needs.** The file names its needs by type (S1 §3.2). It never names a product or a cloud service. Each target maps a need to what it has. The types of
  the second phase are read from the start; the comparison says _not available_ until a target reports them.
- **FR-17. Helpers.** Further components of an app are private: they get no address of their own and are reached only by the other components. Only the primary
  web component is published. A worker form with helper components fits only a target whose report names `worker` under `helpers` (S1 §6); elsewhere the check names the helper.
- **FR-18. Build.** The file may state the build strategy and the build command. The install command and the development command are found by detection and shown
  with their source; a person can replace them for one run.
- **FR-19. Settings.** Each setting has a name, whether it is secret, a reason, a default or a generator, and rules for its value. An `https` address inside the
  reason is shown as a link. A setting whose rule allows only fixed words is shown as a choice, and one that allows only yes or no as a switch. On the setup page
  a value can also be read from a file the person picks.
- **FR-20. Setup groups.** Needs, connections and model classes with the same `group`, and the settings that refer to them, are shown as one feature with numbered
  steps in the order of the file. A feature is optional when everything in it is optional; it is asked for and switched off as a whole, and the app stays usable.
- **FR-21. Access.** The file proposes who may open the app, public and token-only routes, other sites that may call or frame it, roles, the way of sign-in and
  whether admins may open it (S1 §3.3). The person decides at the first install. From then on it belongs to the admins and no commit can change it.
- **FR-22. References.** Values the platform gives (S1 §5) and the outputs of needs can be used in settings. Version 2 accepts the spelling of S1 §5 and the
  spelling of version 1. A reference that leads nowhere is an error with the closest known name.

### 4.4 Overrides

- **FR-23.** The file may override values per target and per environment, only in the places S1 §3.7 allows. An override anywhere else is an error that names the
  allowed places.
- **FR-24.** The order is: the person's setting, the environment, the target, the file. The App spec tab shows the result for any pair of target and environment
  and the origin of each value.
- **FR-25.** An environment may make access narrower, never wider.

### 4.5 Does it fit

- **FR-26.** The platform compares a file with the capability report of a target (S1 §6) and lists what does not fit: forms, needs, engines, extensions, limits of
  size and time, schedules, own domain, the way of sign-in (named headers only where the report says the network is private, and never on this computer).
- **FR-27.** Each problem of this kind names another target of the same workspace that fits, if there is one, or says that there is none and what would have to
  change in the file.
- **FR-28.** The comparison runs when a person looks, when a target is chosen, and again when a plan is approved. How old a report may be is the rule of APW-15
  (24 hours for looking, always a new one before approval). If the target cannot be reached, the answer is _unknown_, never _fits_.
- **FR-29.** A comparison creates nothing and changes nothing in a target.

### 4.6 Rights that grow

- **FR-30.** The platform keeps, per App and environment and in one place, the rights a person granted: access, public and token-only routes, files that everybody may read (`needs[].public`, `publicBuckets`), a browser of the app, other sites that may
  call or frame the app, the way of sign-in, model classes, connections with their scopes and whether they act for the person or for the app, desktop abilities,
  outside hosts, events it listens to, sending and receiving mail, which of its functions agents may use, and whether admins may open it. Other epics read this list and keep none of their own.
- **FR-31.** For each new effective version it computes the difference between what the file asks for and what is granted. Something new or wider needs a person.
  Something narrower or removed takes effect with the Deployment; only access stays as the admins set it (FR-21), and the narrower proposal is shown as a
  suggestion.
- **FR-32.** A version that asks for more is deployed with the granted rights only. What was not granted behaves as _not granted_ for the app, and the Deployment
  says so. **One exception: the way of sign-in.** Without it nobody gets into the new version, so a release whose `signIn.mode` changes to one that waits for a yes is built and checked but not made live (`sign_in_waits`); the version that runs stays until a person answers. After a no the next version that asks for the old mode, or for `identity`, goes live as usual.
- **FR-33.** An App has at most one open request per environment. A newer version replaces its content. Each line shows the right, the reason written by the
  author, the platform's own description, and the commit. The author's words are marked as such.
- **FR-34.** A person answers the whole request or single lines. A manager may answer; a line that lets more people or other sites in, opens a route, costs money,
  sends mail or lets the app act for itself needs the owner, with a fresh sign-in. An answer is bound to the exact list shown. Agents, API keys and automations cannot answer.
- **FR-35.** A refused line is not asked again until the file asks for something different. The person may reopen it.
- **FR-36.** A request open for 30 days is closed as _not answered_; the next version with new rights opens a new one.
- **FR-37.** A pull request that asks for more is marked **Asks for more** with the list, and is never merged automatically.
- **FR-38.** A preview from a branch the workspace does not trust gets no production needs, no connections and no right that acts as the app
  (`preview_rights_withheld`).

### 4.7 Several Apps in one repository

- **FR-39.** `.works/works.yml` and each `.works/apps/<name>.yml` describe one App each. The name inside the file equals the file name.
- **FR-40.** A file without an App is offered as an App and never added by itself. At most 10 Apps per repository.
- **FR-41.** A push is read once; each App is checked against its own file. A broken file affects only its App.
- **FR-42.** When the file of an App disappears, the App keeps running its last effective version and says so. If a new file has appeared, the person chooses
  _same App_ or _new App_. Nothing is removed by this.
- **FR-43.** The repository-wide settings (protected paths, following the upstream) belong to the first App of the repository.

### 4.8 Writing and upgrading

- **FR-44.** **Settings ▸ App spec** has an **Edit** mode: forms for the blocks of version 2, and the text itself with help and problems while typing. Both show
  the same file.
- **FR-45.** Saving opens a pull request. A direct commit is offered only where the platform created the repository and the branch accepts it.
- **FR-46.** A saved form changes only the values the person changed. Comments, order, quoting and `x-` fields of everything else stay the same.
- **FR-47.** If the file changed in between, the edit is applied again on the new text when it touches other values; otherwise the person sees both values.
- **FR-48.** **Upgrade to version 2** proposes the smallest change that keeps the meaning. It is offered only when the build and deploy input before and after
  are the same data. It never happens by itself.
- **FR-49.** The JSON Schemas of both versions are public at fixed addresses, with a description for every field. A file created by the platform carries the line
  that tells an editor where the schema is; an existing file does not get it without a request.

### 4.9 A first file for a repository that has none

- **FR-50.** The order is fixed: a valid file in the repository, an entry of the Apps catalog, detection, then an agent. The App Work shows which one answered.
- **FR-51.** Detection reads a fixed list of files and runs nothing. It finds the form, entry, assets, commands, port, health address, needs and the names of
  settings. Every line of the draft is _Found_ (with file and reason) or _Guessed_.
- **FR-52.** The cloud's own configuration file is a hint that is read once. Entry, assets folder, compatibility date, schedules and the types of its bindings
  are used. Account numbers, resource ids, addresses and values are never copied, and the draft lists what was left out. After that the App spec is the only
  source.
- **FR-53.** If detection is not enough, a person can start the App Provisioner. It works under the rules of APW-04 with version 2 as its output, proposes a pull
  request, and is checked by a real build and a real start.
- **FR-54.** After a failed build whose reason is the file, the Provisioner gets the failing step and its last lines and may try again, at most 3 attempts in
  all. Model and runner caps of APW-04 apply.
- **FR-55.** A draft never contains a secret, a wider access than _members_, or a right without a reason.

### 4.10 An app that lacks a required setting

- **FR-56.** An App is **Needs setup** when the version that is or would be live lacks a required value, a required need or a required connection.
- **FR-57.** If an older version is live and complete, it stays live and the new version waits. The App is closed only when the live version itself is
  incomplete.
- **FR-58.** A closed App shows the setup page to people who may set the missing things, with only those things on it; other people see that the app is not ready
  and the names of people who can finish it. Programs get the refusal of [`contracts/S2-gateway-protocol.md`](../contracts/S2-gateway-protocol.md) §6 with the setup address. Agents do not see its
  tools.
- **FR-59.** The App opens within 30 seconds after the last required thing is set.

### 4.11 Rights, audit, measurement, switches

- **FR-60.** New rights: editing the file needs _editor_; answering a request (FR-34), joining a renamed file and accepting a newer file need _manager_ in an interactive
  session. No API key gets one of them.
- **FR-61.** Written to Activity, with names and codes only (the keys are plan §8's): file drafted (`app.spec.drafted`), upgrade proposed
  (`app.spec.upgrade_proposed`), request opened (`app.rights.requested`), replaced (`app.rights.replaced`), allowed (`app.rights.allowed`), refused
  (`app.rights.refused`) and expired (`app.rights.expired`), App closed for setup (`app.setup.closed`) and opened (`app.setup.completed`), file renamed
  (`app.spec.file_adopted`) or missing (`app.spec.file_missing`), a newer file accepted as it is read (`app.spec.newer_accepted`, FR-6).
- **FR-62.** Measured, without content: files by version, problems by code, answer of the comparison by target kind, requests by outcome and waiting time, drafts
  by source and by whether they were changed before the first Deployment.
- **FR-63.** One operator switch turns version 2 off. Then a version 2 file is reported as _not switched on here_, Apps already running on it keep running, and
  nothing about version 1 changes. Drafting by an agent has the switch of APW-04.
- **FR-64.** A need of type `app` asks for the address of another app, such as the API of a web interface. The person picks an installed App of the
  workspace or types an `https` address without a path. The app gets the address and no right. When the other App's address changes, the plan shows a changed
  setting. Before a release goes live the named health path is asked once from where the app runs; no answer stops it and names the other App. Removing an App
  lists the Apps that point at it first.
- **FR-65.** **An installation that cannot read version 2 does not run a version 2 file.** The reader of today takes a file with a newer version as version 1 with warnings, so it
  would run a container App without its `access` rules, open to everybody. The first change of this epic to product code closes that: a file whose version is above what the
  installation reads never becomes effective, the App keeps its last effective version, and the problem names the lowest product version that reads the file. The published
  schema, the field reference and every public example of version 2 name that lowest version. Installations older than that change cannot be repaired from here; the documents
  say so in one sentence.

## 5. Non-functional requirements

- **NFR-1.** Checking a 256 KiB file takes at most 500 ms at p95; comparing it with a report at most 100 ms.
- **NFR-2.** A problem appears in the editor within 500 ms after typing stops.
- **NFR-3.** The reader passes every neutral test document and one thousand generated broken documents without a crash and without using more than 128 MiB.
- **NFR-4.** The check is a pure function: same file, same report, same granted rights, same result.
- **NFR-5.** Every screen works with a keyboard and passes the automated accessibility test. Every string is translatable.
- **NFR-6.** Nothing from a repository is shown as markup. Text of the author is shown as text and marked as the author's.

## 6. Key entities

| Entity                        | What it is                                                                                                                 | Owner                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **App spec state** (extended) | The state APW-03 keeps per App Work, plus the path of its file, the declared version and the result of the last comparison | APW-18                                                |
| **Granted rights**            | Per App and environment: what a person allowed, when, who, and for which version of the file                               | APW-18 writes; APW-15, APW-17, APW-19 and APW-20 read |
| **Rights request**            | The open or answered difference: lines, hash of the list, state (`open`, `allowed`, `partly`, `refused`, `expired`)        | APW-18                                                |
| **Rule packages**             | Schema, rule list, test documents and pure rules, pinned by version and hash                                               | APW-18                                                |
| **Draft**                     | A proposed file with the origin of each line                                                                               | APW-18                                                |

States of a request: `open` → `allowed` · `partly` · `refused` · `expired`; a newer version turns `open` into a new `open` with another hash.

## 7. Out of scope

- The capability report itself, the plan screen, costs and releases (APW-15); builds and the package (APW-16).
- Enforcing access, public routes and roles at the door (APW-17); model limits, connections, tool approval (APW-19).
- Desktop permission dialogs (APW-20); starters and the command line (APW-21); catalog pages (APW-22).
- A format other than YAML, and reading other projects' configuration as a source of truth.

## 8. Acceptance criteria

- [ ] **ACC-18-01** For all recorded version 1 documents, problems, effective version, hash, build input and deploy input are byte-equal before and after this
      epic (FR-1, FR-2, FR-4, CAP-074).
- [ ] **ACC-18-02** Every valid neutral document is accepted and every invalid one gives exactly its expected codes, among them a missing form and both spellings
      of a reference (FR-5, FR-9 to FR-11, FR-22, CAP-063, CAP-064).
- [ ] **ACC-18-03** After a push with an error the previous effective version is still served and the problem shows code, line and fix; after the repair the new
      one is effective within 30 seconds (FR-8, FR-13, CAP-065, CAP-074).
- [ ] **ACC-18-04** Version 2 block in a version 1 file, double need, reserved name, secret value, a schedule in a static App and unknown field each give one
      problem with the right code, and the secret does not occur in any response, log line or Activity row (FR-3, FR-12, CAP-070).
- [ ] **ACC-18-05** Both public schemas answer without sign-in, every field has a description, and a JSON Schema validator gives the same verdict as the platform
      for every neutral document whose result does not need a cross-field rule (FR-49, CAP-063).
- [ ] **ACC-18-06** Changing any single value through the form changes only lines of that value in 200 generated documents with comments and `x-` fields; a
      second edit of another value on a newer commit succeeds; of the same value it shows both (FR-44 to FR-47).
- [ ] **ACC-18-07** A file with version 3 and an unknown block does not become effective; the old version serves; after a manager accepts, the known part is used
      and the ignored block stays listed (FR-6, CAP-074).
- [ ] **ACC-18-08** For every valid version 1 document, either the upgrade gives the same build and deploy input as data, or it is not offered and says why
      (FR-48).
- [ ] **ACC-18-09** For a document with target and environment overrides the shown result equals the table of expected values for all pairs; a wider access in an
      environment and an override in a forbidden place are errors (FR-23 to FR-25, CAP-075).
- [ ] **ACC-18-10** Identity, form, entry, compatibility date, limits, helpers, build command, detected install and development commands and needs of the example
      documents are shown with the right values; a helper has no public address after a Deployment (FR-14 to FR-18, CAP-066, CAP-067, CAP-068, CAP-069, CAP-102).
- [ ] **ACC-18-11** Against recorded reports, one without a private network among them, the comparison gives the expected problems and the expected other target; an
      unreachable one gives _unknown_; a report that changed before approval refuses it; the fake target records no creation (FR-26 to FR-29, CAP-102).
- [ ] **ACC-18-12** A repository with three files gives three Apps with separate state; breaking one file leaves the other two unchanged; an eleventh file is
      refused with the limit; repository-wide settings are on the first App only (FR-39 to FR-41, FR-43).
- [ ] **ACC-18-13** Renaming a file keeps the App running and asks; _same App_ keeps id, env and data; _new App_ leaves the old one as it was (FR-42).
- [ ] **ACC-18-14** For each right of FR-30 a wider document deploys with the old right and opens one request; a narrower one takes effect with the Deployment
      and opens none, except access, which stays as set (FR-30 to FR-32, CAP-072).
- [ ] **ACC-18-15** A request shows reason, platform description and commit per line; allowing one line grants that line only, without a new commit (FR-33,
      FR-34, CAP-072).
- [ ] **ACC-18-16** Answering an outdated list gives a conflict; an editor, an API key and an agent are refused; a refused line is not asked again by an
      unchanged file; an old request expires (FR-34 to FR-37, FR-60).
- [ ] **ACC-18-17** For 20 test repositories of known frameworks the draft has the expected form, entry and needs; each line has an origin; no code of the
      repository ran (FR-7, FR-50, FR-51, CAP-069, CAP-084).
- [ ] **ACC-18-18** For a cloud configuration file with account number, resource ids and addresses none of them occurs in the draft or in stored data, and the
      draft lists what was left out (FR-52, FR-55).
- [ ] **ACC-18-19** For a test repository that detection cannot place, a scripted agent proposes a file; a first failed build returns its step to the agent and
      the second attempt passes; a third failure ends with a readable summary (FR-53, FR-54, CAP-084).
- [ ] **ACC-18-20** A preview from an untrusted branch receives none of the withheld rights, shown by its effective settings (FR-38).
- [ ] **ACC-18-21** With a required value missing, the four kinds of caller get the four answers of FR-58; an older complete version stays live; setting the
      value opens the App within 30 seconds (FR-56 to FR-59, CAP-097).
- [ ] **ACC-18-22** The product build fails if the installed rule packages differ from their recorded hash or a field exists in only one of schema and reader
      (FR-10, NFR-4).
- [ ] **ACC-18-23** First install shows the proposed access, records the person's choice, and a later commit with another proposal does not change it; optional
      features are numbered, can be skipped, and the app starts without them (FR-19 to FR-21, CAP-070, CAP-071, CAP-073).
- [ ] **ACC-18-24** With the switch off a version 2 file is reported as not switched on, running Apps stay up, version 1 results are unchanged; each event of
      FR-61 is in Activity without a value (FR-61 to FR-63).
- [ ] **ACC-18-25** Limits of NFR-1 to NFR-3 hold in the nightly measurement; all new screens pass the keyboard and accessibility tests (NFR-1 to NFR-6).
- [ ] **ACC-18-26** A picked App, a typed address, an address with a path (refused), a renamed App (one changed setting), a health path without an answer (release
      stops and names the App) and a removal with one dependent App behave as FR-64 says, with the shared example files.
- [ ] **ACC-18-27** With the reader of version 2 switched off or absent, a version 2 file never becomes effective: the App keeps its last effective version and the
      problem names the lowest product version; the published schema and the field reference name the same version (FR-65).

## 9. Open questions, with defaults

| Question                                                   | Default                                                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Are the reasons of rights translated?                      | No. The author's text is shown as written; the platform's description is translated. `catalog.translations` may carry a translated reason later. |
| How long are answered requests kept?                       | 24 months, then archived with the workspace backup.                                                                                              |
| May a whole organisation allow a kind of right in advance? | Later, as a rule of APW-17. Until then every request needs a person.                                                                             |

## 10. Constitution gates

- **I, II.** Targets answer through the capability report; no rule names a target or a product.
- **III.** The file in the Work Repository stays the only source. Granted rights are a person's decision and are not in the repository.
- **IV, V.** Reading, editing and provisioning are jobs of the configured provider; migrations are additive.
- **VI, VII.** The reference documents and the version 1 record exist before the reader; FR-12, FR-52, FR-55 keep secrets out.
- **IX, X.** Names of files and classes are in the plan; FR-2 and FR-6 keep old files working; codes are append-only.

## 11. References

[`contracts/S1-app-spec.md`](../contracts/S1-app-spec.md) · [`contracts/S2-gateway-protocol.md`](../contracts/S2-gateway-protocol.md) §6 ·
[`contracts/S6-app-package.md`](../contracts/S6-app-package.md) §5, §6 · [APW-03
schema](../APW-03-app-spec-and-catalog/schema.md) · [APW-03 spec](../APW-03-app-spec-and-catalog/spec.md) · [APW-04 spec](../APW-04-app-provisioner/spec.md) ·
[APW-06 spec](../APW-06-app-runtime/spec.md) · [CONTRACTS](../CONTRACTS.md) · [README](../README.md)
