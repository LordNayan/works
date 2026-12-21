---
id: template-catalog
title: Template Catalog API
sidebar_label: Template Catalog
sidebar_position: 25
---

# Template Catalog API

The template catalog manages the set of website and work scaffolding
templates available to a user. It mixes built-in templates (seeded on module
boot), repositories discovered in the catalog GitHub organization
(`WEBSITE_TEMPLATE_CATALOG_ORG`, default `ever-works`), and
arbitrary custom templates added by repository URL. Each user has a per-kind
default that drives the new-work and new-website flows.

The catalog is rendered as a gallery in the platform dashboard's
**Templates** section.

## Architecture

```
apps/api/src/template-catalog/
  template-catalog.controller.ts   # 14 REST endpoints under /api/templates*
  template-catalog.module.ts       # Wires controller, agent module, activity-log
  dto/list-templates.dto.ts        # 9 DTOs (List/Add/Update/Archive/SetDefault/Fork/Refresh/CustomizeFromBase/Iterate)

packages/agent/src/template-catalog/
  template-catalog.service.ts      # Seed, discovery, CRUD, fork, refresh
  ...
```

The agent-package `TemplateCatalogService` owns persistence and the GitHub
discovery pass (filtered to `*template`-suffix repositories of the catalog
organization). The API controller is a thin layer that adds activity-log
emission on eight mutating endpoints.

## Template kinds

Every endpoint except the customization ones is parameterised by `kind`:

| Kind      | Purpose                                                       |
| --------- | ------------------------------------------------------------- |
| `website` | Templates for the public-facing website repository.           |
| `work`    | Templates for the work content repository (work scaffolding). |
| `mission` | Mission templates.                                            |
| `company` | Templates for the Company work type. No built-in ships.       |

The `kind` is validated via `class-validator`'s
`@IsIn(['website', 'work', 'mission', 'company'])` on every DTO that has it.

## Built-in seeds

`TemplateCatalogService.onModuleInit()` upserts every built-in template on
boot, wrapped in `try/catch + warn-log` so a seed failure never blocks app
startup:

| Template (id)                                                             | Kind      | Notes                                                                                                                                                       |
| ------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Classic` (`classic`)                                                     | `website` | The system default website template (`WEBSITE_TEMPLATE_DEFAULT_ID`, default `classic`).                                                                     |
| `Minimal` (`minimal`)                                                     | `website` | Always seeded. `WEBSITE_TEMPLATE_MINIMAL_OWNER` / `WEBSITE_TEMPLATE_MINIMAL_REPO` set its repository (default `ever-works/directory-web-minimal-template`). |
| `Website` (`web`)                                                         | `website` | General-purpose site. The default for website, landing-page, blog and knowledge-base Works with no saved default.                                           |
| `Website (Minimal)` (`web-minimal`)                                       | `website` | Opt-in static variant.                                                                                                                                      |
| `Starter Directory`, `Starter Directory (Minimal)`                        | `work`    | Work scaffolding.                                                                                                                                           |
| `Starter Business`, `Starter Content Site`, `Build on an open-source app` | `mission` | Mission templates.                                                                                                                                          |

Reseeding is idempotent: each built-in is upserted by id, and
`findAllBuiltInByRepositoryCoordinates(kind, owner, repo)` deactivates any
older built-in row that points at the same repository under another id.

## REST endpoints

All endpoints sit behind the global `AuthSessionGuard` and resolve the user
exclusively from `auth.userId`. Eight of the fourteen endpoints fire-and-forget
an activity-log row via `.catch(() => {})` so an audit-write failure does
not break the user-facing endpoint.

### `GET /api/templates`

List templates visible to the current user for one kind.

**Query:** `?kind=website`, `?kind=work`, `?kind=mission` or `?kind=company`.
`kind` is optional and defaults to `work`.

**Response 200:**

```json
{
	"status": "success",
	"kind": "website",
	"defaultTemplateId": "classic",
	"templates": [
		{
			"id": "classic",
			"name": "Classic",
			"description": "...",
			"framework": "Next.js",
			"previewImageUrl": "https://...",
			"repositoryUrl": "https://github.com/ever-works/directory-web-template",
			"branch": "main",
			"originType": "standard",
			"kind": "website",
			"isActive": true
		}
	]
}
```

The `originType` field discriminates display rules in the UI:

| `originType` | Meaning                                                                     |
| ------------ | --------------------------------------------------------------------------- |
| `standard`   | Built-in row: a seed, or a repository discovered in the catalog org.        |
| `forked`     | A fork the user created via `POST /api/templates/fork`.                     |
| `custom_url` | Any other custom template, e.g. one added via `POST /api/templates/custom`. |

### `POST /api/templates/custom`

Add a custom template from a GitHub repository URL.

**Request body:**

```json
{
	"kind": "website",
	"repositoryUrl": "https://github.com/owner/my-template",
	"name": "My Template",
	"description": "...",
	"framework": "Next.js",
	"previewImageUrl": "https://...",
	"branch": "main",
	"betaBranch": "beta"
}
```

Only `kind` + `repositoryUrl` are required (the URL is validated as `http`
or `https`). Defaults applied when fields are omitted:

- `branch` → `'main'`.
- `name` → `humanizeRepositoryName(repo)` (e.g. `my-template` → `My Template`).
- `framework` → inferred from the repository name
  (`inferFrameworkFromRepository`).
- `description` / `previewImageUrl` / `betaBranch` → `null`.

**Errors:**

- `400 Bad Request` — `repositoryUrl` is not a valid GitHub URL parsable by
  `parseGitHubRepositoryUrl`. Message:
  `Only valid GitHub repository URLs are supported for custom templates.`
- `409 Conflict` — duplicate. Message:
  `You already added this template repository.`

**Activity log:** `template_added` / `template.added` /
`Added <kind> template: <name>` with `metadata: { templateId, kind }`.

### `PUT /api/templates/custom/:templateId`

Update a custom template's editable metadata. The owner is derived from
`auth.userId`; cross-user updates return `404`.

The DTO follows three rules for each optional field:

- `undefined` → preserve the existing value.
- empty-string → set to `null` (clear) for nullable fields, otherwise
  preserve.
- any other value → write it.

If `branch` changes, the service replaces the old branch with the new one in
`syncBranches`.

**Activity log:** `template_updated` / `template.updated`.

### `POST /api/templates/custom/:templateId/archive`

Soft-delete a custom template via `isActive=false`. For a `website`
template, the service refuses the archive when the template is:

- assigned to one or more works (singular vs plural copy),
- the user's current default and one or more works inherit it (singular vs plural copy).

Both cases return `409 Conflict` with a user-readable message giving the
number of blocking works. On success the per-user preference row is removed too,
so the user falls back to whatever `getDefaultTemplateIdForUser` resolves
next.

**Activity log:** `template_archived` / `template.archived`.

### `PUT /api/templates/default`

Set the default template for the current user × kind. The service verifies
the template is visible to the user before writing the preference row.

**Request body:** `{ "kind": "website", "templateId": "tmpl-classic" }`

**Activity log:** `template_default_set` / `template.default_set`.

### `POST /api/templates/fork`

Fork a built-in (`originType: 'standard'`) template to the user's GitHub
account or an organization, then auto-set the new fork as the user's default
for that kind. When `EVER_WORKS_APP_WORKS_ENABLED` is `true`, a custom
template can be forked too, unless its repository already belongs to
`targetOwner`.

**Request body:** `{ "kind": "website", "templateId": "tmpl-classic", "targetOwner": "my-org" }`

**Errors:**

- `404 Not Found` — template is invisible to the user, or the template's
  `kind` doesn't match the request.
- `400 Bad Request` — template is not a built-in (only `originType: 'standard'`
  may be forked while App Works is off), the custom template's repository
  already belongs to `targetOwner`, or `targetOwner` is empty / unavailable.
- `400 Bad Request` — `gitFacade.forkRepository` returned no repository.
  Message: `Forking the selected template failed.`
- `409 Conflict`: the user has no GitHub connection (`NoGitCredentialsError`).

**Idempotency:** if a matching fork already exists
(`(kind, userId, targetOwner, repositoryName)` quadruple), the service
re-adopts it as the default and returns `created: false` WITHOUT emitting
the `template.forked` activity-log row. Otherwise a new row is created with
five `metadata` audit fields (four `forkedFromX` plus `forkTargetType`) and
the activity log is emitted.

**Activity log:** `template_forked` / `template.forked`. Only emitted when
`created: true`.

**Response 200:**

```json
{
	"status": "success",
	"kind": "website",
	"created": true,
	"template": { "id": "tmpl-fork-1", "name": "...", "originType": "forked" },
	"repository": { "fullName": "my-org/website-classic-template" },
	"defaultTemplateId": "tmpl-fork-1"
}
```

### `POST /api/templates/refresh`

Trigger a discovery pass that scans the catalog GitHub organization for
`*template`-suffix repositories, for `kind: website` only (other kinds just
return the list). Refresh runs discovery at once. The listing endpoint runs
it only when no discovered row is newer than 1 hour
(`WEBSITE_DISCOVERY_SYNC_TTL_MS`), at most once per 5 minutes per
organization, and waits for it at most 8 seconds. A 50-page × 100-result
safety cap applies.
Repositories whose canonical IDs match a built-in are reconciled in favor of
the built-in (otherwise `repo.name.toLowerCase()` is used). Duplicate IDs
trigger a deactivation branch.

The endpoint does NOT emit an activity-log row by design (see follow-up
T41 in the Spec Kit feature).

**Request body:** `{ "kind": "website" }`

**Response 200:** identical to `GET /api/templates` (same envelope).

### Template customization endpoints

These endpoints drive agent customization of a custom template's repository
with an installed code-edit plugin. See [Work templates](../features/work-templates.md) for the flow.

| Method | Path                                             | Body                                                                                                                                           | Activity log                                          |
| ------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `GET`  | `/api/templates/customization-providers`         | none                                                                                                                                           | none                                                  |
| `GET`  | `/api/templates/customization-ai-providers`      | none                                                                                                                                           | none                                                  |
| `POST` | `/api/templates/custom-from-base`                | `baseTemplateId`, `name` (1-120 chars), `prompt` (3-4000 chars), `providerId`; optional `aiProviderId`, `targetOwner`, `description` (max 500) | `template_added` / `template.customized`, in progress |
| `POST` | `/api/templates/custom/:templateId/customize`    | `prompt` (3-4000 chars), `providerId`; optional `aiProviderId`                                                                                 | `template_added` / `template.customized`, in progress |
| `POST` | `/api/templates/custom/:templateId/sync-base`    | none                                                                                                                                           | `template_updated` / `template.synced`                |
| `GET`  | `/api/templates/customizations/:customizationId` | none (`customizationId` must be a UUID)                                                                                                        | none                                                  |
| `GET`  | `/api/templates/:templateId/customizations`      | none                                                                                                                                           | none                                                  |

`GET /api/templates/customizations/:customizationId` answers `200` with
`{ "status": "error", "message": "Customization not found" }` when the run
does not exist or belongs to another user.

## Default-template resolution

`getDefaultTemplateIdForUser(kind, userId)` follows a four-level fallback:

1. The user's explicit per-kind preference row.
2. The user's preference target only if it's still visible (not archived /
   deleted / cross-user). If invalid, the preference row is kept and the
   next step applies.
3. The kind-specific seed default — `getDefaultWebsiteTemplateId()` for
   `website`, `null` for every other kind.
4. `null` when nothing matches.

A pending follow-up (T40) tracks the edge case where the kind-specific seed
default is itself archived; today the fallback still returns it.

## Configuration

| Env var                         | Purpose                                                                                                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEBSITE_TEMPLATE_MINIMAL_REPO` | Repository name of the `Minimal` website seed. Default `directory-web-minimal-template`; its owner is `WEBSITE_TEMPLATE_MINIMAL_OWNER` (default `ever-works`). |

The discovery TTL (`WEBSITE_DISCOVERY_SYNC_TTL_MS`, 1 hour) is a constant in
`TemplateCatalogService`, not an env var.

## Module registration

```typescript
@Module({
	imports: [AgentTemplateCatalogModule, ActivityLogModule],
	controllers: [TemplateCatalogController]
})
export class TemplateCatalogModule {}
```

The agent-level `AgentTemplateCatalogModule` provides
`TemplateCatalogService`; importing it from another feature module is the
recommended way to consume catalog state outside this controller (e.g.
`WorkLifecycleService` reads the user's default website template id when it
creates a new work).

## Related

- Spec Kit feature: `docs/specs/features/templates-catalog/{spec,plan,tasks}.md`
  — canonical source of truth, including the 24 functional requirements and
  outstanding follow-ups (T35 Postgres-container integration test, T36 e2e,
  T37 generalising `providerId='github'`, T38 `kind:'work'` discovery
  convention, T39 HTTP HEAD reachability check, T40 archived-default
  fallback, T41 `template.refreshed` activity log).
- See [Activity Log](/api/activity-log) for the eight mutating endpoints'
  audit-row shape.
- See [Authentication](/api/authentication) for `AuthSessionGuard` semantics.
