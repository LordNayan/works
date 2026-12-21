---
id: plugin-commands
title: 'CLI Plugin Commands'
sidebar_label: 'Plugin Commands'
sidebar_position: 6
---

# CLI Plugin Commands

The CLI provides two levels of plugin management: global user-level plugin configuration (`plugins`) and work-scoped plugin overrides (`work plugins`). Both commands present interactive, searchable interfaces for browsing, enabling, and configuring plugins.

Under `plugins` sit two more sets of non-interactive subcommands: the distribution subcommands (`catalog`, `install`, `uninstall`, `install-status`) and the `agent-plugins` group. See [Known Issue](#known-issue-the-non-interactive-subcommands-fail) before scripting them.

**Source:** `apps/cli/src/commands/plugins/` and `apps/cli/src/commands/work/plugins.ts`

## Command Tree

| Command                                        | Arguments and options                                                             | Interactive |
| ---------------------------------------------- | --------------------------------------------------------------------------------- | ----------- |
| `ever-works plugins`                           | `-c, --category <category>`                                                       | Yes         |
| `ever-works plugins catalog`                   | none                                                                              | No          |
| `ever-works plugins install <pluginId>`        | `--version <semver>`, `--integrity <sha512>`, `--source <source>` (default `npm`) | No          |
| `ever-works plugins uninstall <pluginId>`      | none                                                                              | No          |
| `ever-works plugins install-status <pluginId>` | none                                                                              | No          |
| `ever-works plugins agent-plugins list`        | `-s, --search <text>`                                                             | No          |
| `ever-works plugins agent-plugins findings`    | none                                                                              | No          |
| `ever-works plugins agent-plugins catalog`     | `-s, --search <text>`                                                             | No          |
| `ever-works plugins agent-plugins descriptor`  | `-o, --output <dir>`, `-u, --url <url>`                                           | No          |
| `ever-works work plugins`                      | none                                                                              | Yes         |

Every command requires stored credentials; without them it prints `Not authenticated. Please run "ever-works auth login" first.` and exits with code `1`.

## Global Plugin Management

```bash
ever-works plugins [options]
```

### Options

| Option                      | Description                                                             |
| --------------------------- | ----------------------------------------------------------------------- |
| `-c, --category <category>` | Filter plugins by category (e.g. `search`, `ai-provider`, `deployment`) |

### Interactive Flow

```mermaid
graph TD
    A[ever-works plugins] --> B[Load plugins]
    B --> C[Search/browse plugins by category]
    C --> D{Select plugin}
    D --> E[View plugin details]
    E --> F{Choose action}
    F -->|Enable| G[Prompt missing required settings]
    F -->|Disable| H[Confirm disable]
    F -->|Configure| I[Prompt all settings]
    G --> J[Auto-enable for works?]
    J --> K[Save and refresh]
    H --> K
    I --> K
```

The plugin list (`Search plugins:`) is grouped by category and supports type-ahead search. Each row shows a filled dot when the plugin is enabled and an empty one when it is not, then its name and its description (or its ID when it has none). Typing filters on that text, the category name and the plugin ID; the filtered rows also show the category. `Exit` leaves the command.

After each action the CLI reloads the list, without the `--category` filter, and shows the same plugin again; `Back` returns to the list.

### Plugin Detail View

When a plugin is selected, the CLI displays:

| Field    | Description                                          |
| -------- | ---------------------------------------------------- |
| ID       | Plugin identifier                                    |
| Version  | Semantic version                                     |
| Category | Plugin category (e.g. `search`, `ai-provider`)       |
| Status   | `System`, `Enabled`, or `Disabled`                   |
| About    | Plugin description                                   |
| Provides | Capability list (e.g. `search`, `content-extractor`) |
| Settings | Field count and required count                       |

### Enable Flow

Enabling a plugin follows this sequence:

1. **Check required settings**: uses `getRequiredFields()` and `validateRequiredSettings()` from `@ever-works/plugin/api` to determine if mandatory fields are missing from the stored settings.
2. **Prompt missing settings**: if required fields are missing, `PluginSettingsPromptService` collects them before enabling.
3. **Auto-enable for works**: asks `Auto-enable for all works?` (default No) and sets `autoEnableForWorks: true` when the answer is yes.
4. **API call**: sends settings and secret settings to `apiService.enablePlugin()`.

```typescript
// Enable data structure
{
  settings?: Record<string, unknown>;
  secretSettings?: Record<string, unknown>;
  autoEnableForWorks?: boolean;
}
```

System plugins cannot be enabled or disabled: the CLI does not offer either action for them.

### Disable Flow

Disabling prompts for confirmation (`Disable "<name>"?`, default No) before calling `apiService.disablePlugin()`. System plugins do not show the disable option.

### Configure Settings

The settings flow:

1. Fetches full plugin details (to load current settings).
2. Splits settings into regular and secret using `splitSettingsBySecret()`.
3. Prompts for each visible field using `PluginSettingsPromptService`.
4. Validates required fields and constraints.
5. Asks `Save settings?` (default Yes) and saves with `apiService.updatePluginSettings()`.

Settings can only be configured when the plugin is enabled, and only when the plugin has fields visible at the `global` or `user` scope.

## Distribution Subcommands

These four subcommands talk to the dynamic plugin distribution endpoints. They only find plugins to install when the platform runs with `PLUGIN_DISTRIBUTION_MODE=dynamic`; see [Plugins](../features/plugins.md).

| Command                             | API call                                    | What it prints                                                                                                                                                 |
| ----------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins catalog`                   | `GET /api/plugins/catalog`                  | One row per plugin: ID, install state, source, installed version and description. A degraded catalog is flagged; an empty one prints a hint about dynamic mode |
| `plugins install <pluginId>`        | `POST /api/plugins/:pluginId/install`       | The install row after the install                                                                                                                              |
| `plugins uninstall <pluginId>`      | `DELETE /api/plugins/:pluginId/install`     | The install row after the removal                                                                                                                              |
| `plugins install-status <pluginId>` | `GET /api/plugins/:pluginId/install-status` | The install row, and the install error when there is one                                                                                                       |

`install` sends `version` and `integrity` only when they are given, and `source` always (`npm` unless `--source github-packages` is passed). The help text gives `latest` as the version used without `--version`. Any failure prints the API's message and exits with code `1`.

## Agent Plugins Subcommands

`plugins agent-plugins` inspects packages in the Agent Plugins format (skills and MCP servers); see [Agent Plugins](../features/agent-plugins.md).

| Command                                          | API call                                       | What it does                                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `agent-plugins list [-s <text>]`                 | `GET /api/agent-plugins?search=<text>`         | Lists installed packages with their version, skills, MCP servers and finding counts, then rejected and shadowed package folders |
| `agent-plugins findings`                         | `GET /api/agent-plugins/findings`              | Lists every validation finding: severity, package, subject, message and code                                                    |
| `agent-plugins catalog [-s <text>]`              | `GET /api/agent-plugins/catalog?search=<text>` | Lists the skills the packages contribute, with the package each comes from                                                      |
| `agent-plugins descriptor [-o <dir>] [-u <url>]` | `GET /api/agent-plugins/descriptor?url=<url>`  | Writes the Ever Works MCP server as a package folder, `./ever-works-mcp` unless `--output` is given                             |

When the deployment reports the feature as off, `list` and `findings` print `Agent Plugins support is disabled on this deployment.` with a hint to set `FEATURE_AGENT_PLUGINS=true` (and `AGENT_PLUGINS_DIR` when packages are not in `/app/agent-plugins`).

`descriptor` writes the files the API returns as a folder, not an archive, and refuses any file name that would land outside the output folder. `--url` asks for a descriptor that points at a self-hosted MCP endpoint.

## Known Issue: the Non-Interactive Subcommands Fail

In this version of the CLI, all eight subcommands above (`catalog`, `install`, `uninstall`, `install-status` and the four `agent-plugins` ones) stop before sending their request. They call `get`, `post` or `delete` directly on the CLI's API service, which has no such methods, so each prints `An error occurred:` followed by an `is not a function` error and exits with code `1`. The API endpoints in the tables above are not affected and can be called directly.

## Settings Prompt Service

The `PluginSettingsPromptService` handles all interactive settings input. It extends `BasePromptService` from `@ever-works/cli-shared`.

**Source:** `apps/cli/src/commands/plugins/plugin-settings-prompt.service.ts`

### Field Type Handling

The checks run in this order; the first match decides the prompt.

| Schema Type           | Widget         | Prompt Style                                                                               |
| --------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| `string` + `x-secret` | none           | Password input (masked). When a value is already stored, leaving it empty keeps that value |
| `string`              | `model-select` | Fetches models from API, presents as list with context size                                |
| `string` + `enum`     | none           | Select list from enum values                                                               |
| `boolean`             | none           | Yes/No confirmation                                                                        |
| `number`              | none           | Numeric input with `minimum`/`maximum` validation                                          |
| `string` (default)    | none           | Text input                                                                                 |

### Model Selection

When a field uses the `model-select` widget, the prompt service:

1. Calls `apiService.listPluginModels(pluginId)` to fetch available models.
2. Caches the result per plugin ID for the rest of that settings prompt.
3. Displays models sorted alphabetically with context window size (e.g. `128K ctx`, `1.0M ctx`).
4. Adds the current value if it is not in the fetched list (marked as `(current)`).
5. Offers an "Enter custom model ID" option for unlisted models.

```mermaid
graph TD
    A[model-select field] --> B{Models cached?}
    B -->|Yes| D[Show model list]
    B -->|No| C[Fetch from API]
    C --> D
    D --> E{User selection}
    E -->|Listed model| F[Return model ID]
    E -->|Custom| G[Text input for model ID]
    G --> F
```

If the API call fails or returns no models, the prompt warns and falls back to a plain text input.

### Conditional Fields

The service supports `showIf` conditions on schema properties:

```typescript
if (prop.showIf) {
	const refValue = settings[prop.showIf.field] ?? secretSettings[prop.showIf.field];
	if (refValue !== prop.showIf.value) continue; // skip this field
}
```

This allows plugins to show fields conditionally based on other setting values.

### Validation

After collecting all fields, two validations run:

| Validation                      | Source                   | Behavior on Failure                   |
| ------------------------------- | ------------------------ | ------------------------------------- |
| `validateRequiredSettings()`    | `@ever-works/plugin/api` | Lists missing fields, offers retry    |
| `validateSettingsConstraints()` | `@ever-works/plugin/api` | Lists constraint errors, offers retry |

Declining the retry cancels the prompt, and nothing is saved. Settings are sanitized with `sanitizeSettingsForSave()` before returning.

## Work Plugin Management

```bash
ever-works work plugins
```

This command manages plugins at the work level. Work-scoped settings override user-level settings, and plugins can be individually enabled or disabled per work.

### Interactive Flow

```mermaid
graph TD
    A[ever-works work plugins] --> B[Select work]
    B --> C[Check edit permissions]
    C --> D[Load work plugins]
    D --> E[Show active capability providers]
    E --> F[Select plugin]
    F --> G{Choose action}
    G -->|Enable| H[Select capability if multi-cap]
    G -->|Disable| I[Confirm disable]
    G -->|Set capability| J[Choose active capability]
    G -->|Configure| K[Prompt work settings]
    H --> L[Save and refresh]
    I --> L
    J --> L
    K --> L
```

The plugin list (`Select a plugin to manage:`) shows a filled dot for plugins enabled on the work, the active capabilities in brackets, and the category. The detail view shows the ID, the category, whether the plugin is enabled for you (`User`) and for the work (`Work`), and its active capabilities.

### Capability Providers Display

Before the plugin list, the command shows the current active provider for each capability:

```
  Active Providers
  ──────────────────────────────────────────────────
  search → exa
  ai-provider → openai
  deployment → vercel
```

### Work Plugin Actions

| Action                  | Description                                                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enable for work         | Enables the plugin at work scope. If the plugin has multiple capabilities, prompts for which one to activate. Not offered for system plugins.                   |
| Disable for work        | Disables the plugin at work scope with confirmation. Not offered for system plugins.                                                                            |
| Set active capability   | Shown when a plugin provides more than one capability. Switches which capability is active.                                                                     |
| Configure work settings | Prompts for work-scoped settings. Shown when the plugin has fields visible at the `global` or `work` scope, and usable once the plugin is enabled for the work. |

### Settings Inheritance

Work settings inherit from user-level settings. The command loads your user-level plugin (`getPlugin()`) and passes its settings as the fallback:

```typescript
const promptService = new PluginSettingsPromptService();
const result = await promptService.promptSettings({
	pluginId: plugin.pluginId,
	schema: plugin.settingsSchema,
	currentSettings: regular,
	currentSecretSettings: secret,
	scope: 'work',
	scopes: ['global', 'work'],
	fallbackSettings: userPlugin.settings // inherited defaults
});
```

When `scope` is `'work'` and an inherited value exists, the prompt displays it (secret values as `••••`):

```
  Inherited: gpt-6-astra
```

Each prompt offers the work value, else the inherited value, else the schema default, as its default answer. Pressing Enter on an empty line accepts that default, so an inherited value is then saved as a work value. To clear a text field and inherit again, press Backspace on the empty line to drop the default, then Enter: the empty answer is sent as `null`, the value that clears a work override. An empty secret keeps the stored work secret.

A required field counts as set when it has an inherited value. The command asks `Save work settings?` (default Yes) before saving.

### Permission Check

`work plugins` requires the `editor` role or higher on the selected work (`owner`, `manager` or `editor`). The `canEdit()` function validates the user's role:

```typescript
if (!canEdit(role)) {
	console.log('You do not have permission to perform this action.');
	console.log(`Your role: ${role}. Required: editor or higher.`);
	return;
}
```

`ever-works plugins` has no role check: it changes the signed-in user's own plugin settings.

## API Methods Used

| Method                                             | Command                   | Endpoint                                               |
| -------------------------------------------------- | ------------------------- | ------------------------------------------------------ |
| `getPlugins(options?)`                             | `plugins`                 | `GET /api/plugins?category=<category>`                 |
| `getPlugin(pluginId)`                              | `plugins`, `work plugins` | `GET /api/plugins/:pluginId`                           |
| `enablePlugin(pluginId, data)`                     | `plugins`                 | `POST /api/plugins/:pluginId/enable`                   |
| `disablePlugin(pluginId)`                          | `plugins`                 | `POST /api/plugins/:pluginId/disable`                  |
| `updatePluginSettings(pluginId, data)`             | `plugins`                 | `PATCH /api/plugins/:pluginId/settings`                |
| `listPluginModels(pluginId)`                       | `plugins`, `work plugins` | `GET /api/plugins/:pluginId/models`                    |
| `getWorkPlugins(workId)`                           | `work plugins`            | `GET /api/works/:workId/plugins`                       |
| `enableWorkPlugin(workId, pluginId, data)`         | `work plugins`            | `POST /api/works/:workId/plugins/:pluginId/enable`     |
| `disableWorkPlugin(workId, pluginId)`              | `work plugins`            | `POST /api/works/:workId/plugins/:pluginId/disable`    |
| `setWorkPluginCapability(workId, pluginId, cap)`   | `work plugins`            | `POST /api/works/:workId/plugins/:pluginId/capability` |
| `updateWorkPluginSettings(workId, pluginId, data)` | `work plugins`            | `PATCH /api/works/:workId/plugins/:pluginId/settings`  |

The endpoints are described in [Plugins API Endpoints](../api/plugins-api.md).

## Utility Functions

The CLI plugin commands rely on shared utilities from `@ever-works/plugin/api`:

| Function                                                           | Purpose                                                                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `getVisibleProperties(schema, scopes)`                             | Returns schema properties visible at the given scopes: drops hidden fields and fields whose `scope` (default `global`) is not listed |
| `getRequiredFields(schema, scopes)`                                | Returns field names that are required at the given scopes                                                                            |
| `validateRequiredSettings(regular, secret, schema, scopes, scope)` | Returns the missing required fields and unmet required groups; at work scope an inherited value counts as set                        |
| `splitSettingsBySecret(settings, schema, scopes)`                  | Splits a flat settings object into `{ regular, secret }` based on `x-secret` markers                                                 |
| `sanitizeSettingsForSave(settings, scope)`                         | Drops masked `••••` placeholders, turns `undefined` into `null`, and at work scope turns an empty string into `null`                 |
| `validateSettingsConstraints(merged, props)`                       | Checks `minimum` and `maximum` on numbers, and `minLength`, `maxLength` and `pattern` on strings                                     |
