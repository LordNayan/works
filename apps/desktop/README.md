# Ever Works Desktop App (`apps/desktop`)

Electron shell for Ever Works. It runs in one of two **modes**, chosen in the first-launch install
wizard:

- **Local stack** (`local-stack`) — the all-in-one install: the app supervises its own API (:3100)
  and web (:3000) services, with an install wizard for prerequisites, job runtime and database.
  Both listen on loopback only (the API on `127.0.0.1`, the web on `localhost`); a port another
  process holds (a dev server on 3000) moves to the next free one at start, and the env file records
  it (`src/services/local-ports.ts`).
- **Client** (`remote-client`) — the app runs nothing locally and connects to an Ever Works
  instance that already exists somewhere else (your self-hosted deployment, a team server, the
  hosted platform). The window becomes a native client for that instance.

## Wizard flow

```
local-stack   welcome → mode → prereq → runtime → env → boot → open
remote-client welcome → mode → remote → open
```

1. **mode** — pick local stack vs. client. Local stack is disabled (with the reason shown) when the
   install has neither a bundled runtime nor a monorepo checkout.
2. **remote** (client mode) — enter the instance URL; the API URL is derived (`app.<domain>` →
   `api.<domain>`, otherwise the same base URL) and stays editable. `Test connection` probes
   `<apiUrl>/api/health` and only a successful probe unlocks the step. Plain-HTTP instances are
   accepted but flagged. URLs carrying credentials are rejected outright.
3. **prereq / runtime / env / boot** (local stack) — unchanged: prerequisite check → job-runtime
   selection (BullMQ · pg-boss · Temporal · Trigger.dev · Inngest · Fleet nodes) → env file
   generation (+ optional `docker compose -f docker-compose.infra.yml up -d`) → service boot.

## Self-contained installs

Installers ship a **runtime payload** at `resources/app-bundle`, staged by
`scripts/prepare-bundle.js`:

```
bundle/
  bundle-manifest.json   # schema, version, api/web entry points
  api/                   # `pnpm deploy` output: dist/ + production node_modules (+ plugins/)
  web/                   # Next.js standalone server + .next/static + public/
```

`src/services/runtime-layout.ts` resolves, in order:

1. the bundled payload next to the packaged app,
2. an explicit `EVER_WORKS_REPO_ROOT` checkout,
3. the development checkout two levels above the app path,

and reports `unavailable` (with the reason) when none apply, which the wizard surfaces instead of
spawning a command that will never exist.

Bundled services run on **Electron's own Node.js** (`ELECTRON_RUN_AS_NODE=1`), so a bundled install
needs no monorepo checkout, no Node.js and no pnpm on the machine — the prerequisite step
downgrades both toolchain checks to informational in that case.

Two rules keep the payload runnable on someone else's machine, and `prepare-bundle.js` checks both:

- **No links.** Both `node_modules` trees come from `pnpm deploy --config.node-linker=hoisted`: real
  directories. pnpm's default layout is links, and on Windows those are junctions holding absolute paths
  to the build machine; Next.js's standalone `node_modules` is not used for the same reason. Even a
  hoisted tree keeps `node_modules/.bin`, the packages' command-line shims, which on Linux and macOS are
  symbolic links. The runtime never runs them, so staging deletes every `node_modules/.bin`.
- **Native modules load in Electron's Node.js** (Electron 45: Node 24, ABI 150), not only in the Node.js
  that built them. Only N-API modules do (better-sqlite3 13+, bcrypt); staging loads each one with the
  Electron binary (with the build host's Node.js and a warning where Electron itself cannot start, such
  as a Linux node without GTK/NSS: the same test for N-API modules). Native code that is optional must stay optional: the Sentry CPU profiler has no
  binary for Electron, so the API runs without profiling there.
- **better-sqlite3 is never compiled.** Version 13 ships N-API binaries for every target, so
  `pnpm-workspace.yaml` lists it under `ignoredBuiltDependencies` and the root `package.json` overrides
  TypeORM's peer range to 13. Built from source, it would need Python and a C++ toolchain, which neither
  the `node:26-alpine` images nor most desktop build hosts have.

When the platform build output is not staged (fast PR packaging runs), `prepare-bundle.js` writes a
`bundled: false` manifest and warns loudly; packaging still succeeds and the resulting app offers
client mode.

## Layout

- `src/main/` — Electron main process (single-instance lock, window + tray, IPC wiring, secure
  defaults: `contextIsolation` on, `nodeIntegration` off, sandboxed preload).
- `src/main/preload.ts` — minimal typed IPC bridge (`window.everworks`).
- `src/main/updater.ts` — electron-updater against the `ever-co/works-desktop` releases (stable only);
  `src/services/update-policy.ts` decides when it runs.
- `src/services/` — pure, unit-tested logic: `process-manager.ts`, `runtime-layout.ts`,
  `remote-connection.ts`, `runtime-setup.ts`, `prereq-check.ts`, `health.ts`, `signing-plan.ts`,
  `update-policy.ts`.
- `src/renderer/` — small React/Vite UI for the pre-boot wizard + status screen only.
- `src/shared/` — IPC contract + runtime catalog shared across processes.
- `scripts/` — `prepare-bundle.js` (runtime payload staging) and `package-app.js`
  (electron-builder + code signing).

## Commands

```bash
pnpm --filter ever-works-desktop build     # tsc type-check + main-process build + vite renderer build
pnpm --filter ever-works-desktop test      # vitest unit tests
pnpm --filter ever-works-desktop dev       # vite dev server for the wizard UI (browser, no bridge)
pnpm --filter ever-works-desktop start     # electron . (requires the Electron binary, see below)
pnpm --filter ever-works-desktop bundle    # stage the self-contained runtime payload
pnpm --filter ever-works-desktop package   # electron-builder with the resolved signing plan
pnpm --filter ever-works-desktop dist      # electron-builder directly (no signing plan resolution)
```

A fully self-contained installer is `build` → platform build with `NEXT_BUILD_OUTPUT=standalone` →
`bundle` → `package`.

## Code signing

Certificates never live in the repository. `src/services/signing-plan.ts` (unit-tested) resolves a
plan from the environment; `scripts/package-app.js` applies it and
`.github/workflows/desktop-build.yml` supplies the values from repository secrets:

| Secret                                 | Effect                                                               |
| -------------------------------------- | -------------------------------------------------------------------- |
| `AZURE_TENANT_ID`                      | Windows signing with Azure Trusted Signing (all three required)      |
| `AZURE_CLIENT_ID`                      | ⇧                                                                    |
| `AZURE_CLIENT_SECRET`                  | ⇧                                                                    |
| `DESKTOP_WINDOWS_CERTIFICATE_BASE64`   | Windows signing with a PFX certificate, when Azure is not configured |
| `DESKTOP_WINDOWS_CERTIFICATE_PASSWORD` | ⇧                                                                    |
| `DESKTOP_MACOS_CERTIFICATE_BASE64`     | macOS signing (with the password secret)                             |
| `DESKTOP_MACOS_CERTIFICATE_PASSWORD`   | ⇧                                                                    |
| `DESKTOP_APPLE_ID`                     | macOS notarization (all three required)                              |
| `DESKTOP_APPLE_APP_SPECIFIC_PASSWORD`  | ⇧                                                                    |
| `DESKTOP_APPLE_TEAM_ID`                | ⇧                                                                    |

Azure Trusted Signing is Ever's shared Windows signing identity (account `ever`, certificate profile
`ever-public-trust`, publisher `Ever Co. LTD`); the workflow passes those settings, overridable with
the repository variables `AZURE_CODE_SIGNING_ENDPOINT`, `AZURE_CODE_SIGNING_ACCOUNT`,
`AZURE_CERT_PROFILE_NAME` and `WINDOWS_PUBLISHER_NAME`, and installs the .NET SDK the signing tool
needs. The three credentials belong to a service principal with the Certificate Profile Signer role.

With the secrets for a platform missing the build **degrades to unsigned** and prints a loud
`::warning` naming the missing secrets (never their values). That keeps forks and pull requests —
which never receive secrets — building. Linux artifacts are unsigned by design.

## CI

`.github/workflows/desktop-build.yml` builds Windows, macOS and Linux installers on every push and
pull request that touches `apps/desktop/**`, and uploads them as workflow artifacts
(`ever-works-desktop-<os>`). Pushes (releases) stage the bundled runtime payload on every cell and fail
without it (`bundle:strict`); `workflow_dispatch` stages it on Linux, or on all three with `bundle_runtime: true`.

## Notes

- **Electron binary**: pnpm ignores install scripts by default in this repo, so the Electron
  binary is not downloaded automatically. Before `start`/`package`, run `pnpm approve-builds` and
  allow `electron` (one-time), or run `node node_modules/electron/install.js`.
- **Excluded from the default root build**: like `apps/docs`, this app is filtered out of root
  `pnpm build` / `pnpm build:apps` to keep the platform build lean; build it explicitly with the
  filter commands above (root `pnpm build:all` includes it).

## Follow-ups

- Electron e2e (smoke-launch the shell, drive the wizard via Playwright's `_electron`) — unit tests
  cover the pure logic today.
- A prerelease update channel (builds from `stage`); today the app takes stable releases only.
