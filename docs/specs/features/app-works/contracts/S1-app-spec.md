# S1. App spec, version 2

One document describes an app for both products: `.works/works.yml` with `kind: app`. Version 2 adds what an app needs to
run anywhere, behind the gateway and on a desktop. **Every valid version 1 document stays valid and means the same.**

The source of truth is this text, the hand-written JSON Schema and the fixtures beside it. Each product's reader is an implementation and must pass every fixture.

## 1. Files

| File                                  | Use                                                                  |
| ------------------------------------- | -------------------------------------------------------------------- |
| `.works/works.yml`                    | the app (or the first app) of the repository                         |
| `.works/apps/<name>.yml`              | further apps of the same repository, same format, `name` = file name |
| `.works/overlay/**`                   | extra build files that do not touch the project's own files          |
| `.works/desktop/*` , `.works/media/*` | icon and screenshots named by the document                           |

No TypeScript or JavaScript is ever run to learn the configuration. The reader is a YAML parser with limits: 256 KiB, depth
12, 100 aliases. Unknown keys are errors with a spelling hint; keys that start with `x-` are kept and ignored in every block, so nothing may act on them: an environment or a
language cannot have such a name. A document that is nested too deeply gives one issue, at the first such place.

## 2. A small app, complete

```yaml
version: 2
kind: app
name: notes
spec:
    kind: app
    appSpecVersion: 2
    display: { name: Notes }
    build: { strategy: auto, command: npm run build }
    runtime:
        form: worker
        worker:
            entry: dist/server/index.js
            assets: { dir: dist/client, notFound: index }
            compatibilityDate: '2026-12-01'
    needs:
        - { name: db, type: sql, engines: [sqlite, postgres], migrations: { dir: migrations } }
        - { name: uploads, type: files }
    access:
        default: members
        publicRoutes: [{ path: /share/*, methods: [GET] }]
        roles: [{ name: editor, description: May change every note }]
    ai:
        classes: [{ name: chat, purpose: Summaries of notes }]
    tools:
        openapi: ./openapi.yml
```

Everything else has a safe default: no public address, members of the workspace only, no model access, no connections, no
native abilities.

## 3. New and changed blocks

`*` = required inside its block. Every path is relative to the repository and may not leave it: no slash at the start, no drive letter (`C:`), no `..`, no backslash, no control character, no `.git` in any letter case and no part that Windows reads as `.git` (`.git` or `git~1` followed by any number of blanks and dots, then the end of the part or a colon). Whoever opens the file checks again after links are followed.

### 3.1 `runtime`

| Field                       | Values                                                                                     | Rule                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `form`                      | `container` (default when `build.strategy` is `dockerfile` or `image`), `worker`, `static` | version 1 documents are `container`                                                           |
| `worker.entry`*             | path after the build                                                                       | a JavaScript module that exports a `fetch` handler                                            |
| `worker.assets`             | `{ dir*, notFound: index \| 404 \| none, runWorkerFirst: [path pattern] }`                 | served without starting the worker unless listed. `404` may be written as a number or as text |
| `worker.compatibilityDate`* | date                                                                                       | fixed in the release, never "today"                                                           |
| `worker.nodeCompatibility`  | boolean, default `true`                                                                    |                                                                                               |
| `worker.limits`             | `{ cpuMs, memory }`                                                                        | checked against the target                                                                    |
| `static`                    | `{ dir*, notFound }`                                                                       | no code at run time                                                                           |

`components[]` (version 1) stays the way to describe containers. A document may hold several forms for the same app in
`runtime.alternatives[]`; the target driver picks the first one it supports and the release records which one.
The form `worker` needs the block `runtime.worker`, the form `static` the block `runtime.static`; a missing one is `required`, the block of another form is `form_forbids_field`.
The same holds in each alternative. `signIn.mode: headers` needs `signIn.headers`, `signIn.mode: oidc` needs `signIn.oidc`.

### 3.2 `needs[]`

| `type`     | Options                                                                                                                                                                                                                                                                                                                                                                                                                                   | What the app receives                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `sql`      | `engines[]`* of `sqlite`, `postgres`, `mysql` in order of preference (at least one must be named; `any` is allowed and means "no own SQL dialect used"); `version`; `extensions[]` (no right of its own: each product keeps a list of those it creates, and none that opens connections, reads files of the server or runs programs is on it); `migrations: { dir, command, contract: [file], commandPhase: expand \| contract }` (S6 §3) | worker: binding `<NAME>`; container: `<NAME>_URL`                                                                                               |
| `files`    | `public` (default `false`; `true` = everybody may read the files without signing in, a right that waits for a person, V2-10), `maxObjectMb`                                                                                                                                                                                                                                                                                               | binding, or S3 values `<NAME>_ENDPOINT`, `_BUCKET`, `_KEY`, `_SECRET`                                                                           |
| `keyValue` | `consistency: eventual \| strong`                                                                                                                                                                                                                                                                                                                                                                                                         | binding or `<NAME>_URL`                                                                                                                         |
| `queue`    | `maxRetries`, `deadLetter`                                                                                                                                                                                                                                                                                                                                                                                                                | binding, or delivery by HTTP to `consumer.path`                                                                                                 |
| `state`    | `classes[]`*                                                                                                                                                                                                                                                                                                                                                                                                                              | stateful objects with one instance per key; worker form only                                                                                    |
| `cache`    | `protocol: redis`, `version`                                                                                                                                                                                                                                                                                                                                                                                                              | `<NAME>_URL`                                                                                                                                    |
| `vectors`  | `dimensions`*, `metric`                                                                                                                                                                                                                                                                                                                                                                                                                   | binding or HTTP values                                                                                                                          |
| `browser`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                         | a headless browser the app may drive. It opens every page of the internet and so goes around `outbound`: a right that waits for a person, V2-10 |
| `steps`    | `classes[]`*                                                                                                                                                                                                                                                                                                                                                                                                                              | durable jobs of several steps; worker form only (second phase)                                                                                  |
| `images`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                         | image conversion by the cloud (second phase)                                                                                                    |
| `app`      | `health`: a path that answers 200 without sign-in; `suggest`: id of a catalogue entry                                                                                                                                                                                                                                                                                                                                                     | `<NAME>_URL`, the `https` address of another app without a slash at the end (rules below)                                                       |
| `metrics`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                         | time-series data the app writes and reads (second phase)                                                                                        |
| `outbound` | `hosts[]`*                                                                                                                                                                                                                                                                                                                                                                                                                                | the list the target enforces where it can; shown to the person who installs                                                                     |

`name` is lower case, at most 32 characters, unique. `optional: true` means the app works without it and the person is asked.
`external: allowed` lets the person give a connection string instead of a new resource. The version 1 block `dependencies`
is kept as a short form: `dependencies.postgres` equals a `sql` need with `engines: [postgres]`; declaring the same thing in
both is the error `need_declared_twice`.

For the form `worker` the interface behind a binding is the same on every target; one fixture worker proves it on the edge, a node and this computer.

**A need of type `app`** (a web interface that needs its API, for example):

- The person picks an installed app of the workspace or types an address. `suggest` puts one entry first and offers to install it.
- The address is `https`, or `http` on `<app>.localhost` in the local profile. A typed address is checked like an address of S3 §3: no private, link-local or
  loopback address and no redirect to one.
- The app gets an address and nothing else: no binding, no key, no right. What the other app answers is decided by its own access rules.
- The value follows the other app when its address changes; that is a change of settings and goes through a plan.
- Where the cloud refuses a call from one app to another of the same account by address, the driver adds a private link for this need and the SDK's
  `fetchApp(name)` uses it; the other app still decides what it answers. On the edge cloud the driver also sets the flag that sends such calls to the public address; without it the cloud refuses them.
- The gateway of the app that has the need asks `health` once at the step `verified` (S6 §3). No answer stops the release and names the other app.
- Removing an app that others point at lists them first. It is not refused.

### 3.3 `access`

| Field                         | Values                                                                           | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default`                     | `members` (default), `invited`, `signed-in`, `public`                            | the document proposes, the person decides; a change to a wider value always needs a person. From the fewest people to everybody: `invited`, `members`, `signed-in`, `public`                                                                                                                                                                                                                                                                                                                          |
| `publicRoutes[]`              | `{ path*, methods[] }`                                                           | exact path or a prefix ending in `/*`; no other wildcard. `/share/*` covers every path that starts with `/share/`, also `/share/` itself, and not `/share`. Without `methods` the route is public for `GET` and `HEAD`; a list that names `GET` also covers `HEAD`. Of several fitting routes the exact one wins, then the longest prefix, then the first in the document. An entry that is too wide, not in normal form, or holds an empty segment or `;` matches nothing. Shown in the install plan |
| `roles[]`                     | `{ name*, description* }`, at most 20                                            | added to the built-in `user` and `admin`; neither name may be used again (`reserved_name`)                                                                                                                                                                                                                                                                                                                                                                                                            |
| `signIn.mode`                 | `identity` (default), `headers`, `oidc`, `own`                                   | `identity`: signed token (S2). `headers`: named headers for apps that trust a proxy; refused with `sign_in_mode_unavailable` unless the target's report says `privateNetwork: true`, and always refused on this computer, where any program can call a local port. `oidc`: the app gets a client id, secret and issuer in env. `own`: the app has its own accounts; the gateway still guards the door                                                                                                 |
| `signIn.headers`              | `{ user, email, name, roles }` header names                                      | only with `headers`; the gateway strips them from outside requests                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `signIn.oidc.env`             | `{ issuer, clientId, clientSecret, redirectPath }`                               | only with `oidc`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `publicRoutes[].tokenOnly`    | `true`, default `false`                                                          | the route is meant for other systems (a webhook): no session is looked at, the app checks the caller's own signature; shown to the person as such                                                                                                                                                                                                                                                                                                                                                     |
| `foreignOrigins[]`            | exact `https` origins, at most 10                                                | other sites whose pages may call the app (S2 §2 step 7); each one is a right the person sees. The session cookie is `SameSite=Lax`, so a page of another site carries no session: it calls with a token or a public route; only a host of the same site carries the session                                                                                                                                                                                                                           |
| `cors`                        | `gateway` (default), `app`                                                       | who answers a browser's preflight question: the gateway from grants and `foreignOrigins` (S2 §2 step 4a), or the app itself                                                                                                                                                                                                                                                                                                                                                                           |
| `frameable`, `resourcePolicy` | `frameable: [origin]`; `resourcePolicy: same-origin` (default) \| `cross-origin` | the way out of the headers of S2 §2 step 11. A frame on another site shows public routes only, for the same reason                                                                                                                                                                                                                                                                                                                                                                                    |
| `adminsMayOpen`               | `true` (default), `false`                                                        | `false` = workspace admins need a recorded emergency step                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### 3.4 `ai`, `connections`, `tools`, `events`, `mail`, `jobs`

```yaml
ai:
    classes: [{ name: chat, purpose: '...', required: false }] # chat, fast, reasoning, embeddings, speech-to-text, text-to-speech, image
    suggestedMonthlyLimit: { amount: 20, currency: USD } # a suggestion, the person sets the real limit
connections:
    - { provider: github, scopes: [repo:read], as: person, purpose: '...', optional: true } # as: person | app
tools: { openapi: ./openapi.yml } # or { mcp: /mcp }; details in S4
events:
    emits: [{ name: note.created, schema: ./events/note.created.json }]
    listens: [{ name: member.removed, path: /hooks/member-removed }]
mail: { sends: true, receives: { path: /hooks/mail } }
```

`cron[]` and `jobs[]` from version 1 work for every form. For a worker, `command[]` is not allowed, `http` is. For `static` both blocks are the error
`form_forbids_field`. A secret shared by several apps is a setting of the workspace that a person links to each app; it is no need.

An `env` entry with `generate` is a secret, also when it leaves `secret` out; only `secret: false` beside it is an error. Whoever reads a
document asks the shared package whether an entry is a secret and never reads the field alone.

Each part of a schedule is written in digits, `*`, `,`, `-` and `/`, or as the name of a month or weekday where version 1 allows it. `+5`, `5.0`, `1e1` and `0x5` are the error `cron_invalid`
in both versions: the checker of version 1 let them pass by mistake. Blanks at either end are allowed.
`upstreamSync.schedule` with two or more minutes is `schedule_too_frequent` (rule R21 of version 1, at most once in 60 minutes) on every day that exists, also when
that day comes only once a year. A range has two ends and at most one step; `1-12-35` and `0/2/3` are `cron_invalid` too.

`sourceOfferMissing` (rule R27 of version 1) holds for a repository that is not public and is a `fork` or a `private-copy`. For a `link` it holds only when `license.spdx`
names a licence that begins with `AGPL-`: a person's own private app needs no offer, a private repository with changed AGPL code does.

### 3.5 `desktop`

```yaml
desktop:
    icon: .works/desktop/icon.png # PNG, 1024 px
    window: { width: 1100, height: 760, minWidth: 420, titleBar: normal } # normal | compact
    abilities: [notifications, files.open, files.save, shortcut, microphone.transcribe] # S5; asked one by one at first use
    shortcuts: [{ id: capture, default: 'Ctrl+Shift+Space', description: '...' }]
    local: { supported: true, data: local } # may run on this computer; where its data lives
```

### 3.6 `catalog`

`summary`* (at most 160 characters), `description` (Markdown file), `categories[]`, `screenshots[]`, `homepage`, `support`,
`changelog`, `privacy` (file or address), `translations/<locale>`. Used for the store page. No claim of certification.
`categories[]` takes names of this list, which the shared package carries as data: `analytics`, `communication`, `content`, `crm`, `developer-tools`, `finance`, `forms`, `knowledge`, `marketing`,
`productivity`, `project-management`, `scheduling`, `security`, `support`, `other` (the list of the catalogue of version 1); an unknown one is a warning.

`needs[]`, `connections[]` and `ai.classes[]` may carry `group` with a label: entries of one group are asked for and switched off
together, so a feature that needs two things is one question.

### 3.7 `targets` and `environments`

`targets.<kind>` with `<kind>` in `edge-cloud`, `kubernetes`, `node`, `local` may override `runtime`, `needs[].engines`,
`build`, resources and replicas, nothing else. `targets.<kind>.supported: false` with a `reason` removes a target.
`environments.<name>` may override `env`, `access.default` (only narrower), `resources` and `cron[].enabled`. An entry of a list is named by its `name`. An entry of `needs`, `components` or `cron` that the document does not have is the error `override_unknown_name`; a new name in `env` or in `build.args` is added,
because a setting that only one environment needs is normal.

**How a change is put in.** First the changes of the target, then those of the environment. A block keeps the fields that a change does not name. An entry of `env`, `build.args`
and `build.services` with the same name is replaced as a whole, a new one is added at the end. `runtime` is replaced as a whole, because a form has only its own block. A wider
`access.default` is a mistake and has no effect.

**A secret stays a secret.** An `env` entry that is a secret in the document (by `secret: true` or `generate`) is one in every environment, also when the entry there leaves `secret`
out. `secret: false` there is the error `environment_shows_secret`, and a `value` there is `secret_in_document`. Otherwise one forgotten word would show the value in the product and let
`build.args` put it into the image.

**Where the document is checked.** As it stands when it is edited, and once for each pair of target and environment that the app uses, before it is built or run there. One call judges one pair.

Values that a person sets in the product are put in last, by the product. They change the value of a setting and nothing else of it.

Precedence: person's setting, then environment, then target, then the document.

## 4. Rules across fields

| Code    | Name                      | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `V2-01` | `needs_spec_version_2`    | `appSpecVersion: 1` with a version 2 block is the error `needs_spec_version_2`, with the one-line fix in the message                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `V2-02` | `form_forbids_field`      | `runtime.form: worker` forbids `components[].volumes`, `command[]` jobs and `runAsUser`. `static` forbids `jobs`, `cron`, `events.listens`, `mail.receives`, `tools.mcp` and `needs[].consumer`: files answer no call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `V2-03` | `sql_engine_unavailable`  | at least one `sql` engine must be offered by the chosen target, or `external: allowed`; otherwise the check offers another target                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `V2-04` | `need_unavailable`        | `state` needs a target that has it; the driver says so before anything is created                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `V2-05` | `public_route_too_wide`   | a `publicRoutes` entry may not cover `/`, `/*`, a form that some servers read as these (`//*`, `/;x/*`), `/.ever/*`, a tool path or a hook path. Hook paths are those of `events.listens`, `mail.receives` and `needs[].consumer`. The calls of jobs and schedules are not: an app that opens `/api/*` for tokens may have them there, and the gateway answers 404 for them from outside all the same (S2 §2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `V2-06` | `public_access_proposed`  | `access.default: public` in a repository file is only a proposal; the first deploy stays `members` until a person accepts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `V2-07` | `purpose_missing`         | every `ai.classes`, `connections`, `desktop.abilities` and `needs[].hosts` entry has a `purpose` text or a built-in description, shown when the person is asked. A host stands as text or as `{ host, purpose }`, always an exact host; as text it passes only when there is a built-in description for it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `V2-08` | `secret_in_document`      | no secret value may be written in the document; `env[].value` that looks like a key is the error `secret_in_document`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `V2-09` | `reserved_name`           | a name in `needs`, `env` and `components` may not be one of the names of §5 or `EVER`; other names that start with `EVER_` are allowed, because our own apps use them today. A new name of §5 is added only after a search in the catalogue; version 1 documents stay valid. A name is `[A-Z][A-Z0-9_]*`; `-` in a need's name is written as `_`. The check also covers every name a need gives (`<NAME>`, `<NAME>_URL`, `_ENDPOINT`, `_BUCKET`, `_KEY`, `_SECRET`): none may equal a name of §5, a name of `env`, or a name another need gives. In a version 1 document a clash is a warning and the need's value wins. A need gives: `sql` and `keyValue` the name and `_URL`; `files` the name, `_ENDPOINT`, `_BUCKET`, `_KEY`, `_SECRET`; `vectors` the name, `_URL`, `_KEY`; `cache` and `app` only `_URL`; `outbound` nothing; every other type only the name. Names that start with `EVER_WORKS_` stay reserved in version 2                                                                                                                                                                                                                                                                                                                                                                                         |
| `V2-11` | `preview_rights_withheld` | a preview built from a branch the workspace does not trust gets no production needs, no connections, no `as: app` grants and no `mail.sends`. A preview is its own environment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `V2-12` | `app_id_permanent`        | the app id is permanent and is neither the name nor the host; both of those may change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `V2-10` | `rights_waiting`          | a later commit that asks for more (routes, files that everybody may read, scopes, abilities, hosts, a browser, classes, wider access) deploys with the old rights and raises one request to a person. What people decided about `access.default` stays until a person agrees to a change, also when the document asks for fewer people; without a decision it is `members`, or fewer if the document says so. `as` is `person` unless the document says `app`, and a connection without `scopes` reads only which account it is. `dependencies.smtp` is the right to send mail, like `mail.sends`, also in a document of version 1; so are `publicBuckets` the right to files that everybody may read. A test in `app-spec` goes over every field of the schema: each is a right, or is none for a written reason. A public route that becomes `tokenOnly`, or the other way round, and another `signIn.mode` are new rights beside one that is gone. **One exception: the way of sign-in.** Without it nobody gets into the new version, so a release whose `signIn.mode` changes to one that waits for a yes is built and checked but not made live (`sign_in_waits`); the version that runs stays until a person answers. After a no the next version that asks for the old mode, or for `identity`, goes live as usual. |
| `V2-13` | `exactly_one_of`          | a job, a schedule (`command` or `http`), a probe (`http` or `tcp`) and a build argument (`value` or `fromEnv`) has exactly one of its two fields. An error in documents of version 2 only; version 1 accepts both and neither, and stays as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

The names are the stable codes in both products; `need_declared_twice` (§3.2), `sign_in_mode_unavailable` (§3.3), `override_unknown_name` and `environment_shows_secret` (§3.7), the codes of §6 and `app_file_unclear` (two
files claim the same app, or none can be told apart) belong to the list.
Every issue has code, level (`error`, `warning`, `info`), path in the document, message and, where there is one, a fix.

## 5. Values the platform always gives

`EVER_APP_ID`, `EVER_APP_URL`, `EVER_ENVIRONMENT`, `EVER_GATEWAY_URL`, `EVER_KEYS_URL` (key set of S2), `EVER_SERVICES_URL` and
`EVER_APP_TOKEN` (S3). References `${app.url}` and `${needs.<name>.url}` work in `env[].from` and
`template`, and so does every form that version 1 accepts today (bare names, `{{…}}`). A writer keeps the form it found.

Of the forms with `${…}` only these two exist. `${needs.<name>.url}` exists for the types `app` and `cache`, and for containers also for `sql` and `keyValue`; it is a
secret unless the type is `app`. In `template` every other `$` is plain text. What begins with `${app.` or `${needs.`, also with blanks after the bracket, is meant as a
reference and is `reference_syntax` when it is none: `${ app.url }` must not end up in a setting as text. A text that needs `${app.url}` word by word goes into `value`.

For `form: worker` the app also gets a private binding `EVER` to the gateway; key set and services are read through it. The
addresses `EVER_KEYS_URL` and `EVER_SERVICES_URL` are for containers and servers, because a worker that calls a sibling worker by
its public address may be refused.

## 6. Capability report of a target

One shape in both products. The driver fills it, the check compares a document with it, and the plan shows the result.

```json
{
	"target": "tgt_…",
	"kind": "edge-cloud",
	"forms": ["worker", "static"],
	"needs": {
		"sql": {
			"available": true,
			"engines": ["sqlite"],
			"versions": { "sqlite": "3.50" },
			"extensions": { "sqlite": [] },
			"limits": { "maxGb": 10 },
			"region": "kept"
		},
		"keyValue": { "available": true, "options": { "consistency": ["eventual"] }, "region": "kept" },
		"cache": { "available": false }
	},
	"helpers": [],
	"domain": { "own": true, "wildcard": false, "freeAddress": true },
	"plan": {
		"name": "free",
		"workers": 100,
		"cpuMs": 10,
		"requestsPerDay": 100000,
		"schedules": 5,
		"bundleBytes": 66000000,
		"startMs": 1000,
		"memoryMb": 128
	},
	"assets": { "files": 20000, "fileBytes": 26214400 },
	"regions": ["auto"],
	"gradualStart": false,
	"services": {
		"mail": false,
		"mailIn": false,
		"eventRetries": false,
		"websocket": "relay",
		"requestBody": "collected"
	},
	"privateNetwork": true,
	"checkedAt": "2026-12-18T12:00:00Z"
}
```

**What the report says about a need.** `versions` has the newest version of each engine (`redis` for a cache) and `extensions` the list of each engine. `options` has for each option of §3.2 the
values that the target offers: `consistency`, `metric`, `deadLetter`, `public`. An option that the document does not name, and the values `false` and `eventual`, ask for nothing and always pass. What the report does not say counts as not
offered; a limit that it does not have counts as no limit.
**Which engine.** The first one, in the order of the app, with which everything fits: version, extensions, options, limits, and for `sqlite` in a container one copy of every component. If none
fits, the issues are those of the first engine that the target has.
**What is settled stays.** For an app that is installed the product gives the check what the release in force has for each need: made by the target with this engine, an own resource of the person, or
switched off. The check keeps that, or reports an issue. It never changes to another engine by itself, because the data would stay behind in the old one.
**Helpers.** `helpers` lists the forms beside which the target can run more containers. With the form `container` every component but the primary web one is a helper. With `worker` or `static`
all are, but the primary web one is left out when another form of the document is `container`.
**Codes of the comparison**, all errors unless said otherwise: `target_excluded` (`supported: false`), `form_unavailable` (a form, or a helper beside it), `sql_engine_unavailable`, `need_unavailable`,
`need_option_missing` (version, extension or option), `sqlite_one_copy` (more than one replica on one SQLite file), `settled_engine_unavailable` (the engine that holds the data of an installed app is not offered any more, or the app does not name it any more), `sign_in_mode_unavailable`, `limit_above_target`, and the warning
`service_unavailable` (`mail.sends` or `mail.receives` where `services.mail` or `services.mailIn` is not true: the app runs, its mail does not). An issue never repeats a value of the
document; `limit_above_target` alone has two whole numbers, the wanted and the offered one.

The numbers above are examples; a driver reads them from the cloud or from a dated table. `websocket` is `relay` (the gateway stays in the path) or `maxLife` (connections end after 15 minutes and the client connects again). `requestBody` is `streamed` or `collected` (S2 §2 step 10).
`region` per need type is `kept`, `preferred` or `none`: `kept` is a guarantee of the cloud that is fixed when the store is made; a plan with a region
lists every need that is not `kept`. Measured at the first edge provider, with `eu` or `us`: `sql`, `files`, `state`, `keyValue` and `queue` are `kept` (copies of `keyValue` entries may be cached elsewhere);
`vectors` and `browser` are `none`.
The check gives a list of issues with rule codes, the same list in both products. It runs when a person looks, and again when a plan
is approved, because limits change. An issue names another target of the workspace that fits, if there is one.

## 7. Drafting a document for a repository that has none

Order: valid document in the repository, catalogue entry, deterministic detection (framework, Dockerfile, compose file, the
cloud's own configuration file read **as a hint only**; commands for install and development come from the repository's own package
file and are never asked for in the document), then an agent that opens a pull request. The result always states what
was detected, what was guessed, and which targets fit.

## 8. Proof

- Fixtures: `fixtures/S1/valid/*.yml`, `fixtures/S1/invalid/*.yml` with the expected codes, and all version 1 fixtures of
  today unchanged. Both products run the same folder; CI compares its hash.
- A round trip (read, change one value, write) keeps comments and `x-` keys.
- The same document and the same capability report give the same issue list and the same plan, compared as data.
