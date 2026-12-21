---
id: work-commands
title: CLI Work Commands
sidebar_label: Work Commands
sidebar_position: 4
---

# CLI Work Commands

The `work` command group provides 13 subcommands for managing works through the Ever Works CLI. These commands cover the full work lifecycle: creation, content generation, deployment, and maintenance, plus `register`, which queues a Work from a GitHub repository in one call.

## Architecture

```
apps/cli/src/commands/work/
  index.ts                    # Commander work command group
  create.ts                   # Interactive work creation
  list.ts                     # List works with roles
  generate.ts                 # AI content generation flow
  update.ts                   # Update work and repository
  submit-item.ts              # Submit an item to a work
  remove-item.ts              # Remove an item from a work
  regenerate-markdown.ts      # Regenerate readme markdown
  update-website.ts           # Update the website repository
  deploy.ts                   # Deploy website with state machine
  delete.ts                   # Delete a work
  status.ts                   # Poll generation status
  plugins.ts                  # Manage work plugins
  register.ts                 # Register a repository that carries .works/works.yml
  work-prompt.service.ts      # Shared work selection and role checks
  generate-prompt.service.ts  # Generation-specific prompts
```

Every subcommand except `register` requires a stored session (via `requireAuth()`) and uses the shared API service to communicate with the backend. `register` authenticates with a GitHub token instead.

Running `ever-works work` without a subcommand prints the list of subcommands and exits with code `0`.

Most subcommands start with the same work picker (`Select a work:`), which lists the first 50 Works you own or share with your role on each, plus a `Cancel` entry. Write commands then check your role: `owner`, `manager` or `editor` may continue; any other role prints `Your role: <role>. Required: editor or higher.` and stops. `delete` is owner-only.

## Commands

### `ever-works work create`

Interactive work creation. Walks through:

1. **Provider discovery**: fetches git providers and deploy providers in parallel, then checks the connection of every git provider. It stops when no git provider is configured or none is enabled.
2. **Git provider selection**: prompts to select a git provider. Choosing one that is not connected prints a message pointing to the web app and stops.
3. **Deploy provider selection**: optional; skipped when the API lists no deploy providers.
4. **Work details**: prompts for the name, the URL slug and the description, then the owner: `Personal Account` (the default) or one of the organizations the git provider returns.
5. **Slug conflict handling**: if the slug already exists (`409`), offers to use an incremented slug, modify the slug by hand, or cancel.

On success it prints the work's name, slug, owner and description. The Work is created with `POST /api/works`.

### `ever-works work list`

List the works you own or that are shared with you (`GET /api/works?limit=<n>`).

| Option            | Default | Description                         |
| ----------------- | ------- | ----------------------------------- |
| `--limit <limit>` | `20`    | Maximum results; a positive integer |

A value that is not a positive integer prints `Error: --limit must be a positive integer` and exits with code `1`, before any request.

Each work is printed with its name, your role, its slug, its description and its website when it has one, followed by the total and how many are owned and how many are shared with you. With no works, the command suggests `ever-works work create`.

### `ever-works work generate`

Full content generation flow with pipeline and provider selection.

**Steps:**

1. Select a work (must have edit permission; generation must not already be in progress)
2. Verify that an enabled git provider is connected
3. Load the work configuration and the generator form schema
4. **Pipeline selection**: choose a generation pipeline when the schema offers more than one; the schema is then fetched again for that pipeline
5. **Provider selection**: AI provider, search provider, screenshot provider and content extractor; a category with one option or none is skipped
6. **Required fields**: work name (read-only) and generation prompt (10 to 1000 characters, pre-filled from the work's initial prompt)
7. **Dynamic plugin fields**: pipeline-specific configuration fields from the schema
8. **Validation**: checks for unconfigured providers before going further
9. **Generation options** (works generated before only): generation method (`CREATE_UPDATE` or `RECREATE`) and whether to update with a pull request
10. **Confirmation**: displays a summary and prompts for confirmation
11. **Start generation**: submits to the API and suggests using `work status` to monitor progress

For new works, the generation method is `CREATE_UPDATE` without a pull request, and nothing is asked. The website repository creation method is never asked: the CLI sends the last run's value, or `CREATE_USING_TEMPLATE`. See [CLI Generation Commands](./generation-commands.md) for each step.

### `ever-works work update`

Update an existing work and its repository with the saved settings, without choosing providers again (`POST /api/works/:id/update`). It asks for the generation method (`Create/Update (incremental)` by default, or `Recreate (full rebuild)`, which asks for one more confirmation) and `Update with pull request?` (default No), shows a summary, and asks `Proceed with update?`.

### `ever-works work deploy`

Deploy the website for a work. Implements a state machine with four states:

| State | Condition                                | Behavior                                                         |
| ----- | ---------------------------------------- | ---------------------------------------------------------------- |
| **A** | No deploy provider set                   | Prompt to select a provider, save it on the work, then deploy    |
| **B** | Has provider, cannot deploy, shared work | Show a message that the owner must configure the token           |
| **C** | Has provider, cannot deploy, owned work  | Ask you to configure the token, and offer to switch the provider |
| **D** | Has provider, can deploy                 | Execute deployment                                               |

**Deployment execution (State D):**

1. Look up existing deployment
2. Fetch and select deployment team (if available)
3. Show deployment summary and confirm
4. Deploy via API (`POST /api/deploy/works/:id`)
5. Poll the work every 5 seconds until a terminal state (`READY`, `ERROR`, `CANCELED`, `TIMEOUT`); the CLI sets no time limit of its own
6. Display the final website URL

The work must have content generated before deploying. See [Deploy Website](./generation-commands.md#deploy-website).

### `ever-works work status`

Monitor work generation status in real time.

- Polls the API every 5 seconds and stops after 30 minutes with `Status check timed out after 30 minutes`
- Shows dynamic step progress, items processed count, and elapsed time
- Terminal states: `GENERATED` (success), `ERROR`, `CANCELLED`; when no generation is running it prints `No active generation detected.`
- `Ctrl+C` stops it with `Status check cancelled by user.` and exit code `0`
- Prints a work summary on completion (name, generation status, deploy provider, deployment state, website URL)

### `ever-works work submit-item`

Submit a new item to an existing work (`POST /api/works/:id/submit-item`). It asks for the item URL, name, description and category (all required), then tags, brand, brand logo URL and image URLs (optional, comma-separated where several are allowed) and `Mark as featured?`, shows a summary, and asks `Submit this item?`.

### `ever-works work remove-item`

Remove an item from a work (`POST /api/works/:id/remove-item`). It asks for the item slug and an optional reason, then `Are you sure you want to remove this item?`.

### `ever-works work regenerate-markdown`

Regenerate the readme markdown file for a work (`POST /api/works/:id/regenerate-markdown`). See [Regenerate Markdown](./generation-commands.md#regenerate-markdown).

### `ever-works work update-website`

Update the website repository for a work without running a full generation (`POST /api/works/:id/update-website`). See [Update Website](./generation-commands.md#update-website).

### `ever-works work delete`

Delete a work (`POST /api/works/:id/delete`). Only the work owner can delete it; any other role prints `Only the work owner can delete a work.`

The command asks whether to delete the data, markdown and website repositories (each default No), whether to force the delete, and for an optional reason. It then shows a summary, asks you to type the work's slug, and asks `Are you absolutely sure you want to delete this work?` (default No). Repositories you did not choose to delete are left in place, and the command lists the data and website repositories you may want to delete by hand.

### `ever-works work plugins`

Manage plugins configured for a specific work. See [Work Plugin Management](./plugin-commands.md#work-plugin-management).

### `ever-works work register`

Register a GitHub repository that carries a `.works/works.yml` manifest and queue a Work from it, creating an account if needed. It is the one non-interactive `work` subcommand, and the only one that needs no `auth login`. Options, exit codes and the request it sends are in the [CLI Command Reference](./commands.md#register).

## Shared Services

### WorkPromptService

`apps/cli/src/commands/work/work-prompt.service.ts` extends the shared `WorkPromptService` of `@ever-works/cli-shared`, and only replaces `promptWorkSelection()` so that it reads the works from the API. Prompts it provides:

- `promptWorkSelection()`: lists the first 50 works with role indicators and returns the selected work with role and ownership info
- `promptGitProviderSelection()`: choose from available git providers
- `promptDeployProviderSelection()`: choose from available deploy providers
- `promptWorkCreation()`: collect name, slug, description, and owner or organization
- `promptSlugConflictResolution()`: handle slug conflicts with a suggested alternative
- `formatSelectedWork()`: format work display with role badge

The same file exports `canEdit(role)` (`owner`, `manager` or `editor`) and `canDelete(role)` (`owner` only).

### GeneratePromptService

Provides generation-specific prompts:

- `promptPipelineSelection()`: select a generation pipeline from available options
- `promptIndividualProviders()`: select providers per category based on schema
- `promptRequiredFields()`: collect name and prompt
- `promptDynamicFields()`: collect plugin-specific configuration from schema
- `promptGenerationOptions()`: choose generation method and pull request option
- `displayGenerationSummary()`: print a formatted summary of all generation parameters
