---
id: internal-cli
title: Internal CLI Reference
sidebar_label: Internal CLI
sidebar_position: 5
---

# Internal CLI Reference

The internal CLI (`@ever-works/cli`, in `apps/internal-cli`) is a private NestJS command-line tool built with [nest-commander](https://docs.nestjs.com/recipes/nest-commander). Unlike the [public CLI](./index.md), which calls the API over HTTP, the internal CLI loads the agent services in its own process and works on its own database. It is meant for local development, self-hosted experiments and one-off operational tasks.

Its command tree is `config`, `work`, `serve` and `backfill`. The bundled build declares the binary `ew`, and the CLI's own messages use that name (`apps/internal-cli/src/config/constants.ts`).

## Architecture

```
apps/internal-cli/
  src/
    main.ts                           # Loads ~/.ever-works/config.json into the environment, then runs the CLI
    cli.module.ts                     # Root NestJS module (CLIModule)
    local-event-emitter.module.ts     # Global EventEmitter2 provider
    config/
      config.service.ts               # Reads and writes ~/.ever-works/config.json
      config.module.ts
    commands/
      config/
        config.command.ts             # config group
        setup.subcommand.ts           # Interactive setup wizard
        show.subcommand.ts            # Print the configuration, secrets masked
        test.subcommand.ts            # Test the AI, git, deploy and Tavily connections
        set.subcommand.ts             # Set one key
        unset.subcommand.ts           # Remove one key
        switch-ai.subcommand.ts       # List the configured AI provider plugins
        ai-providers/                 # AI provider registry used by setup
        prompts/                      # Git, deployment, AI provider and search prompts
      work/
        work.command.ts               # work group
        create.subcommand.ts
        list.subcommand.ts
        generate.subcommand.ts
        update.subcommand.ts
        submit-item.subcommand.ts
        remove-item.subcommand.ts
        regenerate-markdown.subcommand.ts
        update-website.subcommand.ts
        deploy.subcommand.ts
        delete.subcommand.ts
        config-check.service.ts       # Stops a command when the configuration is missing or invalid
        work-prompt.service.ts        # Shared Work selection prompts
      serve/
        serve.command.ts              # Local API server
      backfill/
        backfill.command.ts           # backfill group
        backfill-managed-subdomain.subcommand.ts
    works/
      works.controller.ts             # Routes served by `serve`
      cli-token.guard.ts              # Per-start token check on every request
      serve-token.service.ts          # Writes and removes ~/.ever-works/serve-token
```

## Module Dependencies

The `CLIModule` imports the agent stack for direct database and service access:

```typescript
@Module({
	imports: [
		CacheFactory.TypeORM({ isGlobal: true }),
		DatabaseConfigurations.cli(),
		LocalEventEmitterModule,
		AgentPluginsModule.forRoot(),
		ConfigModule,
		DatabaseModule,
		DataGeneratorModule,
		ItemsGeneratorModule,
		MarkdownGeneratorModule,
		WebsiteGeneratorModule,
		FacadesModule,
		WorkModule
	],
	providers: [DatabaseInitService, ...ConfigCommands, ...WorkCommands, ...ServeCommands, ...BackfillCommands]
})
export class CLIModule implements OnApplicationBootstrap {
	async onApplicationBootstrap(): Promise<void> {
		await this.pluginBootstrap.bootstrap();
	}
}
```

On startup, `PluginBootstrapService` initializes all registered plugins before any command runs.

### Database

`DatabaseConfigurations.cli()` sets `APP_TYPE=cli` and `DATABASE_TYPE=sqlite` in the process environment. With SQLite and no `DATABASE_PATH`, the database file is `~/.ever-works/ever-works.db`.

Because `APP_TYPE` is `cli`, `DatabaseInitService` calls TypeORM `synchronize()` on every start, which alters the schema to match the entities and can drop columns. Never point the internal CLI at a database that holds real data; the API's schema changes go through migrations only.

## Configuration

The configuration lives in `~/.ever-works/config.json`, written with mode `0600`. `ew config setup` creates it, and you can also edit it by hand.

At start, `main.ts` copies the keys of that file into the process environment, but only the keys on this list; any other key is ignored:

| Area            | Keys                                                                                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application     | `APP_TYPE`                                                                                                                                                                                                                                     |
| Git provider    | `GIT_PROVIDER`, `GIT_TOKEN`, `GIT_OWNER`, `GIT_NAME`, `GIT_EMAIL`                                                                                                                                                                              |
| Deployment      | `DEPLOY_PROVIDER`, `DEPLOY_TOKEN`                                                                                                                                                                                                              |
| AI providers    | `PLUGIN_OPENROUTER_API_KEY`, `PLUGIN_OPENAI_API_KEY`, `PLUGIN_GOOGLE_API_KEY`, `PLUGIN_ANTHROPIC_API_KEY`, `PLUGIN_GROQ_API_KEY`, `PLUGIN_OLLAMA_BASE_URL`, and the matching `PLUGIN_<PROVIDER>_DEFAULT_MODEL` for each of those six providers |
| Search services | `EXTRACT_CONTENT_SERVICE`, `WEB_SEARCH_SERVICE`, `PLUGIN_TAVILY_API_KEY`                                                                                                                                                                       |
| Database        | `DATABASE_TYPE`, `DATABASE_IN_MEMORY`, `DATABASE_LOGGING`                                                                                                                                                                                      |

`GIT_PROVIDER` defaults to `github`. When `GH_APIKEY` or `GH_OWNER` is not already set, they are filled from `GIT_TOKEN` and `GIT_OWNER`.

Every `work` command and `serve` checks the configuration first and exits with code `1` when the file is missing or when `GIT_TOKEN`, `GIT_OWNER`, `GIT_NAME` or `GIT_EMAIL` is empty. A missing AI provider key does not stop them; only `config setup` warns about it.

The AI step of `config setup` saves each provider's key, model and base URL as `PLUGIN_<PROVIDER>_API_KEY`, `PLUGIN_<PROVIDER>_DEFAULT_MODEL` and `PLUGIN_<PROVIDER>_BASE_URL`, so the ones on the list above are loaded. Of the AI providers, only the OpenRouter plugin reads its key and model from the environment; the others take theirs from plugin settings. A rerun of setup still offers the values an older setup saved as `OPENAI_API_KEY`, `OPENAI_MODEL` and so on.

## Command Groups

Running a group without a subcommand prints its list of subcommands.

### `config`

Configuration management for the internal CLI.

| Subcommand          | What it does                                                                                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup`             | Interactive wizard: git provider, deployment provider, AI providers, then search services. If a configuration exists, it asks before overwriting and offers the current values as defaults; leaving an API key prompt empty, the Tavily one included, keeps the saved key. Exits `1` if setup fails. |
| `show`              | Prints the configuration file path and its values by section, with tokens and keys masked                                                                                                                                                                                                            |
| `test`              | Tests the AI provider through the plugin system, the git provider API, and, when their tokens are set, the Vercel API (`DEPLOY_TOKEN`) and the Tavily API (`PLUGIN_TAVILY_API_KEY`). It does not test the database.                                                                                  |
| `set <key> <value>` | Sets one key. The key must be upper case with underscores. Some values are checked: `AI_DEFAULT_PROVIDER`, `EXTRACT_CONTENT_SERVICE` (`tavily` or `local`), `WEB_SEARCH_SERVICE` (`tavily`), `GIT_EMAIL`, and keys ending in `_TEMPERATURE`, `_MAX_TOKENS` or `_BASE_URL`.                           |
| `unset [key]`       | Removes one key after a confirmation prompt. Without a key, it lets you pick one from a list.                                                                                                                                                                                                        |
| `switch-ai`         | Lists the AI provider plugins that have a key (or, for Ollama, a base URL) in the configuration. It does not change anything: provider priority is managed in the plugin settings of the API and web app.                                                                                            |

### `work`

Work management commands. They run against the CLI's own database as a local user that the CLI creates or reuses from `GIT_OWNER` (or `GIT_NAME`) and `GIT_EMAIL`. All of them are interactive and take no arguments.

| Subcommand            | Description                                      |
| --------------------- | ------------------------------------------------ |
| `create`              | Create a new work                                |
| `list`                | List all works the local user owns or shares     |
| `generate`            | Generate data and create a repository for a work |
| `update`              | Update a work and its repository                 |
| `submit-item`         | Submit an item to a work                         |
| `remove-item`         | Remove an item from a work                       |
| `regenerate-markdown` | Regenerate markdown files for a work             |
| `update-website`      | Update the website repository for a work         |
| `deploy`              | Deploy the website for a work                    |
| `delete`              | Delete a work and its repositories               |

### `serve`

Starts a local HTTP server that exposes the same Work operations as the `work` commands.

| Option                | Default     | What it does                                                                               |
| --------------------- | ----------- | ------------------------------------------------------------------------------------------ |
| `-p, --port <number>` | `3100`      | Port to listen on, from 1 to 65535                                                         |
| `-h, --host <string>` | `127.0.0.1` | Host to bind to. A host that is not loopback is refused unless `--allow-remote` is passed. |
| `--allow-remote`      | off         | Allows a non-loopback host such as `0.0.0.0`, and prints a security warning                |

Loopback hosts are `localhost`, `::1`, `[::1]` and any `127.*` address.

Each start generates a random token and writes it to `~/.ever-works/serve-token` (mode `0600`). Every request must send it as `Authorization: Bearer <token>` or as an `X-EW-CLI-Token: <token>` header; any other request gets `401`. The token file is removed when the server stops on `Ctrl+C` or `SIGTERM`, or when it fails to start.

Request bodies that map to a DTO class are validated, and fields the DTO does not declare are rejected. Cross-origin browser requests are allowed only from the origins in `ALLOWED_ORIGINS` (comma-separated), or from `http://localhost:3000` and `http://127.0.0.1:3000` when it is not set.

| Method | Path                                 |
| ------ | ------------------------------------ |
| `GET`  | `/api/works` (`limit`, `offset`)     |
| `POST` | `/api/works`                         |
| `POST` | `/api/works/:id/generate`            |
| `POST` | `/api/works/:id/update`              |
| `POST` | `/api/works/:id/submit-item`         |
| `POST` | `/api/works/:id/remove-item`         |
| `POST` | `/api/works/:id/regenerate-markdown` |
| `POST` | `/api/works/:id/update-website`      |
| `POST` | `/api/works/:id/delete`              |
| `POST` | `/api/deploy/works/:id`              |
| `POST` | `/api/extract-item-details`          |

### `backfill`

One-off operational backfills. It has one subcommand today.

`backfill managed-subdomain` reads the DNS records of the managed Cloudflare zone, matches them to the Works whose deploy provider is `ever-works` or `k8s`, and fills `works.managedSubdomain`. It is a dry run by default and prints a summary (scanned, already set, matched, persisted, ambiguous, no candidate).

| Option      | What it does                                                             |
| ----------- | ------------------------------------------------------------------------ |
| `--write`   | Saves the matched values                                                 |
| `--dry-run` | States the default explicitly; it wins over `--write` if both are passed |

It needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID` in the environment, and reads the root domain from `EVER_WORKS_DOMAIN` (default `ever.works`). A failure sets exit code `1`.

## Differences from the Public CLI

| Aspect             | Public CLI (`ever-works-cli`)           | Internal CLI (`@ever-works/cli`)                                     |
| ------------------ | --------------------------------------- | -------------------------------------------------------------------- |
| **Binary**         | `ever-works`                            | `ew` (bundled build)                                                 |
| **Framework**      | Commander.js                            | nest-commander (NestJS)                                              |
| **Data access**    | REST API via HTTP                       | Agent services and its own database, in process                      |
| **Authentication** | Token stored by `ever-works auth login` | No sign-in: commands act as a local user built from the git settings |
| **Configuration**  | `~/.ever-works/.credentials.json`       | `~/.ever-works/config.json`                                          |
| **Distribution**   | Public npm package                      | Not published (`"private": true`), built from the monorepo           |
| **Use case**       | End-user CLI                            | Development, self-hosted experiments and operational backfills       |
| **Dependencies**   | API service client                      | Full agent stack (TypeORM, plugins)                                  |

## Running the Internal CLI

`nest-commander` ships no binary of its own, so build the CLI first:

```bash
# From the monorepo root: builds @ever-works/agent, compiles the CLI and bundles it
pnpm --filter @ever-works/cli build:cli

# Run a command
node apps/internal-cli/dist/cli.js --help
node apps/internal-cli/dist/cli.js config setup
node apps/internal-cli/dist/cli.js work list
```

`build:cli` (`apps/internal-cli/build.js`) builds the agent package, compiles the CLI with decorator metadata, bundles it with esbuild into `apps/internal-cli/dist/cli.js`, and writes a `package.json` next to it that declares the `ew` binary. `pnpm --filter @ever-works/cli build` runs `nest build` instead, which compiles to `apps/internal-cli/dist/` without bundling.
