---
id: agents
title: Agents (Your AI Employees)
sidebar_label: Agents
description: Named, persistent AI workers with a scope, heartbeat, budget, guardrails and a tabbed workbench — how to create, run, rehearse and drive them from the dashboard, the platform chat and the REST API.
---

# Agents (Your AI Employees)

An **Agent** is a named, persistent AI worker you create inside Ever Works — a "CEO", a "VP of Engineering", a "Researcher", a "PR Reviewer". Agents are how Ever Works stops being a one-shot builder and starts behaving like a team that keeps working: they run on a schedule, react to tasks, write content, improve code, and hand work to each other — 24/7, on the Missions, Ideas, and Works you give them.

If a [Work](./creating-a-work.md) is the thing being built and a [Mission](./missions.md) is the goal, an **Agent is the worker** that pushes both forward when you're not watching.

## The Work Agent vs. your own Agents

Ever Works ships with two complementary layers:

| Layer                     | What it is                                                                                               | When it runs                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Work Agent** (built-in) | The platform-managed engine that turns a Goal into [Ideas](./ideas.md) and Ideas into Works. Zero setup. | Always available — the default zero-friction path.       |
| **Agents** (you define)   | Named specialists you create, scope, and give a personality, a budget, and a schedule.                   | Optional, advanced — for users who want a standing team. |

The Work Agent stays the easy on-ramp. User-defined Agents are the layer you reach for when you want a _standing organization_ — a CEO that keeps every Mission on-roadmap, a Researcher that files findings every morning, a Reviewer that triages incoming community PRs.

## What an Agent has

Every Agent carries:

- **An identity** — a `name`, an optional `title`, and a `capabilities` description that says what it's for.
- **A scope** — exactly one of **Tenant**, **Mission**, **Idea**, or **Work**. Scope decides where the Agent shows up and what it's allowed to act on.
- **A provider + model** — defaults to your account default; override per Agent.
- **A heartbeat** — an optional cron cadence so the Agent wakes up and decides what to do next, even with nothing assigned.
- **A budget** — a per-Agent spend cap (hourly / daily / weekly / monthly / unlimited). No screen or API route sets one yet: the **Budgets** tab only shows it.
- **A permission set** — granular flags (`canAssignTasks`, `canEditAgentFiles`, `canCommitToRepo`, `canCreateAgents`, `canCallExternalTools`, …) that gate what tools the Agent may call. Every flag defaults to `false`.
- **An avatar** — initials, a curated icon, or an uploaded image.

### Agent scope

```mermaid
flowchart TD
    T[Tenant-scoped Agent<br/>e.g. CEO — available everywhere]
    M[Mission-scoped Agent<br/>e.g. Catnip Researcher — one Mission]
    I[Idea-scoped Agent<br/>scoped to a single Idea]
    W[Work-scoped Agent<br/>e.g. Blog Editor — one Work]
    T --> M --> I --> W
```

A **Tenant-scoped** Agent (like a CEO) is available across everything you own. A **Mission-scoped** Agent only appears inside that Mission. A **Work-scoped** Agent only acts on its one Work. An Agent can only create or assign work to scopes equal to or narrower than its own.

## Agents as an organization

Because Agents can create tasks for other Agents, you can model an actual company. A tenant-scoped **CEO** keeps the roadmap coherent; a **CTO** owns the technical Works; a **Lead Engineer** ships code; a **Researcher** feeds Ideas. They collaborate the way a real team does — through tasks and shared context, not magic.

Ready-made Agent definitions (CEO, CTO, and more) ship as templates from the [`ever-works/agents`](https://github.com/ever-works/agents) repository, and [Mission Templates](./mission-templates.md) can pre-declare the Agents a Mission needs so a brand-new Mission arrives already staffed.

## Agent definition files

An Agent's brain is five files. Today every Agent keeps them in the database, whatever its scope:

| File           | Purpose                                            |
| -------------- | -------------------------------------------------- |
| `SOUL.md`      | Who the Agent is — personality, principles, voice. |
| `AGENTS.md`    | Operating instructions and house rules.            |
| `HEARTBEAT.md` | What to do on a scheduled tick.                    |
| `TOOLS.md`     | Which tools the Agent leans on.                    |
| `agent.yml`    | Metadata (provider, idle behavior, avatar, …).     |

Every Agent keeps these in the database and serves them through `GET` / `PUT /api/agents/:id/files/:name`. You edit them in the Agent's **Instructions** tab (a five-tab markdown editor with autosave). The platform never auto-rewrites them — an Agent can only propose edits to its own files, only when `canEditAgentFiles` is on, and nothing changes until you approve the edit in your Inbox.

## Heartbeats — what an Agent does on an idle tick

Set a `heartbeatCadence` (a cron expression, or `manual`) and the Agent wakes on schedule. Even with nothing assigned, a heartbeat is **not** a no-op — the Agent is asked _"What's the next action you should take? Choose ONE."_ and may:

- **Create a task** (self-assigned or assigned to another Agent in scope),
- **Comment on an open task** it's part of,
- **Propose an edit to one of its own definition files** to capture a learning (you approve it in your Inbox), or
- **Observe** the current state and do nothing this tick.

This is the loop that makes Ever Works _keep going_. Each Agent also stores an `idleBehavior` (`propose | observe | noop`), set in `agent.yml` or through the API. Today every heartbeat tick asks the question above, whatever its value.

### Agents without a heartbeat, and the last run

A heartbeat is optional. Many Agents have none on purpose — for example Agents that work through **recurring Tasks** (heartbeat runs execute on the cloud worker, never on a fleet computer, while a recurring Task can run anywhere). The Agent card on the Agents tab says what drives each Agent:

- **Heartbeat: `<cadence>`** — the Agent has a heartbeat cadence (`manual` counts as none).
- **Runs on schedule · next `<time>`** — no heartbeat, and at least one of your **active** recurring Tasks is assigned to it (as an agent assignee, or as the Task's own Agent when the Task has no agent assignee). The time is the soonest next fire among those Tasks. Paused, ended and exhausted schedules do not count, and only your own Tasks are counted, so a shared Agent never reveals someone else's schedule.
- **Runs when assigned** — one of **your** Agents with no heartbeat and none of your active recurring Tasks: it runs when work is assigned to it, or when you start it. A teammate's Agent that none of your Tasks drive shows nothing here — its owner's Tasks may drive it, and you cannot count those.

Under that, every card shows **Last run `<time ago>` · `<status>`**: the Agent's most recent run that has **ended**, of any kind — a cloud Task run, a fleet run, a heartbeat, a chat reply, a cancel, or a run the stuck-run sweeper reaped or parked. The time is when it finished; the status is how (`completed`, `failed`, `cancelled`). It is read from the Agent's runs, for the whole list page at once. A run still in progress is not a finished run: the status pill already says **Running** for a heartbeat in flight.

:::note `lastRunAt` is the heartbeat's
The Agent's own `lastRunAt` / `lastRunStatus` fields (on `GET /api/agents/:id`, and on the Schedules page's heartbeat rows and Home's Today) keep meaning the **heartbeat's** last run — only the heartbeat claim and release write them. The card's "Last run" is a separate value, `latestRun`, on the Agents list response.
:::

## Memory

- **Short-term** — the messages within a single run; not persisted.
- **Long-term** — the five definition files, the durable, intentional store the Agent edits deliberately.
- **Passive history** — recent activity, read on demand (not injected every tick, to save cost).
- **Institutional context** — the per-Work [Knowledge Base](./knowledge-base.md): brand voice, legal copy, personas, research, glossary. Agents read from it on every run.
- **Agent memory** — facts, decisions and lessons kept in the [agent-memory](./memory.md#agent-memory) backend (Memanto by default). Relevant memories are recalled into the prompt at the start of each task run, and during a run the Agent can call two tools itself:
    - `memory_search` — look up what earlier runs on this project learned ("how do we deploy staging?"). Results are fenced as untrusted reference data.
    - `memory_save` — keep one durable fact for future runs (a decision and its reason, a working command, an owner preference). Each saved memory is stamped with the Agent and run that wrote it.

    Both tools reach whichever agent-memory provider the owner or Work has enabled; with none enabled they answer with a clear error and the run carries on. Turning the Agent's `memoryRecallEnabled` off removes `memory_search` and the recall block, but keeps `memory_save`: it stops the reading, not the remembering.

Agents cannot read each other's definition files. Shared knowledge flows through **tasks**, **KB documents**, and the **activity log**.

## Tasks, skills, and email

- **Tasks** — Agents create, transition, comment on, and get assigned tasks. Mention an Agent in a task chat (`@ceo can you review this?`) and it replies within seconds. Tasks are the only channel for Agent-to-Agent collaboration, which gives every interaction an audit trail and attributes cost to the Agent that did the work.
- **Skills** — reusable capabilities bound to an Agent or inherited from its scope, surfaced via the Skills tab.
- **Email** — Agents can have their own inbound and outbound mailboxes. See **[Agent Email & Inboxes](./agent-email.md)**.

## Budgets & guardrails

Every Agent can have one budget row, though no screen or API route creates it yet. Before any AI call, the platform checks the Agent's remaining headroom for the current interval and short-circuits the run if the cap is hit (logging `AGENT_BUDGET_EXCEEDED`). Repeated failures auto-pause an Agent so a misbehaving worker can't run away with your spend. See [Budgets & Usage](./budgets-and-usage.md).

Two more fuses sit beside the budget:

- **Auto-pause on repeated failures.** The **Pause after failures** field on the Agent's **Settings** tab (default `3`, accepted range 1–20) is how many consecutive failed **heartbeat** runs it takes before the Agent is paused rather than retried again. Task runs (cloud or fleet) do not count toward it; they update the card's last run only.
- **The doom-loop detector.** Inside a task run's iterate loop, the platform reads the failure trail and stops early when the run is cycling _without progress_ — either the last three attempts produced one identical failure fingerprint, or the trail reached the retry cap with no progress and at least one repeated failure. It never fails a run on its own account: it ends the loop before another attempt is paid for, posts the reason in the task chat ("the run was cycling without progress"), and files an escalation with reason code `loop-detected` carrying the evidence. Defaults: enabled, repeat threshold `3` (`AGENT_RUN_LOOP_REPEAT_THRESHOLD`, clamped 2–10) and retry cap `4` (`AGENT_RUN_LOOP_MAX_RETRIES`, clamped 1–20); set `AGENT_RUN_LOOP_DETECTOR_ENABLED=false` to fall back to the attempt cap alone. Any attempt that reports measurable progress clears both signals.

Which side-effectful actions an Agent may take alone — and which queue for you first — is a separate per-Agent policy with its own `require_approval` / `autonomous` modes, auto-approve and blocked action-type lists. See **[Approvals, Escalations & Guardrail Modes](./approvals-and-escalations.md)**, which is also where `loop-detected` escalations land.

## The Agents workbench

:::note Where to find it
Agents live under **Sidebar → Teams**, which is the hub for your people _and_ your AI workforce: tabs **Teams | Agents | Archived**. The **Agents** tab has its own sub-tabs, **Agents | Skills | Activity**: the catalog below, the Skills catalog (`/agents/skills`) and the runs of all your Agents (`/agents/activity`). The catalog carries the **Agents Chart** button (your Agent hierarchy without human members). `/agents` and `/skills` still work as links: `/skills` redirects to the Skills sub-tab, and `/agents/sessions` redirects to Activity.
:::

- **Sidebar → Teams → Agents tab** lists your Agents as cards, under a **Show** strip: **Mine**, **Shared with me**, **Organization**. Above the cards, type in **Describe the Agent you want**, or pick a template chip.
- Each **Agent detail page** has these tabs: **Dashboard**, **Activity**, **Terminal**, **Computer** (while the fleet is on, which is the default), **Instructions**, **Skills**, **Capabilities**, **MCP Servers**, **Collaborators**, **Budgets**, **Inbox**, **Settings**. They are listed in full below.
- Lifecycle actions sit on the **Settings** tab: **Run now**, **Pause** / **Resume** (**Activate** for a draft), **Archive** (**Restore** once archived) and **Delete**. **Run now** starts one run whatever the heartbeat cadence, so it is how a manual Agent runs; it is unavailable while the Agent is paused, a draft, archived or already running, and says which. A heartbeat run can also start from **Run now** on the Agent's row on the **Schedules** page.
- A Mission's detail page has an **Agents** tab, a Work's header has an **Agents** menu, and an Idea's detail page lists its Agents, so each one shows the Agents that can act on it.

### The tabs {#the-ten-tabs}

| Tab               | Route                       | What it holds                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard**     | `/agents/:id`               | Status, a button to message the Agent and (with the fleet on) **Watch computer**, heartbeat, idle behavior, last-run and next-heartbeat tiles, a health strip, the capabilities text, the Agent's sessions on your computers, the **Guardrails** card and the Agent's attachments.                                                                               |
| **Activity**      | `/agents/:id/activity`      | The lifecycle and run-event feed for this one Agent (created, paused, resumed, run triggered, cancelled, budget exceeded, …).                                                                                                                                                                                                                                    |
| **Terminal**      | `/agents/:id/terminal`      | A real shell attached to a live run — watch it, or take the keyboard. See [Agent Terminals](./agent-terminals.md).                                                                                                                                                                                                                                               |
| **Computer**      | `/agents/:id/computer`      | Watch the computer this Agent works on, live, and take control when you need to. Shown while the fleet is on, which is the default.                                                                                                                                                                                                                              |
| **Instructions**  | `/agents/:id/instructions`  | The five definition files, in a five-tab markdown editor with autosave.                                                                                                                                                                                                                                                                                          |
| **Skills**        | `/agents/:id/skills`        | Skills bound directly to this Agent, plus the ones it inherits from its scope.                                                                                                                                                                                                                                                                                   |
| **Capabilities**  | `/agents/:id/capabilities`  | Tool grants, permissions, MCP connections, repositories, Environment and init script. See [Agent Capabilities](./agent-capabilities.md).                                                                                                                                                                                                                         |
| **MCP Servers**   | `/agents/:id/mcp-servers`   | Which registered MCP servers this Agent may call — the standalone view of the same state.                                                                                                                                                                                                                                                                        |
| **Collaborators** | `/agents/:id/collaborators` | The allow-list that bounds which other Agents this one may delegate to.                                                                                                                                                                                                                                                                                          |
| **Budgets**       | `/agents/:id/budgets`       | The per-interval spend cap and what has been spent against it.                                                                                                                                                                                                                                                                                                   |
| **Inbox**         | `/agents/:id/inbox`         | The Agent's own email: received mail, drafts and the sending policy. See [Agent Email & Inboxes](./agent-email.md).                                                                                                                                                                                                                                              |
| **Settings**      | `/agents/:id/settings`      | Visibility, **Pause** / **Resume** (**Activate** for a draft), **Archive** and **Delete**, name, title, capabilities text, AI provider, Environment, heartbeat cadence, idle behavior, skill context tokens, **Pause after failures**, the permission switches, team and reports-to, repositories, **Merge policy**, and the [Scorecard](./agent-scorecards.md). |

The **Inbox** tab is the Agent's own email, at `/agents/:id/inbox`, with `/agents/:id/inbox/compose` to write a message and `/agents/:id/inbox/:messageId` to read one. It is documented in [Agent Email & Inboxes](./agent-email.md).

A **dry-run** mode, which would build the prompt and estimate cost without calling the provider, is not in the API yet.

:::caution Dry-run is not available in the current API
There is **no `dry-run` route** on the shipped API. `/api/agents` exposes CRUD, `status`, `heartbeat/pause` and `heartbeat/resume`, `identity`, `held`, `templates` and `from-template/:slug`, `targets`, `guardrails`, `pause`, `resume`, `unarchive`, `files/:name`, `export` / `import`, `run-now`, `runs` (including `runs/:runId` and `runs/:runId/detail`, plus `cancel`, `steer`, `interrupt`, `resume` on a run), `events`, `skills`, `budget`, `assign-task` and `attachments` — dry-run is planned, not shipped.

To rehearse an Agent safely today: leave its [guardrails](./approvals-and-escalations.md) on `require_approval` so every side-effectful action queues for you, then press **Run now** on its **Settings** tab and read what happened in the **Activity** tab.
:::

You can also **export and import** an Agent as a JSON envelope to back it up, share it, or move it between scopes.

## Creating an Agent

1. Sidebar → **Teams** → **Agents** tab → **Create Agent Manually** (or describe the Agent you want in the box above it).
2. Pick a template, or **Start from scratch**.
3. Pick a scope: your whole Workspace (Tenant) for a company-wide role, or one Mission, Idea or Work.
4. Give it a name and an optional title, then **Create Agent**. It starts in `draft`.
5. On the **Settings** tab, describe its capabilities, pick a provider and model (or keep your account default), optionally set a heartbeat cadence, then click **Activate**.

You can also drive everything from the **platform chat** — _"Create a CEO agent for my company mission and run it daily."_ The chat's generated tool registry covers the Agent surface directly, with these tools and no others:

- **Catalog and lifecycle** — `list_agents`, `get_agent`, `create_agent`, `update_agent`, `delete_agent`, `pause_agent`, `resume_agent`.
- **Templates** — `list_agent_templates`, `create_agent_from_template`.
- **Runs** — `run_agent_now`, `list_agent_runs`, `cancel_agent_run`.
- **Skills, budget and work** — `get_agent_skills`, `get_agent_budget`, `assign_task_to_agent`.
- **Definition files** — `get_agent_file` and `update_agent_file`, the chat-side pair for `GET` / `PUT /api/agents/:id/files/:name`. The same five files are edited by hand in the **Instructions** tab.
- **Portability** — `export_agent` and `import_agent`, for `GET /api/agents/:id/export` and `POST /api/agents/import`.
- **Attachments** — `list_agent_attachments`, `add_agent_attachment`, `remove_agent_attachment`.

:::info What the chat cannot do for an Agent
A few Agent routes have **no chat tool** and are reachable only from the dashboard tabs above or the REST API: `targets` (assign an Agent to a Mission/Idea/Work), `guardrails`, `unarchive`, `events`, the single-run detail reads, and the mid-run `steer` / `interrupt` / `resume` controls. Call [`/api/agents`](../api/agents.md) directly for those.
:::

:::note What the MCP server can do with Agents
The [Ever Works MCP server](./mcp-server.md) has nine Agent tools: `list_agents`, `get_agent`, `list_agent_runs`, `get_agent_run`, `run_agent_now`, `cancel_agent_run`, `pause_agent`, `resume_agent` and `get_agent_budget`. An external MCP client can read Agents and their runs, start or cancel a run, and pause or resume an Agent. It cannot create, edit or delete one. Use the [platform chat](./platform-chat.md), the dashboard, or the REST API for that.
:::

## See also

- [Missions](./missions.md) · [Ideas](./ideas.md) · [Creating a Work](./creating-a-work.md)
- [Approvals, Escalations & Guardrail Modes](./approvals-and-escalations.md) — the guardrail modes, the approval queue, and where `loop-detected` escalations arrive
- [Agent Capabilities](./agent-capabilities.md) — the Capabilities tab: tool grants, MCP connections, repositories, Environment, init script
- [Agent Terminals](./agent-terminals.md) — the Terminal tab: attach a live shell to a run
- [Agent Scorecards](./agent-scorecards.md) — quantified targets on the Settings tab, so an Agent's output is measurable
- [Agent Email & Inboxes](./agent-email.md)
- [Knowledge Base](./knowledge-base.md)
- [Autonomous Operation](./autonomous-operation.md)
- [Budgets & Usage](./budgets-and-usage.md)
- [Platform Chat](./platform-chat.md) · [MCP Server](./mcp-server.md)
- API reference: [Agents](../api/agents.md), [Tasks](../api/tasks.md), [Skills](../api/skills.md)
