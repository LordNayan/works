---
id: generation-commands
title: 'CLI Generation Commands'
sidebar_label: 'Generation Commands'
sidebar_position: 7
---

# CLI Generation Commands

The CLI provides four commands that cover the full content lifecycle: generating work content, regenerating markdown, syncing the website repository, and deploying to production. Each command is a subcommand of `work`, takes no options, and asks its questions interactively.

**Source:** `apps/cli/src/commands/work/`

## Command Overview

| Command                    | Description                                            | Source File              | API call                                  |
| -------------------------- | ------------------------------------------------------ | ------------------------ | ----------------------------------------- |
| `work generate`            | Generate items and create/update the data repository   | `generate.ts`            | `POST /api/works/:id/generate`            |
| `work regenerate-markdown` | Regenerate the README.md from existing data            | `regenerate-markdown.ts` | `POST /api/works/:id/regenerate-markdown` |
| `work update-website`      | Sync data repository content to the website repository | `update-website.ts`      | `POST /api/works/:id/update-website`      |
| `work deploy`              | Deploy the website to the configured provider          | `deploy.ts`              | `POST /api/deploy/works/:id`              |

```mermaid
graph LR
    A[generate] --> B[regenerate-markdown]
    A --> C[update-website]
    C --> D[deploy]
    B --> C
```

## Generate Content

```bash
ever-works work generate
```

The most complex CLI command. It guides the user through a multi-step configuration wizard, validates provider setup, and starts the generation pipeline.

### Prerequisites

- User must be authenticated.
- User must have the `editor`, `manager` or `owner` role on the selected work.
- At least one enabled git provider must report a connected account.
- No generation may already be in progress.

### Interactive Flow

```mermaid
sequenceDiagram
    participant User
    participant CLI
    participant API

    User->>CLI: ever-works work generate
    CLI->>CLI: requireAuth() reads the stored credentials
    CLI->>API: getWorks({ limit: 50 })
    CLI->>User: Select work
    CLI->>API: getGitProviders() + checkGitProviderConnection(id)
    CLI->>API: getWorkConfig() + getGeneratorFormSchema()
    CLI->>User: Select pipeline (when more than one)
    CLI->>API: getGeneratorFormSchema(pipelineId)
    CLI->>User: Select individual providers
    CLI->>User: Enter prompt
    CLI->>User: Configure plugin fields
    CLI->>CLI: Check that the chosen providers are configured
    CLI->>User: Choose generation options (works generated before)
    CLI->>User: Review summary + confirm
    CLI->>API: generateContent(workId, dto)
    API-->>CLI: Generation started
    CLI->>User: Use "work status" to track
```

### Step 1: Work Selection

Prompts the user to select from their works (the first 50 the API returns). Then it checks the role (see [Permission Check](#permission-check)) and that generation is not already running:

```typescript
if (work.generateStatus?.status === GenerateStatusType.GENERATING) {
	// Already in progress: show the current step and stop
}
```

### Step 2: Git Provider Check

Lists the git providers (`GET /api/git-providers`), then tests the connection of each enabled one (`GET /api/git-providers/:id/connection`) until one is connected. If none is connected, the command prints `No git provider is connected. Please connect your account.`, points to the web app URL, and stops.

### Step 3: Pipeline Selection

Loads the Work config and the generator form schema (`GET /api/works/:id/generator-form`) at the same time, then prompts `Pipeline:`. The question is skipped when the schema offers one pipeline or none; a single pipeline is used without asking.

The default answer is the pipeline of the last run, then the schema's `resolvedPipelineId`, then the pipeline marked as default, then the first one. A pipeline that is not configured is listed as `(not configured)`; choosing it prints a message and asks again.

When a pipeline is selected, the schema is re-fetched with `?pipelineId=<id>` to get the provider categories specific to that pipeline.

### Step 4: Provider Selection

The CLI then asks for each of the four individual categories: `AI Provider`, `Search Provider`, `Screenshot Provider` and `Content Extractor`. A category the schema offers with one option or none is skipped.

```typescript
const individualProviders = await generatePrompt.promptIndividualProviders(schema, lastRequestData?.providers);
```

The first choice, `Auto (<default provider>)`, leaves the category to the schema's default. Unconfigured providers are listed as `(not configured)`; choosing one asks again. The last run's selection is the default answer when that provider is still offered.

### Step 5: Required Fields

Two fields are always collected:

| Field    | Description                                                                                                                                   |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`   | The work name, printed as `Generation name:` and not editable                                                                                 |
| `prompt` | `Generation prompt (describe what you want to generate):`, 10 to 1000 characters, pre-filled with the Work's `initial_prompt` when it has one |

### Step 6: Dynamic Plugin Fields

If the selected pipeline defines `pluginFields`, the CLI prompts for each one. Default values come from the schema's `defaultValues` merged with the last run's `pluginConfig` (only when the pipeline matches).

Fields without a group come first, then the `pluginGroups` in their `order`. A collapsible group first asks `Configure <group title>?`; answering no keeps the default values of its fields. A field hidden by its `showIf` condition, of type `hidden`, disabled or read-only takes its default value without a prompt.

### Step 7: Provider Validation

Before going further, the CLI checks that the selected providers are configured. When a pipeline was chosen, only that pipeline is checked; otherwise each category's explicit choice or default is.

```typescript
const unconfigured = findUnconfiguredProviders(providerSelections, schema);
if (unconfigured.length > 0) {
	console.log(`Unconfigured providers: ${unconfigured.join(', ')}`);
	// Prints "Configure them in Settings > Plugins before generating." and stops
}
```

### Step 8: Generation Options

A work counts as generated before when its config carries metadata. For those works, the user answers two questions:

| Prompt                      | Choices                                                                                 | Default                       |
| --------------------------- | --------------------------------------------------------------------------------------- | ----------------------------- |
| `Generation method:`        | `Create/Update (incremental)` (`CREATE_UPDATE`), `Recreate (full rebuild)` (`RECREATE`) | `CREATE_UPDATE`               |
| `Update with pull request?` | Yes, No                                                                                 | The last run's value, else No |

`website_repository_creation_method` is not asked: the CLI sends the last run's value, or `CREATE_USING_TEMPLATE`.

Selecting `RECREATE` triggers an extra confirmation, default No: `Recreate will delete existing items and regenerate from scratch. This cannot be undone. Continue?`

New works always use `CREATE_UPDATE` without a pull request and without prompting.

### Step 9: Confirm and Start

The CLI displays a summary (name, prompt, providers, generation method, number of plugin fields, pull request choice, website repository method) and asks `Proceed with generation?`, default Yes. On confirmation, it calls `apiService.generateContent()` and directs the user to check progress with `work status`. When the API answers with `status: "error"`, it prints `Generation failed` and stops.

### Plugin Config Sanitization

Before sending to the API, plugin config values are sanitized:

- `null` and `undefined` values are removed.
- In arrays of strings, every entry is trimmed and empty entries are dropped. Control characters are also removed, except when the field name contains `url`.
- Plain string values have control characters removed and are trimmed.
- Other values are sent unchanged.

## Regenerate Markdown

```bash
ever-works work regenerate-markdown
```

Regenerates the README.md file in the data repository without re-running the full generation pipeline. Useful for updating presentation while preserving existing data.

### Flow

1. Authenticate and select work.
2. Check edit permissions.
3. Confirm the operation (`Proceed with markdown regeneration?`, default Yes).
4. Call `apiService.regenerateMarkdown(workId)`.
5. Show the status, any message from the API as a warning, and next steps.

### What It Does

The CLI describes the operation as follows before asking for confirmation:

- Regenerates the `README.md` file for the work's data repository.
- Preserves all existing item data.
- Updates only the presentation layer (markdown formatting).

### Next Steps After Success

When the status is not `error`, the CLI suggests:

```
  - Check your data repository for the updated README.md
  - Review the changes and commit if satisfied
  - Use "work update-website" to update the website
```

## Update Website

```bash
ever-works work update-website
```

Syncs content from the data repository to the website repository. This prepares the website for deployment without triggering a deploy.

### Flow

1. Authenticate and select work.
2. Check edit permissions.
3. Display the target repository (`{owner}/{slug}-website`).
4. Confirm the operation (`Proceed with website update?`, default Yes).
5. Call `apiService.updateWebsite(workId)`.
6. Show the status, the API message, the repository when the API returns one, and next steps.

### What It Does

The CLI describes the operation as follows before asking for confirmation:

- Updates the website repository with the latest data.
- Syncs content from the data repository.
- Prepares the website for deployment, without triggering one.

### Next Steps After Success

When the status is not `error`, the CLI suggests:

```
  - Check the website repository for updates
  - Use "work deploy" to deploy the website
  - Review the changes before deployment
```

## Deploy Website

```bash
ever-works work deploy
```

Deploys the website to the configured deployment provider (e.g. Vercel). Handles provider selection, team scoping, and deployment status polling.

### Prerequisites

- User must have the `editor`, `manager` or `owner` role on the selected work.
- Work content must be generated (`generateStatus === GENERATED`).
- A deployment provider must be configured or selected during the command.
- The deployment provider's API token must be configured.

### State Machine

After the role check, the command reads the Work (`GET /api/works/:id`), its deploy capability (`POST /api/deploy/works/:id/check`) and the deploy providers (`GET /api/deploy/providers`) at the same time. A Work that is not generated stops here with `Use 'work generate' first.` Otherwise the command follows one of four states:

```mermaid
stateDiagram-v2
    [*] --> CheckGenerated
    CheckGenerated --> [*]: Not generated
    CheckGenerated --> CheckProvider
    CheckProvider --> StateA: No provider set
    CheckProvider --> StateB: Has provider, can't deploy, shared
    CheckProvider --> StateC: Has provider, can't deploy, owned
    CheckProvider --> StateD: Has provider, can deploy

    StateA --> SelectProvider
    SelectProvider --> StateD: Token valid
    SelectProvider --> ShowTokenMessage: Token missing

    StateB --> ShowTokenMessage: Owner must configure

    StateC --> OfferSwitch
    OfferSwitch --> SelectProvider: Switch
    OfferSwitch --> ShowTokenMessage: Stay

    StateD --> ExecuteDeploy
```

| State | Condition                                    | Behavior                                                                                                                                                               |
| ----- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | No `deployProvider` set                      | Prompt `Deploy provider:` (`None (skip)` stops the command). The choice is saved on the Work and the capability is checked again; if it can deploy, proceed to deploy. |
| B     | Has provider, `canDeploy=false`, shared work | Tell user the owner must configure their token.                                                                                                                        |
| C     | Has provider, `canDeploy=false`, owned work  | Tell user to configure their token, then ask `Would you like to switch deploy provider?` (default No) when the API lists deploy providers.                             |
| D     | Has provider, `canDeploy=true`               | Execute the deployment.                                                                                                                                                |

In state A, when the API lists no deploy providers at all, the command prints `No deploy providers found. Configure one in Settings > Plugins.` and stops.

### Deployment Execution

The `executeDeploy()` function handles the full deployment lifecycle:

1. **Lookup existing deployment**: checks whether the work already has a deployment and prints `Existing deployment: <url>`. A failed lookup is ignored.
2. **Team selection**: if the deployment account has teams, prompts `Select the team to deploy to:`.
3. **Confirmation**: shows the source repository (`{owner}/{slug}-website`) and asks `Proceed with deployment?`, default Yes.
4. **Deploy**: calls `apiService.deployWebsite(workId, { teamScope })`. When the API answers with `status: "error"`, the CLI prints its message (with a hint when the message mentions a token) and stops. Otherwise it prints `Deployment request accepted!` with the deployment ID, repository and team.
5. **Poll for status**: reads the Work (`GET /api/works/:id`) every 5 seconds.

### Deployment Status Polling

The loop stops only when `deploymentState` is `READY`, `ERROR`, `CANCELED` or `TIMEOUT`. The CLI sets no time limit of its own on it.

While `isDeploying()` is true, the spinner shows `Deployment state: <state>`:

```typescript
function isDeploying(work: Work) {
	const hasDeploymentState = ['INITIALIZING', 'QUEUED', 'BUILDING'].includes(work.deploymentState);
	const hasStartedAt =
		work.deploymentStartedAt && new Date(work.deploymentStartedAt) > new Date(Date.now() - 10 * 60 * 1000);
	return Boolean(hasDeploymentState && hasStartedAt);
}
```

When a deployment in one of those states started more than 10 minutes ago, the loop keeps polling and the spinner shows `Deployment queued...` for `QUEUED` and `Deployment in progress...` for `BUILDING`.

### Terminal States

Every terminal state also prints `Website URL:` with the Work's website, or `N/A`.

| State      | Spinner | Output                                                               |
| ---------- | ------- | -------------------------------------------------------------------- |
| `READY`    | Success | `Deployment completed successfully`                                  |
| `ERROR`    | Fail    | `Deployment failed`, then the Work's `generateStatus.error` when set |
| `CANCELED` | Warning | `Deployment cancelled`                                               |
| `TIMEOUT`  | Fail    | `Deployment timed out`                                               |

## Common Patterns

All four commands share these patterns:

### Authentication Gate

```typescript
await requireAuth();
```

Every command requires stored credentials. Without them it prints `Not authenticated. Please run "ever-works auth login" first.` and exits with code `1`.

### Work Selection

```typescript
const selection = await workPrompt.promptWorkSelection();
if (selection.cancelled || !selection.work) return;
```

Interactive work picker (`Select a work:`) over the first 50 Works, showing each Work's slug and your role, with a `Cancel` entry. With no Works, it suggests `work create`; when the list cannot be fetched, it prints `Could not fetch works from API.` and the command stops.

### Permission Check

```typescript
if (!canEdit(role)) {
	// Prints "Your role: <role>. Required: editor or higher." and stops
	return;
}
```

`canEdit()` accepts the `owner`, `manager` and `editor` roles.

### Error Handling

All commands wrap their logic in try/catch and use `handleCliError()` for consistent error formatting, followed by `process.exit(1)`. It prints `An error occurred:` with the API message, adds a login hint on `401`, and a "not found" hint on `404`. `work deploy` also prints `Deployment failed. Please verify your setup and try again.` and the API details on a `400`.

A cancelled prompt, a missing permission, a missing git provider or an API answer with `status: "error"` end the command without an error, with exit code `0`.

## Full Lifecycle Example

A typical workflow using all four commands:

```bash
# 1. Generate work content
ever-works work generate
# Select work, configure providers, set prompt, confirm

# 2. (Optional) Regenerate markdown if data format changes
ever-works work regenerate-markdown

# 3. Sync to website repository
ever-works work update-website

# 4. Deploy to production
ever-works work deploy
# Select team (if applicable), confirm, wait for READY
```

```mermaid
sequenceDiagram
    participant User
    participant DataRepo as Data Repository
    participant WebRepo as Website Repository
    participant Vercel as Deployment Provider

    User->>DataRepo: work generate
    Note over DataRepo: AI generates items + README
    User->>DataRepo: work regenerate-markdown
    Note over DataRepo: README updated
    User->>WebRepo: work update-website
    Note over WebRepo: Content synced from data repo
    User->>Vercel: work deploy
    Note over Vercel: Website live
```
