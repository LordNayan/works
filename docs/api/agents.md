---
id: agents
title: Agents API
sidebar_label: Agents
sidebar_position: 40
---

# Agents API

User-defined AI Agents — the surface introduced in PR [#1017](https://github.com/ever-co/works/pull/1017)
("Agents / Skills / Tasks"). Each Agent carries an identity (`SOUL.md`),
a role (`AGENTS.md`), a heartbeat directive (`HEARTBEAT.md`), tools
(`TOOLS.md`), an agent.yml manifest, plus runtime settings (provider

- model, permissions, heartbeat cadence, budgets).

All routes are `@CurrentUser()`-scoped. Cross-user reads return 404
(no existence leak via 403 — `security-agents-skills-tasks.md §9`).
Two reads also return other people's Agents that the caller may see in
the active Organization: `GET /api/agents/:id`, and `GET /api/agents`
with `view=shared` or `view=organization`.

## CRUD

| Method | Path                     | Description                                 |
| ------ | ------------------------ | ------------------------------------------- |
| GET    | `/api/agents`            | List my Agents (scope/status/target/search) |
| POST   | `/api/agents`            | Create a new Agent (30/min)                 |
| GET    | `/api/agents/:id`        | Get one                                     |
| PATCH  | `/api/agents/:id`        | Partial update (30/min)                     |
| DELETE | `/api/agents/:id`        | Archive (soft); pass `?hard=true` to delete |
| POST   | `/api/agents/:id/pause`  | ACTIVE → PAUSED (30/min)                    |
| POST   | `/api/agents/:id/resume` | PAUSED/ERROR → ACTIVE (30/min)              |

## Agent definition files

The 5 canonical files are stored inline on `agents.{soulMd, agentsMd,
heartbeatMd, toolsMd, agentYml}` for every scope (Phase 4 / ADR-008).
Mission/Work/Idea-scope Agents use the same columns: storing their files
in the scope repo at `.works/agents/<slug>/<file>` is not built yet, so
a read always answers `storage: "db"`.

| Method | Path                          | Description                                                                                    |
| ------ | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| GET    | `/api/agents/:id/files/:name` | Read one file. Returns `{name, body, hash, storage}`.                                          |
| PUT    | `/api/agents/:id/files/:name` | Replace one file body. Body: `{body, expectedHash?}`. 64 KB cap + secret-scan + ETag (60/min). |

## Export / import

Per-Agent JSON envelope round-trip (Phase 6a, N5 override).

| Method | Path                                                               | Description                                                                                               |
| ------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| GET    | `/api/agents/:id/export`                                           | Returns `AgentExportEnvelope` (identity / model / runtime / avatar / files / bindings / budget). (30/min) |
| POST   | `/api/agents/import?onConflict=&scope=&missionId=&ideaId=&workId=` | Import an envelope. Conflict modes: `skip` / `overwrite` / `rename` (default rename). (30/min)            |

## Notes

- Status transitions are guarded by the state-machine in
  `AgentsService.transition()`. Disallowed moves return 400.
- Activity-log rows, for the person who acted: `AGENT_CREATED`,
  `AGENT_PAUSED`, `AGENT_RESUMED`, `AGENT_ARCHIVED`, `AGENT_UNARCHIVED`,
  `AGENT_DELETED`, `AGENT_FILE_EDITED`, `AGENT_FILE_REVERTED`,
  `AGENT_BUDGET_EXCEEDED`, `AGENT_EXPORTED`, `AGENT_IMPORTED`,
  `AGENT_HEARTBEAT_COMPLETED`, `AGENT_HEARTBEAT_FAILED`,
  `AGENT_RUN_TRIGGERED`, `AGENT_RUN_FAILED`, `AGENT_RUN_CANCELLED`,
  `AGENT_TASK_ASSIGNED`, `AGENT_RUN_HELD` (an assignment queued behind a
  pause), `AGENT_RUNS_RELEASED`, `AGENT_COLLABORATOR_ENABLED`,
  `AGENT_COLLABORATOR_DISABLED`, `AGENT_COLLABORATOR_REMOVED` and
  `AGENT_COMPUTER_CONTROLLED`. `AGENT_FILE_REVERTED` is a save refused
  because the file changed elsewhere (status `failed`).
- `PATCH /api/agents/:id` writes no activity row: there is no
  `AGENT_UPDATED` type. File edits are `AGENT_FILE_EDITED`.
- `AGENT_HEARTBEAT_STARTED` and `AGENT_FILE_EDIT_FAILED` are defined but
  not written. Every heartbeat run already writes one row when it ends
  (`AGENT_HEARTBEAT_COMPLETED` or `AGENT_HEARTBEAT_FAILED`), and a cadence can fire
  every minute. Agent files are stored in the database, and an edit that
  is refused (name, size, a secret in the body) is answered to the caller
  instead of logged.
- Heartbeat dispatch lives in `agent-heartbeat-dispatcher.task.ts`
  (Trigger.dev cron). Per-Agent runs land in `agent-heartbeat.task.ts`
  with a CAS-claim on `agents.nextHeartbeatAt`.
