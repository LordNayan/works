---
id: environment-variables
title: Environment Variables Reference
sidebar_label: Environment Variables
sidebar_position: 6
---

# Environment Variables Reference

The main environment variables of the Ever Works Platform. `apps/api/.env.example` lists more, each with a comment. Variables are sourced from these files:

| File                  | App                        | Committed                      |
| --------------------- | -------------------------- | ------------------------------ |
| `apps/api/.env`       | API (NestJS)               | No -- copy from `.env.example` |
| `apps/web/.env.local` | Web (Next.js)              | No -- copy from `.env.example` |
| `.env.compose`        | Docker Compose (both apps) | Template only                  |

The Default columns below give what the code uses when a variable is unset. The Compose templates set some values of their own: `.env.compose` has `DATABASE_TYPE=postgres`, `DATABASE_AUTOMIGRATE=true`, `RUN_MIGRATIONS=false` and `SMTP_HOST=smtp.gmail.com`, for example.

:::tip
Variables prefixed with `NEXT_PUBLIC_` are exposed to the browser. All other variables are server-side only.
:::

---

## Core Configuration (API)

| Variable          | Description                            | Type      | Default                                       | Required |
| ----------------- | -------------------------------------- | --------- | --------------------------------------------- | -------- |
| `APP_TYPE`        | Application type identifier            | `string`  | `api`                                         | Yes      |
| `PORT`            | HTTP port for the API server           | `number`  | `3100`                                        | Yes      |
| `API_HOST`        | Address the API binds (unset: all)     | `string`  | _(every interface)_                           | No       |
| `HTTP_DEBUG`      | Enable verbose HTTP request logging    | `boolean` | `false`                                       | No       |
| `WEB_URL`         | Full URL of the web application        | `string`  | `http://localhost:3000`                       | Yes      |
| `ALLOWED_ORIGINS` | CORS allowed origins (comma-separated) | `string`  | `http://localhost:3000,http://localhost:3001` | Yes      |

The API and MCP HTTP servers also read two optional keep-alive settings (see [Keep-alive behind the ingress](./devops/kubernetes.md#keep-alive-behind-the-ingress)):

| Variable                     | Description                                                                            | Type     | Default | Required |
| ---------------------------- | -------------------------------------------------------------------------------------- | -------- | ------- | -------- |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | Idle-socket timeout; keep it above the proxy's upstream keep-alive (60 s). 1 to 600000 | `number` | `65000` | No       |
| `HTTP_HEADERS_TIMEOUT_MS`    | Header read timeout; must be greater than the keep-alive timeout. 1 to 600000          | `number` | `66000` | No       |

An invalid value is ignored with a startup warning and the default is used. The web image sets `KEEP_ALIVE_TIMEOUT=65000` for the same reason (read by the Next.js standalone server).

## Platform Secrets (API)

| Variable                       | Description                                                                 | Type                   | Default                  | Required      |
| ------------------------------ | --------------------------------------------------------------------------- | ---------------------- | ------------------------ | ------------- |
| `PLATFORM_ENCRYPTION_KEY`      | 32-byte hex key for per-Work `PLATFORM_SYNC_SECRET` / `WEBHOOK_SECRET` data | `hex string`, 64 chars | --                       | Yes           |
| `PLUGIN_SECRET_ENCRYPTION_KEY` | 32-byte hex key for the plugin keys and tokens people save                  | `hex string`, 64 chars | -- (saved in plain text) | In production |

Keep a copy of both in your secret store, apart from the database backups: without the old value, what they encrypted cannot be read again. See [Backup and Restore](./runbooks/BACKUP_AND_RESTORE.md).

Generate with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Core Configuration (Web)

| Variable               | Description                               | Type     | Default                 | Required |
| ---------------------- | ----------------------------------------- | -------- | ----------------------- | -------- |
| `APP_NAME`             | Application name (fallback for site name) | `string` | `Ever Works`            | No       |
| `NEXT_PUBLIC_APP_NAME` | Public application name                   | `string` | `Ever Works`            | No       |
| `NEXT_PUBLIC_WEB_URL`  | Public, browser-facing web app URL        | `string` | `http://localhost:3000` | Yes      |
| `API_URL`              | Backend API URL (server-side)             | `string` | `http://localhost:3100` | Yes      |

Route handlers that redirect to an absolute URL, such as the GitHub App setup and callback routes, build it on `NEXT_PUBLIC_WEB_URL` (falling back to `WEB_URL`), never on the address the web server listens on. Inside a container that address is the pod's own hostname, which a browser cannot resolve.

---

## Authentication -- Sessions

| Variable                     | Description                                                                                          | Type      | Default               | Required |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | --------- | --------------------- | -------- |
| `AUTH_SECRET`                | Auth secret of the API; it stops at start without it. At least 32 characters                         | `string`  | --                    | **Yes**  |
| `AUTH_URL`                   | Public address of the API's auth routes. Unset: `http://localhost:${PORT}/api/internal/auth-runtime` | `string`  | local API             | No       |
| `REQUIRE_EMAIL_VERIFICATION` | `false` lets people sign in before they confirm their address                                        | `boolean` | `true`                | No       |
| `MAGIC_LINK_ENABLED`         | `true` offers sign-in by email link                                                                  | `boolean` | `false`               | No       |
| `BCRYPT_COST`                | Cost of password hashing; values below 10 are raised to 10                                           | `number`  | `12`                  | No       |
| `LOGIN_LOCKOUT_THRESHOLD`    | Wrong passwords in a row before the account is locked                                                | `number`  | `5`                   | No       |
| `LOGIN_LOCKOUT_DURATION_MS`  | How long the lock lasts                                                                              | `number`  | `900000` (15 minutes) | No       |

A session lasts 7 days; this is not a setting. `JWT_SECRET` and the other `JWT_*` variables of earlier versions are no longer read. See [Authentication](./api/authentication.md).

## Authentication -- OAuth Providers

### GitHub OAuth

| Variable           | Description                            | Type     | Default                                | Required |
| ------------------ | -------------------------------------- | -------- | -------------------------------------- | -------- |
| `GH_CLIENT_ID`     | GitHub OAuth application Client ID     | `string` | --                                     | No       |
| `GH_CLIENT_SECRET` | GitHub OAuth application Client Secret | `string` | --                                     | No       |
| `GH_CALLBACK_URL`  | GitHub OAuth callback URL              | `string` | `${WEB_URL}/api/oauth/github/callback` | No       |

### GitHub App

The platform GitHub App is configured on the API with `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_SLUG`, `GITHUB_APP_SETUP_URL` and `GITHUB_APP_CALLBACK_URL`. The [Connect Integrations guide](./guides/connect-integrations.md#2-github) has the table.

Check results drive the [CI fix loop](./features/ci-auto-resume.md#what-refuses-to-resume) only when they come from `github-actions` or from a GitHub App whose slug is listed in `GITHUB_TRUSTED_CHECK_APPS` (comma-separated, for example `my-ci-app,other-ci-app`). `github-actions` is always trusted.

Give the App the account permission **"Email addresses: read"**. With it, the setup callback reads the user's verified email addresses for account linking. Without it, the callback still completes: it uses the public profile email, treats that email as unverified, and logs a warning.

For Actions runners on computers, also give it the repository permission **"Administration: Read and write"** and the organization permission **"Self-hosted runners: Read and write"** (the hosted App asks for both by default; see [Permissions the GitHub App needs](./features/fleet-actions-runners.md#permissions-the-github-app-needs)).

Also give it the organization permission **"Members: read"**. The setup callback uses it to confirm that whoever links an organization installation is an active admin of that organization. Without it, an organization installation can only be linked by the installer named in GitHub's installation webhook. See [Who can link an installation](./guides/connect-integrations.md#who-can-link-an-installation).

### Service GitHub App

The platform also makes GitHub calls of its own: it creates and syncs the repositories of Works kept in Ever Works Git, and it reads the Agent, skill, Organization and blueprint catalogs. By default those calls use personal access tokens, and a personal token shares one limit of 5,000 calls an hour with everything else its owner does on GitHub. With the service GitHub App they use the App's installation tokens, which have a limit of their own per organization.

| Variable                                        | Description                                                                                                                                          | Type     | Default   | Required |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------- | -------- |
| `EVER_WORKS_SERVICE_GITHUB_APP_ID`              | App ID of the service GitHub App                                                                                                                     | `string` | --        | No       |
| `EVER_WORKS_SERVICE_GITHUB_APP_PRIVATE_KEY`     | Its private key (PEM). Real line breaks and `\n` both work                                                                                           | `string` | --        | No       |
| `EVER_WORKS_SERVICE_GITHUB_APP_ADMIN_WORK_ORGS` | Organizations, separated by commas, where the Works of platform administrators use the App too, instead of the administrator's own GitHub connection | `string` | -- (none) | No       |

The [service GitHub App runbook](./runbooks/SERVICE_GITHUB_APP.md) has the steps: creating the App, its permissions, where to install it, how to check it and how to switch it off.

Set them on the API and on the Trigger.dev worker. The service App is separate from the GitHub App above, which people install on their own accounts; a customer's own connection is never replaced by it.

The platform finds the App's installation on each organization by itself. It keeps a token until ten minutes before it expires and shares it between the API and the workers through the cache, encrypted with `PLUGIN_SECRET_ENCRYPTION_KEY`; without that key each process requests its own.

The personal tokens stay in use as before when:

- the App is not configured;
- the App is not installed on the organization, or its installation is suspended;
- GitHub refuses a token or does not answer;
- the call acts as a user, such as listing that user's organizations;
- the call spans two organizations, because a token reaches one. Creating a repository from a template in another organization is the common case.

The second and third cases log one warning per organization with the reason. Keep the personal tokens set for this.

### Google OAuth

| Variable               | Description                | Type     | Default                                | Required |
| ---------------------- | -------------------------- | -------- | -------------------------------------- | -------- |
| `GOOGLE_CLIENT_ID`     | Google OAuth Client ID     | `string` | --                                     | No       |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret | `string` | --                                     | No       |
| `GOOGLE_CALLBACK_URL`  | Google OAuth callback URL  | `string` | `${WEB_URL}/api/oauth/google/callback` | No       |

### Facebook and LinkedIn OAuth

Each provider is offered on the sign-in page once both its client ID and its secret are set.

| Variable                 | Description                 | Type     | Default                                  | Required |
| ------------------------ | --------------------------- | -------- | ---------------------------------------- | -------- |
| `FACEBOOK_CLIENT_ID`     | Facebook app ID             | `string` | --                                       | No       |
| `FACEBOOK_CLIENT_SECRET` | Facebook app secret         | `string` | --                                       | No       |
| `FACEBOOK_CALLBACK_URL`  | Facebook OAuth callback URL | `string` | `${WEB_URL}/api/oauth/facebook/callback` | No       |
| `LINKEDIN_CLIENT_ID`     | LinkedIn app client ID      | `string` | --                                       | No       |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn app client secret  | `string` | --                                       | No       |
| `LINKEDIN_CALLBACK_URL`  | LinkedIn OAuth callback URL | `string` | `${WEB_URL}/api/oauth/linkedin/callback` | No       |

## Authentication -- Web (Cookies/Session)

| Variable                | Description                                                               | Type     | Default               | Required |
| ----------------------- | ------------------------------------------------------------------------- | -------- | --------------------- | -------- |
| `COOKIE_SECRET`         | Secret for encrypting session cookies                                     | `string` | `AUTH_SECRET`         | No       |
| `AUTH_SECRET`           | Used for the cookie when `COOKIE_SECRET` is empty; at least 32 characters | `string` | --                    | **Yes**  |
| `REDIRECT_SEARCH_PARAM` | Query parameter key for redirects                                         | `string` | `redirect_uri`        | No       |
| `ALLOWED_REDIRECT_URLS` | Allowed redirect hosts (comma-separated)                                  | `string` | `localhost,127.0.0.1` | No       |

---

## Database

### Database Type Selection

| Variable               | Description                                                                                                  | Type                                                                            | Default                   | Required           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------- | ------------------ |
| `DATABASE_TYPE`        | Database engine. Any other value starts an in-memory SQLite database                                         | `better-sqlite3` \| `sqlite` \| `sqlite3` \| `postgres` \| `mysql` \| `mariadb` | `better-sqlite3` (SQLite) | No                 |
| `DATABASE_AUTOMIGRATE` | Create and update the tables at start. An empty database needs `true`, and a database made this way keeps it | `boolean`                                                                       | `false`                   | For a new database |
| `RUN_MIGRATIONS`       | Run the pending migrations at start. Ignored while `DATABASE_AUTOMIGRATE` is on                              | `boolean`                                                                       | `true` (`false` in tests) | No                 |

### SQLite Configuration

Used when `DATABASE_TYPE=sqlite`:

| Variable             | Description                                                                         | Type      | Default                                     | Required |
| -------------------- | ----------------------------------------------------------------------------------- | --------- | ------------------------------------------- | -------- |
| `DATABASE_PATH`      | File path for SQLite database                                                       | `string`  | `ever-works-api.db` in the temporary folder | No       |
| `DATABASE_IN_MEMORY` | Keep the database in memory when `DATABASE_PATH` is empty; it is lost at every stop | `boolean` | `false`                                     | No       |

### PostgreSQL Configuration

Used when `DATABASE_TYPE=postgres`:

| Variable            | Description                                       | Type     | Default      | Required |
| ------------------- | ------------------------------------------------- | -------- | ------------ | -------- |
| `DATABASE_HOST`     | PostgreSQL server hostname                        | `string` | `localhost`  | Yes      |
| `DATABASE_PORT`     | PostgreSQL server port                            | `number` | `5432`       | No       |
| `DATABASE_USERNAME` | PostgreSQL username                               | `string` | `postgres`   | Yes      |
| `DATABASE_PASSWORD` | PostgreSQL password                               | `string` | --           | Yes      |
| `DATABASE_NAME`     | Database name                                     | `string` | `ever_works` | Yes      |
| `DATABASE_URL`      | Full connection URL (overrides individual fields) | `string` | --           | No       |

### MySQL / MariaDB Configuration

Used when `DATABASE_TYPE=mysql`:

| Variable            | Description                                       | Type     | Default      | Required |
| ------------------- | ------------------------------------------------- | -------- | ------------ | -------- |
| `DATABASE_HOST`     | MySQL server hostname                             | `string` | `localhost`  | Yes      |
| `DATABASE_PORT`     | MySQL server port                                 | `number` | `3306`       | No       |
| `DATABASE_USERNAME` | MySQL username                                    | `string` | `root`       | Yes      |
| `DATABASE_PASSWORD` | MySQL password                                    | `string` | --           | Yes      |
| `DATABASE_NAME`     | Database name                                     | `string` | `ever_works` | Yes      |
| `DATABASE_URL`      | Full connection URL (overrides individual fields) | `string` | --           | No       |

### Common Database Options

| Variable            | Description                             | Type      | Default | Required |
| ------------------- | --------------------------------------- | --------- | ------- | -------- |
| `DATABASE_LOGGING`  | Enable SQL query logging                | `boolean` | `false` | No       |
| `DATABASE_SSL_MODE` | Enable SSL/TLS for database connections | `boolean` | `false` | No       |
| `DATABASE_CA_CERT`  | CA certificate for SSL connections      | `string`  | --      | No       |

### Uploads and Redis

| Variable              | Description                                                                              | Type     | Default                                      | Required |
| --------------------- | ---------------------------------------------------------------------------------------- | -------- | -------------------------------------------- | -------- |
| `STORAGE_BACKEND`     | Where uploaded files go: `local-fs`, `aws-s3`, `minio` or `github-storage`               | `string` | `local-fs`                                   | No       |
| `UPLOADS_DIR`         | Folder for `local-fs`. The default is lost when a container is replaced                  | `string` | `ever-works-uploads` in the temporary folder | No       |
| `UPLOADS_MAX_BYTES`   | Largest upload                                                                           | `number` | `5242880` (5 MB)                             | No       |
| `THROTTLER_REDIS_URL` | Redis for the rate limits, shared by every API replica. Unset: each replica counts alone | `string` | --                                           | No       |

See [Storage Backends](./features/storage-backends.md).

---

## Email / Mailer

| Variable          | Description            | Type                         | Default                        | Required |
| ----------------- | ---------------------- | ---------------------------- | ------------------------------ | -------- |
| `MAILER_PROVIDER` | Mail provider          | `smtp` \| `none` \| `resend` | `none`                         | No       |
| `EMAIL_FROM`      | Default sender address | `string`                     | `Ever Works <ever@ever.works>` | No       |

### SMTP Configuration

Used when `MAILER_PROVIDER=smtp`:

| Variable                   | Description                                                                              | Type      | Default     | Required |
| -------------------------- | ---------------------------------------------------------------------------------------- | --------- | ----------- | -------- |
| `SMTP_HOST`                | SMTP server hostname                                                                     | `string`  | `127.0.0.1` | Yes      |
| `SMTP_PORT`                | SMTP server port                                                                         | `number`  | `587`       | Yes      |
| `SMTP_USER`                | SMTP username / email                                                                    | `string`  | --          | Yes      |
| `SMTP_PASSWORD`            | SMTP password                                                                            | `string`  | --          | Yes      |
| `SMTP_SECURE`              | Use TLS for SMTP connection                                                              | `boolean` | `false`     | No       |
| `SMTP_IGNORE_TLS`          | Ignore TLS (insecure, dev only)                                                          | `boolean` | `false`     | No       |
| `SMTP_REJECT_UNAUTHORIZED` | `false` accepts a relay whose certificate does not check out, such as a local test relay | `boolean` | `true`      | No       |

### Resend Configuration

Used when `MAILER_PROVIDER=resend`:

| Variable            | Description               | Type     | Default | Required |
| ------------------- | ------------------------- | -------- | ------- | -------- |
| `RESEND_APIKEY`     | Resend API key            | `string` | --      | Yes      |
| `RESEND_EMAIL_FROM` | Sender address for Resend | `string` | --      | No       |

---

## Subscriptions & Billing

| Variable                     | Description                    | Type      | Default | Required                   |
| ---------------------------- | ------------------------------ | --------- | ------- | -------------------------- |
| `SUBSCRIPTIONS_ENABLED`      | Enable the subscription system | `boolean` | `false` | No                         |
| `BILLING_DEFAULT_CURRENCY`   | Default billing currency       | `string`  | `usd`   | No                         |
| `SUBSCRIPTIONS_DEFAULT_PLAN` | Default plan for new users     | `string`  | `free`  | No                         |
| `STRIPE_SECRET_KEY`          | Stripe API secret key          | `string`  | --      | When subscriptions enabled |
| `STRIPE_WEBHOOK_SECRET`      | Stripe webhook signing secret  | `string`  | --      | When subscriptions enabled |

---

## Work Generation

| Variable                   | Description                                     | Type     | Default | Required |
| -------------------------- | ----------------------------------------------- | -------- | ------- | -------- |
| `WORK_STALE_TIMEOUT_HOURS` | Timeout before a stale generation is cleaned up | `number` | `2`     | No       |

## Scheduled Work Updates

| Variable                                      | Description                                | Type      | Default | Required |
| --------------------------------------------- | ------------------------------------------ | --------- | ------- | -------- |
| `SCHEDULED_UPDATES_ENABLED`                   | Enable automatic work updates              | `boolean` | `true`  | No       |
| `SCHEDULED_UPDATES_DISPATCH_INTERVAL_MINUTES` | Interval between update dispatch cycles    | `number`  | `5`     | No       |
| `SCHEDULED_UPDATES_MAX_BATCH`                 | Maximum works per update batch             | `number`  | `25`    | No       |
| `SCHEDULED_UPDATES_MAX_FAILURE_BEFORE_PAUSE`  | Failures before pausing updates for a work | `number`  | `3`     | No       |
| `PAY_PER_USE_PRICE_USD`                       | Price per on-demand work update            | `number`  | `5`     | No       |

## Community PR Processing

Read by the [Community PR Processing](./features/community-pr-processing.md) job.

| Variable                     | Description                                                                                                     | Type      | Default | Required |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- | --------- | ------- | -------- |
| `COMMUNITY_PR_AUTO_APPLY`    | `true` lets the job apply PRs on Works that turned the feature on; any other value leaves them for a maintainer | `boolean` | `false` | No       |
| `COMMUNITY_PR_VERIFIED_ORGS` | GitHub organization logins, separated by commas, whose members' PRs are applied. Unset: any author              | `string`  | --      | No       |

## Website Template

| Variable                               | Description                                                                                                                                         | Type      | Default | Required |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------- | -------- |
| `WEBSITE_TEMPLATE_AUTO_UPDATE_ENABLED` | Enable automatic template updates                                                                                                                   | `boolean` | `true`  | No       |
| `WEBSITE_TEMPLATE_BETA_BRANCH`         | Git branch for beta template updates                                                                                                                | `string`  | `stage` | No       |
| `SITE_REDEPLOY_AFTER_TEMPLATE_SYNC`    | `true`: redeploy every managed (server-side k8s) site after a template update; otherwise only the Works that turned it on. Paced, one per 3 minutes | `boolean` | `false` | No       |

---

## Trigger.dev (Background Jobs)

| Variable                   | Description                                   | Type                                                                                          | Default                   | Required     |
| -------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------- | ------------ |
| `TRIGGER_ENABLED`          | Enable Trigger.dev integration                | `boolean`                                                                                     | `false`                   | No           |
| `TRIGGER_SECRET_KEY`       | Trigger.dev API secret key                    | `string`                                                                                      | --                        | When enabled |
| `TRIGGER_API_URL`          | Trigger.dev API endpoint                      | `string`                                                                                      | `https://api.trigger.dev` | No           |
| `TRIGGER_INTERNAL_SECRET`  | Shared secret for internal trigger callbacks  | `string`                                                                                      | --                        | When enabled |
| `TRIGGER_MACHINE`          | Worker machine size                           | `micro` \| `small-1x` \| `small-2x` \| `medium-1x` \| `medium-2x` \| `large-1x` \| `large-2x` | --                        | No           |
| `TRIGGER_INTERNAL_API_URL` | Internal callback URL for Trigger.dev workers | `string`                                                                                      | --                        | No           |

---

## App Works (preview)

[App Works](./features/app-works.md) run an existing GitHub repository as a Work. They are a preview, and every
switch below is off unless it is set to exactly `true`.

| Variable                                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                         | Type      | Default                                   | Required                 |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------- | ------------------------ |
| `EVER_WORKS_APP_WORKS_ENABLED`                | Turns App Works on. Off, the API refuses to inspect a repository for, or create, an App Work. The web app reads its own copy only when it has no PostHog key; otherwise the `works-app` flag decides. The Trigger.dev worker reads its own copy too, from its environment-variable store: without it there, the scheduled `app-health-poll` and `app-build-sweep` tasks skip every tick (`app_works_disabled`, `appWorksDisabled`). | `boolean` | `false`                                   | No                       |
| `APP_WORKS_CLOUD_PUSH_ENABLED`                | Lets a cloud (API-side) agent run push an App Work branch and open its pull request, after the change guard has judged the exact commit. Off, only Fleet runs publish App Work changes. Read at API start.                                                                                                                                                                                                                          | `boolean` | `false`                                   | No                       |
| `APP_UPSTREAM_WORKFLOW_CHANGES_ALLOWED_WORKS` | Comma-separated App Work ids whose upstream sync may bring in `.github/workflows/**` / `.github/actions/**` changes without being held. Empty, every such sync is held (`held_for_workflow_review`) and moves nothing. No wildcard. Read by the process that runs the sync (the Trigger.dev worker and the API).                                                                                                                    | `string`  | -- (none)                                 | No                       |
| `EVER_WORKS_APPS_DOMAIN`                      | A dedicated apex for App Works' managed subdomains. It may not equal, sit under, or be a parent of the platform domain or the API and web hosts; an unusable value turns the managed subdomain off.                                                                                                                                                                                                                                 | `string`  | The platform domain (`EVER_WORKS_DOMAIN`) | No                       |
| `EVER_WORKS_APPS_CLUSTER_WORKER_ISOLATED`     | Production only: the operator's statement that the worker running App cluster jobs has no route to internal networks. Without it, every App deploy request answers `422 worker_not_isolated`.                                                                                                                                                                                                                                       | `boolean` | `false`                                   | In production, to deploy |
| `EVER_WORKS_APPS_CATALOG_TOKEN`               | GitHub token for reading App Blueprint repositories under `ever-works`, used when the Ever Works GitHub App is not installed there. Falls back to `GITHUB_TOKEN`.                                                                                                                                                                                                                                                                   | `string`  | --                                        | No                       |

The web app also evaluates the PostHog flag `works-app` for the dashboard's App chip. Unlike the other `works-<kind>`
flags it fails **closed**: a missing flag, an error or a timeout hides the chip.

## App Launcher

The [App Launcher](./features/app-launcher.md) is off by default on every installation.

| Variable                              | Description                                                                                                  | Type                                 | Default                | Required |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------ | ---------------------- | -------- |
| `EVER_WORKS_APP_LAUNCHER_ENABLED`     | Turns the launcher on. Off, every launcher route answers `404`. Read per request, so no new image is needed. | `boolean`                            | `false`                | No       |
| `EVER_WORKS_PLATFORM_CATALOG_REPO`    | The repository the launcher reads Ever apps from. Must match `^ever-works/[a-z0-9-]+$`.                      | `string`                             | `ever-works/platforms` | No       |
| `EVER_WORKS_PLATFORM_CATALOG_REF`     | The branch, tag or 40-character commit SHA read from that repository.                                        | `string`                             | `main`                 | No       |
| `EVER_WORKS_PLATFORM_CATALOG_ENV`     | Whose addresses the tiles use. Set it per deployment, or a stage installation shows production addresses.    | `production` \| `stage` \| `develop` | `production`           | No       |
| `EVER_WORKS_PLATFORM_CATALOG_SELF_ID` | The catalog entry marked as the app you are in.                                                              | `string`                             | `ever-works`           | No       |
| `EVER_WORKS_APP_LAUNCHER_ORIGINS`     | Origins another Ever app may read a person's launcher list from, with a delegated token.                     | `string`                             | --                     | No       |
| `EVER_ID_TRUSTED_CLIENT_IDS`          | The Ever ID client ids a delegated token must have been issued to. Optional to read; required to write.      | `string`                             | --                     | No       |

Where the web app has PostHog configured, the launcher also needs the `app-launcher` flag to resolve to `true` for the
person; without PostHog, `EVER_WORKS_APP_LAUNCHER_ENABLED` alone decides.

`EVER_WORKS_APP_LAUNCHER_ORIGINS` takes exact `https://` origins, comma-separated, at most 50: a delegated read from
any other origin, or from none, is refused (`403`), and an invalid entry stops a production API from starting.
`EVER_ID_TRUSTED_CLIENT_IDS` takes at most 5 client ids; unset, any client whose token verifies may read. A delegated
token that creates or deploys an App for a person (`EVER_CONNECT_APPS_WRITE_ENABLED`, off by default; see
[Connecting Ever Works to Ever Platform](./ever-platform/connection.md#creating-and-deploying-an-app-for-a-person))
**requires** the list: with that switch on and the list unset or empty the routes stay off (`404`) and the API logs an
error at its start, and a token that names no app, or an app that is not listed, is refused.
`EVER_CONNECT_APPS_REPOSITORY_ENABLED` (off by default, nothing without the switch above) lets that app also create an
App from a repository the person names (`repository_url`), not only from a Blueprint of the Apps catalog.

`EVER_CONNECT_BLUEPRINT_HANDOFF_ENABLED` (off by default) is set on the API and on the web app: on the web app it reads
the address a marketplace install sends a person to; on the API it keeps the install that a create request names, for an
App made from a Blueprint in the Organization linked to the install's Ever organization (see
[An App installed from the marketplace](./ever-platform/connection.md#an-app-installed-from-the-marketplace)).

`EVER_ID_START_ROUTE_ENABLED` (off by default) is set on the web app only: with it on, `GET /api/auth/ever-id/start`
begins Sign in with Ever ID at once, so that a link from another Ever app lands a person in the sign-in instead of on
the sign-in page; off, the address answers `404` (see
[A link that starts the sign-in](./ever-platform/connection.md#a-link-that-starts-the-sign-in)).

---

## Anonymous Accounts (start without sign-up)

A visitor can start a Work before signing up. Their temporary account expires unless they save it, and a nightly task
removes expired accounts. See the [zero-friction flow runbook](./runbooks/EVER_WORKS_ZERO_FRICTION_FLOW.md) (Stage 8).

| Variable                              | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Type                         | Default | Required |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------- | -------- |
| `ANONYMOUS_USER_TTL_DAYS`             | Days a temporary account lives before the nightly task removes it. Zero, negative or not a number means the default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `number`                     | `3`     | No       |
| `ANONYMOUS_USER_REPO_CLEANUP_ENABLED` | What happens to the Works of an expired account. Off: the account and its Works' rows go, and their repositories, sites and DNS records stay. `true`: each Work first goes through the normal Work delete path (site and DNS record go), with its data repository only when the platform created it in `EVER_WORKS_CUSTOMERS_GITHUB_ORG` and GitHub still answers the id recorded at creation. A Work that was shared, claimed or handed over is never touched; website repositories always stay. `dry-run`: logs what `true` would delete and deletes nothing. Any other value is off. Read by the API. | `true` \| `dry-run` \| unset | off     | No       |

---

## Anonymous Usage Statistics

Off by default: nothing is sent unless you set `EVER_STATS_ENABLED=true`. Once on, one small, signed report a day (plus one for the closed month on days 1–3 of a month) with counts, monthly totals and feature switches only — never a name, an address, a URL or any content. See [Anonymous usage statistics](./ever-platform/anonymous-statistics.md) for exactly what is sent and how to verify it.

| Variable                     | Description                                                                                    | Type     | Default                 | Required |
| ---------------------------- | ---------------------------------------------------------------------------------------------- | -------- | ----------------------- | -------- |
| `EVER_STATS_ENABLED`         | `true` switches the module on; unset, empty, `false` or any other value keeps it off entirely  | `string` | off                     | No       |
| `EVER_STATS_API_URL`         | Base URL of the statistics endpoint (`https`; `http` only for a private or local host)         | `string` | `EVER_PLATFORM_API_URL` | No       |
| `EVER_PLATFORM_API_URL`      | Ever Platform base URL                                                                         | `string` | `https://api.ever.co`   | No       |
| `EVER_STATS_COUNTRY`         | The country you declare (ISO 3166-1 alpha-2); unset sends `ZZ`                                 | `string` | --                      | No       |
| `EVER_INSTALL_SOURCE`        | `self-hosted`, `cloud`, `ever.sh`, `works_app`, `desktop` or `partner:<slug>` — never inferred | `string` | `self-hosted`           | No       |
| `EVER_STATS_SEND_INTERVAL_S` | Seconds between reports; below 3600 only in tests                                              | `number` | `86400`                 | No       |
| `EVER_WORKS_STATS_SINK`      | The `stats-sink` plugin that delivers reports                                                  | `string` | `ever-stats-sink`       | No       |

Set `EVER_STATS_ENABLED=true` (or `false`) where the API reads its settings: `.env.compose` with the Docker Compose
files (a `.env` next to them never reaches the containers), `apps/api/.env` when you run the API from source, or the
container / pod environment. A value already in the environment wins over the `.env` file.

Once statistics are on, the operator can also switch them off in **Settings → Ever Platform** without a restart.

---

## Public Statistics

Off by default: unless you set `EVER_PUBLIC_STATS_ENABLED=true`, the route `GET /api/public/stats` answers 404. Once on,
it answers anyone, with no authentication, how many Agents exist and are running and how many runs are running, have
started and have finished — counts only, never a name, an id or any content. Nothing is sent anywhere. See
[Public statistics API](./api/public-stats.md).

| Variable                                 | Description                                                                                                                                                                                         | Type     | Default | Required |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------- | -------- |
| `EVER_PUBLIC_STATS_ENABLED`              | `true` switches the route on; unset, empty, `false` or any other value keeps it off (404)                                                                                                           | `string` | off     | No       |
| `EVER_PUBLIC_STATS_OWN_ORGANIZATION_IDS` | Comma-separated Organization ids (UUIDs, at most 50) counted a second time under `own` in the response. Empty: the response has no `own` key. An id that is not a UUID is ignored. Read by the API. | `string` | --      | No       |

Both are read once, when the API starts. Set them where the API reads its settings: `.env.compose` with the Docker
Compose files, `apps/api/.env` when you run the API from source, or the container / pod environment.

---

## CRM Integration (Twenty CRM)

| Variable                    | Description                                  | Type     | Default                  | Required       |
| --------------------------- | -------------------------------------------- | -------- | ------------------------ | -------------- |
| `TWENTY_CRM_BASE_URL`       | Twenty CRM API base URL                      | `string` | `https://api.twenty.com` | No             |
| `TWENTY_CRM_API_KEY`        | Twenty CRM API key                           | `string` | --                       | When using CRM |
| `TWENTY_CRM_WORKSPACE_ID`   | Twenty CRM workspace identifier              | `string` | --                       | When using CRM |
| `TWENTY_CRM_MAX_RETRIES`    | Maximum retry attempts for failed requests   | `number` | `3`                      | No             |
| `TWENTY_CRM_RETRY_DELAY_MS` | Initial delay between retries (milliseconds) | `number` | `1000`                   | No             |
| `TWENTY_CRM_TIMEOUT_MS`     | Request timeout (milliseconds)               | `number` | `30000`                  | No             |

---

## Plugins

### GitHub Plugin

Separate from the GitHub OAuth configuration above -- used for work Git operations:

| Variable                                     | Description                                                                              | Type      | Default | Required |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- | --------- | ------- | -------- |
| `PLUGIN_GITHUB_CLIENT_ID`                    | GitHub OAuth App ID for plugin operations                                                | `string`  | --      | No       |
| `PLUGIN_GITHUB_CLIENT_SECRET`                | GitHub OAuth App Secret for plugin operations                                            | `string`  | --      | No       |
| `GITHUB_REVOKE_REPLACED_READ_PACKAGES_TOKEN` | `true`: revoke on GitHub the read-packages token a member's Connect replaces (see below) | `boolean` | `false` | No       |

Callback URL: `{WEB_URL}/api/oauth/github/callback/plugins`

`GITHUB_REVOKE_REPLACED_READ_PACKAGES_TOKEN`: when a member clicks Connect again for the GitHub plugin's read-packages token, the new token replaces their stored one. With `true` (any case), the old token is then revoked on GitHub (`DELETE /applications/{client_id}/token`, with the OAuth app credentials above), unless another stored record still holds it; a failed revoke never fails the Connect. Anything else, including unset, keeps the old token valid and logs that at debug level. It is off by default because a deploy copies the token into each k8s site's image-pull Secret (and the website repository's `REGISTRY_*` secrets), and the old token stays there until that site redeploys: revoked at reconnect, the site's next pull of a private image (a pod moved to another node, a restart of an image not pinned to a digest) fails until that redeploy.

### Tavily Plugin (Search)

| Variable                | Description           | Type     | Default | Required |
| ----------------------- | --------------------- | -------- | ------- | -------- |
| `PLUGIN_TAVILY_API_KEY` | Tavily search API key | `string` | --      | No       |

### Gotenberg Plugin (Screenshot, default)

| Variable                          | Description                                                                              | Type     | Default                   | Required |
| --------------------------------- | ---------------------------------------------------------------------------------------- | -------- | ------------------------- | -------- |
| `PLUGIN_GOTENBERG_BASE_URL`       | URL of the self-hosted Gotenberg server; without it items get no screenshot              | `string` | --                        | No       |
| `PLUGIN_GOTENBERG_USERNAME`       | Basic-auth username of the server                                                        | `string` | `gotenberg`               | No       |
| `PLUGIN_GOTENBERG_TOKEN`          | Basic-auth password of the server                                                        | `string` | --                        | No       |
| `SCREENSHOT_IMAGE_BASE_URL`       | Public origin of the API; captured images get signed URLs under `/api/screenshot/image/` | `string` | --                        | No       |
| `SCREENSHOT_IMAGE_SIGNING_SECRET` | HMAC secret of those URLs                                                                | `string` | `PLATFORM_ENCRYPTION_KEY` | No       |

### ScreenshotOne Plugin (optional, paid)

| Variable                          | Description                  | Type     | Default | Required |
| --------------------------------- | ---------------------------- | -------- | ------- | -------- |
| `PLUGIN_SCREENSHOTONE_ACCESS_KEY` | ScreenshotOne API access key | `string` | --      | No       |
| `PLUGIN_SCREENSHOTONE_SECRET_KEY` | ScreenshotOne API secret key | `string` | --      | No       |

### OpenRouter Plugin (AI Provider)

| Variable                                   | Description                                                                                                                                              | Type      | Default              | Required |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------- | -------- |
| `PLUGIN_OPENROUTER_API_KEY`                | OpenRouter API key                                                                                                                                       | `string`  | --                   | No       |
| `PLUGIN_OPENROUTER_DEFAULT_MODEL`          | Default model for general use                                                                                                                            | `string`  | `openai/gpt-6.1-sol` | No       |
| `PLUGIN_OPENROUTER_SIMPLE_MODEL`           | Model for simple/fast tasks                                                                                                                              | `string`  | `openai/gpt-6-luna`  | No       |
| `PLUGIN_OPENROUTER_MEDIUM_MODEL`           | Model for medium complexity tasks                                                                                                                        | `string`  | `openai/gpt-6.1-sol` | No       |
| `PLUGIN_OPENROUTER_COMPLEX_MODEL`          | Model for complex generation tasks                                                                                                                       | `string`  | `openai/gpt-6-astra` | No       |
| `PLUGIN_OPENROUTER_RETIRED_MODEL_FALLBACK` | When OpenRouter answers that a configured model no longer exists, retry the call once on the built-in default model for that tier (`false` turns it off) | `boolean` | `true`               | No       |

---

## Web -- Site & SEO Configuration

These variables control branding and metadata for the web dashboard. All are optional with sensible defaults.

| Variable                       | Description                     | Type     | Default                   |
| ------------------------------ | ------------------------------- | -------- | ------------------------- |
| `NEXT_PUBLIC_SITE_NAME`        | Site display name               | `string` | Uses `APP_NAME`           |
| `NEXT_PUBLIC_SITE_TITLE`       | HTML title / SEO title          | `string` | Uses `APP_NAME`           |
| `NEXT_PUBLIC_SITE_DESCRIPTION` | Meta description                | `string` | `Build Works with AI`     |
| `NEXT_PUBLIC_SITE_KEYWORDS`    | Meta keywords (comma-separated) | `string` | `Ever Works,Works,AI,...` |
| `NEXT_PUBLIC_SITE_AUTHOR`      | Site author metadata            | `string` | Uses `APP_NAME`           |
| `NEXT_PUBLIC_SITE_IMAGE`       | Default Open Graph image path   | `string` | `/logo-light.png`         |

## Web -- Logo & Favicon

| Variable                    | Description            | Type     | Default               |
| --------------------------- | ---------------------- | -------- | --------------------- |
| `NEXT_PUBLIC_LOGO_LIGHT`    | Logo for light mode    | `string` | `/logo-light.png`     |
| `NEXT_PUBLIC_LOGO_DARK`     | Logo for dark mode     | `string` | `/logo-ever-work.png` |
| `NEXT_PUBLIC_FAVICON_LIGHT` | Favicon for light mode | `string` | `/favicon-light.png`  |
| `NEXT_PUBLIC_FAVICON_DARK`  | Favicon for dark mode  | `string` | `/favicon-dark.png`   |

## Web -- Social Media / Twitter Cards

| Variable                          | Description              | Type                               | Default               |
| --------------------------------- | ------------------------ | ---------------------------------- | --------------------- |
| `NEXT_PUBLIC_TWITTER_CARD`        | Twitter card type        | `summary` \| `summary_large_image` | `summary_large_image` |
| `NEXT_PUBLIC_TWITTER_TITLE`       | Twitter card title       | `string`                           | Uses `APP_NAME`       |
| `NEXT_PUBLIC_TWITTER_DESCRIPTION` | Twitter card description | `string`                           | Uses site description |

## Web -- Internationalization (i18n)

| Variable                     | Description    | Type     | Default |
| ---------------------------- | -------------- | -------- | ------- |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | Default locale | `string` | `en`    |

The 21 languages are fixed in `apps/web/src/lib/constants.ts`: en, ar, bg, de, es, fr, he, hi, id, it, ja, ko, nl, pl, pt, ru, th, tr, uk, vi, zh.

## Web -- Application Settings

| Variable                      | Description                 | Type                     | Default                       |
| ----------------------------- | --------------------------- | ------------------------ | ----------------------------- |
| `NEXT_PUBLIC_WORK_LIST_LIMIT` | Works per page (pagination) | `number`                 | `6`                           |
| `NEXT_BUILD_OUTPUT`           | Next.js build output mode   | `standalone` \| `export` | -- (default Next.js behavior) |

---

## Environment-Specific Values

### Development (Recommended Defaults)

```bash
# API
DATABASE_TYPE=sqlite
DATABASE_AUTOMIGRATE=true
AUTH_SECRET=<at-least-32-characters>
# Only on your own computer: no e-mail is sent here
REQUIRE_EMAIL_VERIFICATION=false
HTTP_DEBUG=false
MAILER_PROVIDER=none
SUBSCRIPTIONS_ENABLED=false
TRIGGER_ENABLED=false

# Web
API_URL=http://localhost:3100
NEXT_PUBLIC_WEB_URL=http://localhost:3000
```

### Production

```bash
# API
DATABASE_TYPE=postgres
DATABASE_SSL_MODE=true
DATABASE_AUTOMIGRATE=true   # a new database; keep it on a database it created
AUTH_SECRET=<strong-random-secret>
PLATFORM_ENCRYPTION_KEY=<64-hex-characters>
PLUGIN_SECRET_ENCRYPTION_KEY=<64-hex-characters>
MAILER_PROVIDER=smtp
SUBSCRIPTIONS_ENABLED=true

# Web
API_URL=https://api.yoursite.com
NEXT_PUBLIC_WEB_URL=https://yoursite.com
COOKIE_SECRET=<strong-random-secret>
NEXT_BUILD_OUTPUT=standalone
```

Generate secrets with:

```bash
openssl rand -base64 48   # AUTH_SECRET, COOKIE_SECRET
openssl rand -hex 32      # PLATFORM_ENCRYPTION_KEY, PLUGIN_SECRET_ENCRYPTION_KEY
```
