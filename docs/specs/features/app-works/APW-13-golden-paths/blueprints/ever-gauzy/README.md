# App Blueprint draft — Ever Gauzy

**Status:** `Draft` — the content of the Blueprint repository
[`ever-works/ever-gauzy-template`](https://github.com/ever-works/ever-gauzy-template) (topic
`ever-works-app-blueprint`), which is what the platform reads; this folder is the copy the platform's own test suite
validates, so change both together. **Shape:** `docs/specs/features/app-works/CONTRACTS.md` §1. **Unverified** in the
sense of the APW-13 spec §4.5: nothing here has run on a cluster yet. It has run in Docker, with the commands, users
and environment written here ("Ran locally" below).

Ever Gauzy as **one company's own installation**, instead of a workspace in the shared cloud: the upstream's three
published images (the API, the web interface, the worker) in one App, each component on its own image
(`components[].image`), with a Postgres and a Redis that belong to this App alone. Public sign-up is closed. The first
start creates one workspace and its Super Admin, and everyone else is invited.

The App has one public address: the web app's, whose nginx also forwards the API's paths to the API inside the App,
the same routing as the upstream's own single-domain setups (`.deploy/caddy/Caddyfile`, `docker-compose.caddy.yml`).

Ever Teams can use an App made from this Blueprint as its Gauzy API: give the App's address to the Ever Teams
Blueprint (`../ever-teams/`). It is a second App at its own address, because an App has one public address ("Known
limits").

## What this repository is

The Ever Works App Blueprint for [`ever-co/gauzy`](https://github.com/ever-co/gauzy), **metadata-only**: the
application's source is not in this repository.

- `.works/works.yml` — the App spec, the only file the Blueprint resolver reads and applies.
- `.works/template.yml` — this repository's shape and app source, read by the catalog.

`blueprint.sha` is a placeholder until the release workflow stamps it.

## What the Blueprint decides

- **Build:** `image`, nothing is built. `build.image` is the API's `ghcr.io/ever-co/gauzy-api`; the `web` component
  names `ghcr.io/ever-co/gauzy-webapp` and the `worker` component `ghcr.io/ever-co/gauzy-worker`. All three are pinned
  by digest (the `latest` tags of 2026-12-12, release v111.332.2).
- **`api` component** (role `web` for its Service, with no Ingress of its own): port 3000, uid 1000 (the image's
  `node:node`). Startup and liveness probes on `/api/health/live` (no dependency checks; up to 20 minutes for the
  first start, which seeds), readiness on `/api/health` (database, storage, Redis). Uploaded files live on a 5 GiB
  volume at `/srv/gauzy/apps/api/public`, so it runs one replica. The volume hides the files the image ships in that
  folder (seed pictures, task icons), so the component's command copies them back from `apps/api/src/assets/seed`
  without overwriting anything, then starts as the image does.
- **`web` component** (the public address): port 4200, uid 101. The image runs as root and its nginx switches to the
  `nginx` user by name, which a pod with every capability dropped cannot do. So the component's command does what the
  image's entrypoint does (substitute the environment into the bundles with the image's `replacements.sed`, and tell
  nginx which bundles changed so browsers revalidate exactly those), then starts nginx with its own configuration
  (`GAUZY_WEB_NGINX_CONF`), whose pid and temporary files are in `/tmp`. That configuration forwards `/api`,
  `/graphql`, `/public/…` and the Swagger pages (`/swg…`) to `components.api.internalUrl` (WebSocket upgrades
  included, `CF-Connecting-IP` dropped, as in the Caddyfile) and serves everything else from the Angular app, with
  the image's own cache rules.
- **`worker` component:** uid 1000, no port. It fires every scheduled job (the per-minute event dispatch, webhook
  retries, sweeps) onto Redis queues that the API consumes. Its command turns document processing off for itself
  (uploads live on the API's volume, so the API processes them) and keeps its heap inside its own memory limit.
- **Commands, never args:** every component starts through `command` alone. A job replaces its component's command
  and keeps the component's args, so a component that started through args would hand them to the migration job.
- **Migrations:** a `pre-deploy` job on the API's image runs `node migration.js migration:run` once per Deployment,
  and `DB_MIGRATIONS_RUN=false` keeps the API and the worker from migrating when they start (they wait until the
  database holds every migration they know). A failed migration stops the Deployment before any new pod starts.
- **One address:** `API_BASE_URL`, `CLIENT_BASE_URL` and `ALLOWED_ORIGINS` all follow the App's domain; a change
  restarts the App (the web app substitutes it into its bundles at start).
- **Database:** Postgres 17, as the upstream's own stack (`DB_TYPE=postgres` and `DB_*` from the dependency; the
  image's default is SQLite). The API and the worker each keep at most 6 + 2 connections (the defaults, 40 + 10 each,
  would take all 100 of a stock Postgres), so both and the migration job fit in the 20 connections the managed tier's
  contract gives the App.
- **Redis:** the App's own, kept across restarts and never evicting. Sessions, the queues and GraphQL subscriptions
  use it, and its keys carry no prefix, so it is never shared with another installation.
- **One company:** `APP_USER_REGISTRATION=false` and `ALLOW_TENANTS_REGISTRATION=false`. Nobody signs up and no
  second workspace is created; invitations and users an administrator adds keep working.
- **Secrets, generated once:** `JWT_SECRET`, `JWT_REFRESH_TOKEN_SECRET`, `JWT_VERIFICATION_TOKEN_SECRET` and
  `EXPRESS_SESSION_SECRET` (64 random bytes, hex), which the API requires; `ENCRYPTION_KEY` (32 bytes, base64), which
  encrypts what people store in the App; `INTEGRATED_USER_DEFAULT_PASS`, in place of the image's published default.
- **First accounts:** the first start seeds a Super Admin, an Admin and an Employee and refuses default passwords.
  The Super Admin's e-mail and password are asked at setup (12 to 50 characters). The other two cannot be skipped, so
  they get generated passwords that nobody is shown and addresses that receive no mail
  (`seed-admin@gauzy.invalid`, `seed-employee@gauzy.invalid`): the image's defaults are mailboxes at `ever.co`, where
  a password-reset message for this installation would otherwise go. The owner can delete both after signing in.
- **Proxies:** `TRUST_PROXY=2` (the cluster's ingress, then the web app's nginx).
- **Memory:** `NODE_OPTIONS=--max-old-space-size=1536` for the API (the image sets a 12 GiB heap ceiling) and 768 for
  the worker.
- **Outgoing mail:** not declared. The owner adds a mail server in Gauzy's own settings (Custom SMTP); until then
  invitations and password resets are not delivered.
- **Privacy default:** anonymous statistics off (`EVER_STATS_ENABLED=false`) until the owner turns them on.
- **Licence:** AGPL-3.0, a `green` class: managed hosting allowed, with a network source offer.

## Facts and where they were read (2026-12-12)

Source paths are in `ever-co/gauzy` at commit `e05a5cba39a2d8e6bc81dface84f8c4ea1198c74` (release v111.332.2, the
commit the pinned images were built from).

- Licence AGPL-3.0, default branch `develop`, former name `ever-co/ever-gauzy`: repository metadata.
- Images, tag `latest`: `gauzy-api` `sha256:26895318…8d9f` (built 2026-12-11), `gauzy-webapp` `sha256:e0f70a0a…06e6`
  and `gauzy-worker` `sha256:ea4f1b77…36cb` (built 2026-12-10); the API and the worker carry
  `GAUZY_APP_COMMIT=e05a5cba…`: the registry's manifests and image configurations. The images are published under no
  version tag, only `latest`.
- API image: `USER node:node`, working directory `/srv/gauzy`, `EXPOSE 3000`, entrypoint `./entrypoint.prod.sh`
  (which only runs its arguments) with `node main.js`, `DB_TYPE=better-sqlite3` and
  `NODE_OPTIONS=--max-old-space-size=12288` by default, `migration.js` beside `main.js`: the image configuration,
  `.deploy/api/Dockerfile`, `.deploy/api/entrypoint.prod.sh`.
- Worker image: `USER node:node`, no port, no HTTP listener (`NestFactory.createApplicationContext`):
  the image configuration, `apps/worker/src/main.ts`.
- Web image: `nginx:alpine` with no `USER`, `user nginx;` in its configuration, `listen 4200`, root `/srv/gauzy`
  (owned by root, the bundles by `nginx`), the bundles rewritten at start from `replacements.sed` and the changed
  ones listed for `Cache-Control`: `.deploy/webapp/Dockerfile`, `.deploy/webapp/entrypoint.prod.sh`,
  `.deploy/webapp/nginx.prod.conf`.
- The single-domain routing (`/api`, `/api/*`, `/graphql`, `/public/*`, `/swg`, `/swg/*`, `/swg-json`, `/swg-yaml` to
  the API), `API_BASE_URL` = `CLIENT_BASE_URL` = `ALLOWED_ORIGINS` = the public address, Redis and the worker as what
  delivers events, and `GAUZY_DOCS_QUEUE_WORKER_ENABLED=false` on the worker: `.deploy/caddy/Caddyfile`,
  `docker-compose.caddy.yml`.
- `DB_MIGRATIONS_RUN` (only `true`/`false`; with `false` the API and the worker wait at start for the migrations),
  and `migration:run` ending with 0 or 1: `packages/config/src/lib/migrations-run.ts`, `apps/api/src/migration.ts`,
  `.deploy/api/Dockerfile`.
- The first migration creates `uuid-ossp`; the pgvector migration is guarded and falls back to text search:
  `1638541848595-SwitchToMigration.ts`, `1790000002000-AddDocumentChunkVector.ts` (under
  `packages/core/src/lib/database/migrations/`).
- `APP_USER_REGISTRATION`, `ALLOW_TENANTS_REGISTRATION`, and what stays possible with both off:
  `packages/config/src/lib/environments/auth-switches.helper.ts`.
- The four secrets and the seed passwords refused when unset or default in production:
  `packages/core/src/lib/bootstrap/validate-secrets.ts`. The seed e-mail defaults (`admin@ever.co`,
  `local.admin@ever.co`, `employee@ever.co`) and `INTEGRATED_USER_DEFAULT_PASS || '123456'`:
  `packages/config/src/lib/environments/environment.prod.ts`.
- `ENCRYPTION_KEY`, base64 of 32 bytes, a temporary key per process when unset:
  `packages/core/src/lib/common/encryption/encryption.service.ts`.
- `DB_POOL_SIZE` (default 40), `DB_POOL_SIZE_KNEX` (default 10), `DB_SSL_MODE`: `packages/config/src/lib/database.ts`.
- `REDIS_URL`, with TLS only for `rediss://`: `packages/core/src/lib/bootstrap/redis-store.ts`. Redis and the worker
  as what delivers events (queues, GraphQL subscriptions, the search index, outbound webhooks):
  `docker-compose.caddy.yml`.
- Uploads under `/srv/gauzy/apps/api/public` and served at `<API_BASE_URL>/public/…`; the seed files copied into that
  folder at build time: `apps/api/src/plugin.config.ts`, the local file provider, `.deploy/api/Dockerfile`.
- `GET /api/health` checks the database, storage and Redis; `GET /api/health/live` checks only the process and
  answers `{"status":"ok",…}`: `packages/core/src/lib/health/health.controller.ts`, `health.service.ts`.
- Anonymous statistics are on unless `EVER_STATS_ENABLED` is exactly `false`:
  `packages/plugins/ever-stats/src/lib/ever-stats-enabled.ts`.
- Platform facts the spec relies on, in `ever-co/works`: a job replaces the command and keeps the component's args
  (`packages/plugins/k8s/src/app/app-jobs.renderer.ts`); a job that names no component runs on the primary one
  (`packages/agent/src/app-runtime/app-render-input.builder.ts`); the managed database's 20 connections
  (`packages/contracts/src/apps/app-dependencies.ts`); the in-namespace Postgres addressed with `sslmode=disable` and
  the Redis address carrying its password (`packages/plugins/k8s/src/app-dependencies/`).

## Ran locally (2026-12-12)

The three pinned images, Postgres 17 and Redis 7 (password, 256 MB, `noeviction`) on a private Docker network. Each
container ran the command, the uid and the memory limit this spec gives its component, with every capability dropped
and `no-new-privileges`, and the environment resolved from this spec (generated secrets, a test owner, the public
address `http://localhost:14200`). The uploads volume was handed over as a cluster does: empty, owned by `root` and
the group 10001, the pod's `fsGroup`.

| Step                               | Result                                                                                                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate` job on an empty database | exit 0 after 226 s: 535 migrations, 505 tables, `uuid-ossp` and `pgcrypto` created by the App's own database user                                                                      |
| `api`, first start                 | seeded one workspace, one organization and the three accounts; `/api/health/live` answered after 217 s; `/api/health` reported the database, storage and Redis up; 800 MiB at rest     |
| `api`, later start                 | `/api/health/live` answered about 150 s after a restart                                                                                                                                |
| Volume                             | the seed files copied onto the empty volume, `uploads/` writable by uid 1000 through the group                                                                                         |
| Root filesystem                    | the first start's seed wrote a 4 MB query log to `/srv/gauzy/ormlogs.log`, so the API's root filesystem stays writable                                                                 |
| `worker`                           | scheduled the heartbeat, event dispatch and webhook retry every minute; the API logged each dispatch it consumed; 520 MiB at rest                                                      |
| `web` as uid 101                   | answered 15 s after its start; only `main.*.js` holds placeholders, and every bundle is byte-identical to what the image's own entrypoint produces with the same environment; 36 MiB   |
| Routing through the web app        | `/`, `/auth/login`, `/assets/i18n/en.json`, `/apiary` and `/docs` from the Angular app; `/api`, `/api/health`, `/graphql`, `/swg`, `/swg-json` and `/public/ever-icons/…` from the API |
| Caching                            | `index.html` `no-cache, must-revalidate`; `main.*.js` `public, no-cache`; an untouched bundle `public, max-age=31536000, immutable`                                                    |
| Sign-in                            | the Super Admin signed in with the prompted e-mail and password (200, a token); the published default password was refused (401)                                                       |
| Sign-up                            | `POST /api/auth/register` answered 403, "Registration is disabled on this server"                                                                                                      |

Two things the run changed in this spec: the `web` component got a startup probe and rewrites only the bundles that
hold a placeholder (rewriting all 298 put nginx 88 s after the start, past its liveness probe), and the worker's
memory request went up to what it uses at rest.

## Unverified — resolve on the first verification run

1. Everything the platform renders: the Services, the Ingress, the job and its ordering before the rollout, the
   `fsGroup` on the real volume, and the managed quota with the dependencies' own pods counted in.
2. GraphQL subscriptions over WebSocket through the ingress and the web app's nginx, and how long the ingress
   keeps an idle socket open (its default is 60 s; the App spec sets no ingress timeout).
3. `TRUST_PROXY=2`: that rate limits count the client's address, not the ingress's. The local run had one proxy.
4. `DB_SSL_MODE=false` against the operator-backed Postgres provider, and that provider's database user creating
   `uuid-ossp` (a trusted extension from Postgres 13; the local user was the image's superuser).
5. A domain change: the restart, and sessions and links issued under the old address.
6. Memory under real use. The requests come from the run above, at rest.

## Known limits

- **Backups.** Nothing backs up the uploads volume or, on the managed tier, the database: the volume's `backup: true`
  is a mark that nothing reads yet. Removing a managed App deletes its data.
- **One replica of the API**, and a short outage at every Deployment: the uploads volume has one writer, so the old
  pod stops before the new one starts. Storing uploads in object storage (`FILE_PROVIDER=S3` and its settings) would
  lift this; the Blueprint does not do it yet.
- **One address.** The API is under the web app's address, not at one of its own. Desktop and mobile clients take
  the same address as their API.
- **Uploads up to 10 MB.** The platform's nginx Ingress sets that request size for every App, and the spec cannot
  change it (the web app's own nginx allows 50 MB).
- **Every component sees every value.** The environment belongs to the App, so the web app's container and the
  migration job also receive the secrets the API needs.
- **The first start takes minutes** (the migration job, then the seed); the API's paths fail until the API listens.
- **The Admin and the Employee the seed creates** stay until the owner deletes them. Nobody holds their passwords
  and their addresses receive no mail.
- **No mail server** until the owner adds one in Gauzy's settings.
- **`latest` only.** The upstream publishes its images under no version tag, so a pin is a digest of `latest` on the
  day it was read.

## Refreshing the pins

Read the three `latest` digests on the same day (the API's and the worker's `GAUZY_APP_COMMIT` must match), replace
them in `.works/works.yml`, compare `.deploy/webapp/entrypoint.prod.sh`, `.deploy/webapp/nginx.prod.conf` and
`.deploy/caddy/Caddyfile` at the new commit with what the `web` component reproduces, and repeat the local run.

## Licence

The upstream project is AGPL-3.0 (`LICENSE` in its repository), classified `green`. The Blueprint runs the
upstream's own images under its own name. This repository's own content is MIT.
