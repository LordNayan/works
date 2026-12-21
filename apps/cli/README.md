# Ever Works CLI

The command-line interface for Ever Works - Open Work Builder Platform.

## Installation

```bash
npm install -g ever-works-cli
```

Requires Node.js 20 or later. The package installs one binary, `ever-works`.

## Usage

```bash
ever-works --help
ever-works auth login --api-url https://api.ever.works
```

Every command and group accepts `--help`, for example `ever-works fleet commands run --help`.

## Commands

- `ever-works auth` - Sign in (browser, pasted token or Ever ID code), check the session, sign out
- `ever-works work` - Create, generate, update, deploy and delete works; submit and remove items; register a repository
- `ever-works plugins` - Browse, enable and configure plugins
- `ever-works kb` - List, read, upload and lock Knowledge Base documents of a work
- `ever-works fleet` - Your computers: sessions, commands, checkouts, logs, services, Docker, ports, schedules, virtual and cloud computers, usage, Actions runners
- `ever-works completion <bash|zsh|fish>` - Print a shell completion script

Documentation: [docs.ever.works/cli](https://docs.ever.works/cli/)

Website: [ever.works](https://ever.works)
