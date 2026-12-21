---
id: index
title: CLI Overview
sidebar_label: Overview
sidebar_position: 1
description: The ever-works CLI at a glance, the six command groups (auth, work, plugins, fleet, completion, kb), the published version and Node requirement, and how the API URL is actually resolved.
---

# Ever Works CLI

The **Ever Works CLI** (`ever-works-cli`) is a command-line interface that allows you to interact with the Ever Works Platform directly from your terminal. It provides commands for managing works, authentication, content generation, the Knowledge Base, and the computers you enrolled in Fleet.

It installs a single binary, `ever-works`, and talks to the same REST API the dashboard uses, signed in as you. Six command groups are wired in `apps/cli/src/main.ts`: **`auth`**, **`work`**, **`plugins`**, **`fleet`**, **`completion`** and **`kb`**. Anything the CLI has not grown a command for is still reachable over the [API](../api/index.md), the [MCP server](../features/mcp-server.md), or the dashboard.

For a step-by-step walkthrough from install to a deployed site, follow the [CLI Quickstart](../guides/cli-quickstart.md).

## At a glance

| Item             | Value                                                             |
| ---------------- | ----------------------------------------------------------------- |
| npm package      | `ever-works-cli`                                                  |
| Version          | `0.1.5`                                                           |
| Binary           | `ever-works`                                                      |
| Node.js          | `>=20.0.0` (the bundle is built for the `node20` target)          |
| License          | MIT                                                               |
| Command groups   | `auth`, `work`, `plugins`, `fleet`, `completion`, `kb`            |
| Credentials file | `~/.ever-works/.credentials.json` (file `0600`, directory `0700`) |
| Source           | `apps/cli` in the Ever Works monorepo                             |

## Installation

You can install the CLI globally using npm:

```bash
npm install -g ever-works-cli
```

Or run it directly via npx:

```bash
npx ever-works-cli <command>
```

Confirm the install with `ever-works --version`, which prints the published package version (`0.1.5`).

## Basic Usage

The CLI uses the `ever-works` command. To see the available commands:

```bash
ever-works --help
```

Output:

```text
Usage: ever-works [options] [command]

Ever Works CLI - Open Work Builder Platform

Options:
  -V, --version       output the version number
  -h, --help          display help for command

Commands:
  auth                Authentication commands
  work                Work management commands
  plugins [options]   Manage plugins
  fleet               Your computers
  completion <shell>  Print a shell completion script (bash, zsh or fish)
  kb                  Knowledge Base commands (list, get, upload, lock, unlock)
  help [command]      display help for command
```

Running `ever-works` with no arguments prints the same help on stderr and exits `1`; `ever-works --help` prints it on stdout and exits `0`. Running `ever-works work` with no subcommand prints that group's own menu of thirteen commands and exits `0`; the other groups (`auth`, `plugins agent-plugins`, `fleet` and its families, `kb`) print their help and exit `1`. Every group accepts `--help`, and so does every subcommand: `ever-works kb upload --help`.

## Command groups

| Group        | Invoke                                    | Covers                                                                                                                                                      | Reference                                                      |
| ------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `auth`       | `ever-works auth …`                       | Browser (OAuth), manual or Ever ID login, session status, logout                                                                                            | [Auth Commands](./auth-commands.md)                            |
| `work`       | `ever-works work …`                       | Create, generate, update, deploy and delete a Work; submit and remove items; register a repository                                                          | [Work Commands](./work-commands.md)                            |
| `plugins`    | `ever-works plugins …`                    | Browse, enable and configure plugins; distribution and Agent Plugins subcommands                                                                            | [Plugin Commands](./plugin-commands.md)                        |
| `kb`         | `ever-works kb …`                         | List, read, upload and lock Knowledge Base documents on a Work                                                                                              | [MCP & CLI Reference](../kb/mcp-cli-reference.md)              |
| `fleet`      | `ever-works fleet …`                      | Your computers: status, nodes, sessions, commands, checkouts, logs, services, Docker, ports, schedules, virtual and cloud computers, usage, Actions runners | [Command Reference](./commands.md#fleet-fleet)                 |
| `completion` | `ever-works completion <bash\|zsh\|fish>` | Shell completion for every command above                                                                                                                    | [Command Reference](./commands.md#shell-completion-completion) |

Most `work` and `plugins` commands are **interactive**: they prompt with a searchable list instead of taking flags, so they will hang on a non-TTY. The non-interactive subset (`work list`, `work register`, all of `kb`, `fleet` except `session attach`, `completion`, `auth status`, `auth logout`) is the part you can safely put in a script; see [Scripting the CLI](../guides/cli-quickstart.md#scripting-the-cli). A `fleet` command that takes `--yes` asks for its confirmation only on a terminal; in a script, pass the confirmation flag (`--yes`, `--confirm-name`, or `--confirm` for checkouts), or the command exits without doing anything.

### `auth`

| Command                  | Options                                    | What it does                                                                                                           |
| ------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `ever-works auth login`  | `--api-url <url>`, `--manual`, `--ever-id` | OAuth in the browser by default; `--manual` prompts for a pasted token; `--ever-id` shows a code to approve at Ever ID |
| `ever-works auth logout` | none                                       | Deletes `~/.ever-works/.credentials.json`                                                                              |
| `ever-works auth status` | none                                       | Prints the stored identity, API URL and token expiry when known, then verifies the token against the API               |

### `work`

| Command                               | Arguments and options                                                                                                                          | What it does                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `ever-works work create`              | interactive                                                                                                                                    | Creates a Work and its repository                                  |
| `ever-works work list`                | `--limit <limit>` (default `20`)                                                                                                               | Lists the Works you own or share                                   |
| `ever-works work generate`            | interactive                                                                                                                                    | Starts the content-generation pipeline for a Work                  |
| `ever-works work status`              | interactive                                                                                                                                    | Shows the current pipeline state for a Work                        |
| `ever-works work update`              | interactive                                                                                                                                    | Updates a Work and syncs its repository                            |
| `ever-works work update-website`      | interactive                                                                                                                                    | Updates only the website repository                                |
| `ever-works work deploy`              | interactive                                                                                                                                    | Triggers a deployment of the Work's website                        |
| `ever-works work submit-item`         | interactive                                                                                                                                    | Submits a single item to a Work                                    |
| `ever-works work remove-item`         | interactive                                                                                                                                    | Removes an item from a Work                                        |
| `ever-works work regenerate-markdown` | interactive                                                                                                                                    | Regenerates the Work's readme markdown                             |
| `ever-works work plugins`             | interactive                                                                                                                                    | Enables, disables and configures plugins for one Work              |
| `ever-works work delete`              | interactive                                                                                                                                    | Deletes a Work                                                     |
| `ever-works work register`            | `--repo <url>` (required), `--github-token <token>`, `--email`, `--agent-id`, `--webhook-url`, `--subdomain`, `--idempotency-key`, `--api-url` | Zero-friction registration from a repo carrying `.works/works.yml` |

`work register` is the only fully non-interactive `work` command. It falls back to `$GITHUB_TOKEN` when `--github-token` is omitted, and refuses to send that token over plain `http:` to anything but a loopback host.

### `plugins`

| Command                                        | Arguments and options                                                                           | What it does                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `ever-works plugins`                           | `-c, --category <category>`                                                                     | Searchable browser: enable, disable and configure your plugins |
| `ever-works plugins catalog`                   | none                                                                                            | Lists distributable plugins offered by the registry            |
| `ever-works plugins install <pluginId>`        | `--version <semver>`, `--integrity <sha512>`, `--source <npm\|github-packages>` (default `npm`) | Installs a distributable plugin                                |
| `ever-works plugins uninstall <pluginId>`      | none                                                                                            | Uninstalls a distributable plugin                              |
| `ever-works plugins install-status <pluginId>` | none                                                                                            | Shows the install-lifecycle row for a plugin                   |
| `ever-works plugins agent-plugins list`        | `-s, --search <text>`                                                                           | Lists installed Agent Plugins packages                         |
| `ever-works plugins agent-plugins findings`    | none                                                                                            | Shows every validation finding across installed packages       |
| `ever-works plugins agent-plugins catalog`     | `-s, --search <text>`                                                                           | Shows the skills these packages contribute to the catalog      |
| `ever-works plugins agent-plugins descriptor`  | `-o, --output <dir>`, `-u, --url <url>`                                                         | Writes the Ever Works MCP server as an Agent Plugins package   |

The distribution subcommands only find plugins to install when the platform runs in dynamic plugin mode (`PLUGIN_DISTRIBUTION_MODE=dynamic`). In this version, those four subcommands and the four `agent-plugins` ones stop with an `is not a function` error before sending their request, and exit `1`; call the API endpoints directly for now. See [Known Issue](./plugin-commands.md#known-issue-the-non-interactive-subcommands-fail).

### `kb`

| Command                                    | Arguments and options                                                                                       | What it does                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `ever-works kb list <workId>`              | `--class <class>`, `--tag <tag>`, `--q <query>`, `--limit <n>` (default `20`), `--offset <n>` (default `0`) | Lists Knowledge Base documents, with blended search    |
| `ever-works kb get <workId> <idOrPath>`    | `--json`                                                                                                    | Prints a document as rendered markdown, or the raw DTO |
| `ever-works kb upload <workId> <filePath>` | `--title <title>`, `--class <class>`                                                                        | Uploads a local file into the Work's Knowledge Base    |
| `ever-works kb lock <workId> <idOrPath>`   | `--mode <full\|content>` (required)                                                                         | Locks a document, fully or content-only                |
| `ever-works kb unlock <workId> <idOrPath>` | none                                                                                                        | Removes the lock                                       |

`<idOrPath>` accepts either the document UUID or its path, for example `runbooks/deploy.md`.

### `fleet`

`ever-works fleet` reaches the computers you enrolled in Fleet, or that are shared with you, with the same routes and refusals as the Fleet pages of the web app and the MCP server. Its families are `status`, `nodes`, `session`, `commands`, `checkouts`, `logs`, `services`, `processes`, `docker`, `ports`, `operations`, `tools`, `schedules`, `tasks`, `virtual`, `cloud`, `usage` and `runners`.

Every fleet command except `session attach` accepts `--json`; computers are named with `--on <id or name>`; exit codes are `0` success, `1` failed or refused, `2` a bad value or a missing `--yes` or `--confirm-name`, and `124` timed out. The full list of commands and options is in the [Command Reference](./commands.md#fleet-fleet), and what each family does is in [Fleet](../features/fleet.md).

### `completion`

`ever-works completion bash`, `zsh` or `fish` prints a completion script built from the commands this CLI registers. It needs no session and sends nothing anywhere.

## Configuration

By default, the CLI tries to connect to the platform API at `http://localhost:3100`. You can override this during login:

```bash
ever-works auth login --api-url https://api.your-platform.com
```

More precisely, `--api-url` defaults to the `API_URL` value **compiled into the build**. The source default is `http://localhost:3100` (`apps/cli/src/utils/constants.ts`), and `apps/cli/build.js` inlines whatever `$API_URL` and `$WEB_URL` are set at build time, so a build produced for the hosted platform ships hosted defaults, while the repo default targets a local stack. Point it at the hosted API explicitly with:

```bash
ever-works auth login --api-url https://api.ever.works
```

How the API URL is resolved, in order:

| Source                            | Applies to                    | Notes                                                               |
| --------------------------------- | ----------------------------- | ------------------------------------------------------------------- |
| `credentials.apiUrl`              | every authenticated request   | Written at login; the HTTP client switches the base URL to it       |
| `--api-url`                       | `auth login`, `work register` | Sets the URL for that command and, on login, for the stored session |
| `$EVER_WORKS_API_URL`             | `work register` only          | Read from the environment; falls back to `https://api.ever.works`   |
| `API_URL` compiled into the build | everything else               | Repo default `http://localhost:3100`                                |

Two details worth knowing:

- **Pass the origin only.** Use `https://api.ever.works`, not `https://api.ever.works/api`. The HTTP client adds `/api` only when the URL does not already end with it, but `work register` appends `/api/register-work` to the URL as given, so an `/api` suffix there sends the request to `/api/api/register-work`.
- **Tokens are never sent in cleartext off-box.** The shared HTTP client, the Ever ID login and `work register` all refuse to send a token when the URL is `http:` and the host is not loopback. Use an `https://` URL for anything remote.

Credentials live in `~/.ever-works/.credentials.json`, written with mode `0600` inside a `0700` directory. They are validated on every load: an empty file, or a JWT whose time is over, is removed and you are asked to log in again. Requests time out after 30 seconds, and any `401` prints `Authentication failed. Please login again with "ever-works auth login".` before exiting `1`.

The `WEB_URL` compiled into the build decides which web app the OAuth page opens against (repo default `http://localhost:3000`); there is no flag for it.

## Prerequisites

- **Node.js** v20 or higher: the published package declares `engines.node: ">=20.0.0"` and the bundle targets `node20`
- A running instance of the **Ever Works Platform API** (locally or remote)
- A **git provider** connected in the dashboard at `/settings/plugins/git-provider` before `work create` or `work generate`
- An **AI provider** connected at `/settings/plugins/ai-provider` before `work generate`
- The **editor** role or higher on a Work for write commands; `work delete` is owner-only

## How to install and run your first command

1. Install the binary and confirm the version: `npm install -g ever-works-cli && ever-works --version`.
2. In the dashboard, open `/settings/plugins/git-provider` and enable a git provider, then `/settings/plugins/ai-provider` and enable an AI provider with your key.
3. Sign in: `ever-works auth login --api-url https://api.ever.works`. A browser tab opens, you authenticate, and the success page closes itself after 15 seconds.
4. Verify the session: `ever-works auth status`. It prints your email and the API URL (and the remaining token lifetime when the token carries one), then checks the token against the API.
5. List what you already have: `ever-works work list --limit 5`.
6. Create a Work: `ever-works work create`, answering the prompts for name, slug and repository.
7. Generate its content: `ever-works work generate`, then poll with `ever-works work status` or watch the run at `/works/:id` in the dashboard.
8. Publish it: `ever-works work deploy`.
9. Optionally seed its Knowledge Base: `ever-works kb upload <workId> ./brand/voice.md --class brand`.

## What the CLI does not cover yet

The command tree is `auth`, `work`, `plugins`, `kb`, `fleet` and `completion`. There are no commands to manage Agents, Missions, Ideas, Teams or Memory; Tasks appear only where Fleet hands one to a computer (`fleet tasks handoff-options`, `fleet session start --task`). There is no `work import`, and no `kb create` / `kb update`. Drive those from the dashboard, the [API](../api/index.md), or the [MCP server](../features/mcp-server.md). `auth login --manual` accepts a session token or a platform API key. The full list of gaps, each with its supported alternative, is in [CLI Quickstart](../guides/cli-quickstart.md#what-the-cli-cannot-do-yet).

## Related

- [CLI Quickstart](../guides/cli-quickstart.md) · [CLI Commands](./commands.md) · [Auth Commands](./auth-commands.md) · [Work Commands](./work-commands.md)
- [Plugin Commands](./plugin-commands.md) · [Generation Commands](./generation-commands.md) · [Internal CLI Reference](./internal-cli.md)
- [Fleet](../features/fleet.md) · [Fleet Agent Tools](../features/fleet-agent-tools.md) · [Ever ID](../features/ever-id.md)
- [Knowledge Base: MCP & CLI Reference](../kb/mcp-cli-reference.md) · [Knowledge Base: User Guide](../kb/user-guide.md) · [Knowledge Base & Memory](../features/knowledge-base.md)
- [API Overview](../api/index.md) · [MCP Server](../features/mcp-server.md) · [MCP Server Setup](../guides/mcp-server-setup.md) · [Plugins](../features/plugins.md)
- [Creating a Work](../features/creating-a-work.md) · [Self-Host with Docker & Kubernetes](../guides/self-host-docker-kubernetes.md)
