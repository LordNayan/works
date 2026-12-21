---
id: run-your-business-24-7
title: Run Your Business 24/7 with Agents
sidebar_label: Run Your Business 24/7
description: Stand up a standing AI organization — a Mission with its Works, Goals wired to real metrics, Agents hired from the catalog, Teams and an org chart, heartbeats, budgets and guardrails — then operate it from the Inbox, the approval queue and the digest.
---

# Run Your Business 24/7 with Agents

Building a website is one afternoon. **Running** the thing afterwards — writing the next post, watching the number that matters, answering the mail, deciding what to build next — is every afternoon after that. This guide is about the second part: how to put a standing AI organization behind a business so the work continues on a schedule, inside limits you set, with you deciding only the things that genuinely need a human.

It assumes you already have at least one [Work](../features/creating-a-work.md) — a directory, a blog, a landing page. If you do not, build one first with the [Directory quickstart](./quickstart-directory.md), then come back.

Routes are written the way the address bar shows them: the dashboard keeps your language in a cookie, so a path such as `/agents` has no locale prefix.

```mermaid
flowchart TD
    M["Mission<br/>the standing objective"] --> W["Works<br/>attached by relation"]
    M --> I["Ideas<br/>proposals to build"]
    G["Goals<br/>one number each"] --> Ext["Metric plugins:<br/>Stripe · PostHog · GA4 · your endpoint"]
    A["Agents<br/>scoped, budgeted, on a heartbeat"] --> W
    A --> T["Tasks"]
    A --> Q["Action proposals"]
    Q --> H["You: approve or reject"]
    A --> E["Escalations and questions"]
    E --> IN["Inbox"]
    W --> D["Digest + Activity"]
```

## What you are assembling

| Layer                                  | What it is                                                               | Where it lives                              |
| -------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------- |
| **[Mission](../features/missions.md)** | The standing objective, and the edge that says which Works serve it.     | `/missions`, `/missions/:id`                |
| **[Goals](../features/goals.md)**      | One number each, read from a metrics plugin on a schedule.               | `/goals`, `/goals/:id`                      |
| **[Agents](../features/agents.md)**    | Named workers with a scope, a heartbeat, a budget and a permission set.  | `/agents`, `/agents/:id`                    |
| **[Teams](../features/teams.md)**      | The grouping and the org chart — who sits where, who reports to whom.    | `/teams`, `/teams/org-chart`                |
| **Guardrails**                         | Per-Agent policy deciding which proposed actions need you.               | The **Guardrails** card on `/agents/:id`    |
| **Operator surfaces**                  | Where the running business reaches you: approvals, questions, briefings. | `/` (dashboard home), `/inbox`, `/activity` |

Each layer is independently useful. You can run Agents with no Mission, or a Mission with no Goals. The combination is what turns a site into an operation.

## 1. Define the Mission, and attach its Works

A [Mission](../features/missions.md) is the long-running objective — _"run the best cat-toy business worldwide"_ — as opposed to a Work, which is one finished thing. The Mission is the unit you pause, budget and hand to a team.

### How to: create the Mission

1. Click the round **+** at the top of the sidebar and pick **Mission**. It opens `/new` with the **Mission** chip picked.
2. Type what the platform should keep working on — the description _is_ the objective.
3. Check that the **Mission** chip is picked and submit. The chat creates the Mission from your prompt; **Create manually** on `/missions` opens a form at `/missions/new` that does it without the chat.
4. Open the new Mission at `/missions/:id`. It is created **one-shot** by default: it runs once and stops.
5. To make it recurring, ask the chat for a recurring Mission (it asks you to confirm), or use the manual form with **Type** set to **Scheduled** and a cron expression: `0 9 * * *` is every day at 09:00 UTC. The detail page edits the cron of a scheduled Mission (**Schedule (cron, UTC)**), but it has no control that turns a one-shot Mission into a scheduled one: ask the chat for that.
6. Under **Mission settings**, decide two things before you leave: whether **auto-build Works** is on (each spawned [Idea](../features/ideas.md) is queued for build without you clicking), and the **outstanding-Ideas cap** that stops a runaway Mission filling your queue. The cap resolves per-Mission first, then your account default, then the platform default of **20**.

**Run now** on the detail page triggers a tick immediately, bypassing the cron — for a one-shot Mission that is how you spawn Ideas at all.

### Attach the Works the Mission is responsible for

A Mission does not own Works. It **relates** to them, with an explicit, typed edge — so one Work can serve several Missions over its life, and the same pair can carry more than one relation at once.

Open the **Attached Works** panel on the Mission detail page, pick a Work, choose the relation, and attach. The relation shows as a chip on the row; the remove button detaches the edge and never touches the Work itself.

| Relation     | Use it when the Mission…                                                    |
| ------------ | --------------------------------------------------------------------------- |
| `created`    | …produced this Work (stamped by the build path).                            |
| `improves`   | …works on an existing Work: features, conversion, hardening. _The default._ |
| `operates`   | …runs and maintains the Work day to day.                                    |
| `markets`    | …promotes the Work.                                                         |
| `researches` | …studies the Work or its market rather than changing it.                    |
| `retires`    | …is winding the Work down.                                                  |

Over the API the same three moves are `GET /api/me/missions/:id/works`, `POST /api/me/missions/:id/works` with `{ "workId": "…", "relation": "operates" }`, and `DELETE /api/me/missions/:id/works/:workId/:relation`. Both endpoints must belong to the same owner, and deleting a Mission deletes only these relation rows — the Works survive.

:::note Missions carry their own guardrail override

The Mission detail page has a **Guardrails override** section. Left alone it reports _"No overrides set — using your global Work-agent guardrails"_; set anything there and it reads _"Custom guardrail overrides are active on this Mission."_ The per-Mission caps behind it — works per run, items per Work, budget per run, approval thresholds, dry-run — are documented in [Budgets & Usage](../features/budgets-and-usage.md).

:::

## 2. Give the business numbers — Goals and metric plugins

A [Goal](../features/goals.md) is one number you want to move, checked on a schedule. It reads that number from a **metrics provider plugin**, records a sample, and reports progress toward a target. A Goal does not build anything — that is what the Mission is for.

### The metrics providers that ship today

Four first-party plugins implement the `metrics-provider` capability. All four are **read-only by contract**.

| Plugin ID                  | Metric ID                                 | Windows            | Unit                          | What you configure                                                                    |
| -------------------------- | ----------------------------------------- | ------------------ | ----------------------------- | ------------------------------------------------------------------------------------- |
| `stripe-metrics`           | `balance_available`                       | point              | your configured currency      | A restricted read-only key (`rk_…`) with Balance: Read + Charges: Read.               |
| `stripe-metrics`           | `gross_volume`                            | day · week · month | your configured currency      | The same key; `currency` (default `usd`) selects which charges are summed.            |
| `posthog-metrics`          | `event_count`, `active_users`             | day · week · month | `count`                       | API host, numeric project ID, and a personal API key scoped to Query: Read.           |
| `google-analytics-metrics` | `active_users`, `sessions`, `conversions` | day · week · month | `count`                       | GA4 property ID plus a service-account JSON key with Viewer on that property.         |
| `custom-http-metrics`      | one per endpoint you configure            | point              | your `unit` (default `count`) | A list of GET-only JSON endpoints, each with an `id`, `label`, `url` and `valuePath`. |

Notes that save you an afternoon:

- **Windows are UTC**, and `week` is the ISO week (Monday 00:00 UTC through the following Monday).
- **Stripe's `gross_volume` is single-currency and gross.** Charges in any other currency are excluded and refunds are not subtracted. It walks at most **20 pages / 2,000 charges** per window and then fails loudly with `metric-truncated` rather than undercounting — narrow the window if you hit it.
- **PostHog's `event_count` needs a parameter.** Put the event name in the Goal's **Parameters (JSON)** field: `{ "event": "signup" }`. It travels as a query placeholder, never interpolated into the query text.
- **GA4 renamed conversions to key events.** The `conversions` metric reads `keyEvents`, and a range with no data is a legitimate zero rather than an error — a new property still evaluates.
- **`custom-http-metrics` is deliberately narrow**: GET only, JSON only, no redirects, 1 MB and 15 s ceilings, and every request passes an SSRF guard that blocks private, loopback, link-local, CGNAT and cloud-metadata addresses. `valuePath` is a small dot/bracket resolver (`data.metrics[0].value`), not a full JSONPath engine.

Enable and configure the provider you need under **Settings → Plugins**, category **Metrics** (`/settings/plugins/metrics`), _before_ creating the Goal.

### How to: create a Goal that reads a real number

1. Open `/goals` and choose **New Goal** (`/goals/new`).
2. Give it a **Title** — up to 200 characters; **Edit** on the Goal page changes it later. Keep **Goal kind** on **Metric target**: a **Delivery** Goal has no metric and completes when its Definition of Done is met.
3. Enter the **Provider plugin ID** and **Metric ID** from the table above.
4. Add **Parameters (JSON)** if the metric needs them — a JSON object, e.g. `{ "event": "signup" }`.
5. Choose the **Direction** (_At least_ to grow toward a target, _At most_ to stay under one) and the **Target value**. An explicit `0` is valid; a blank field is rejected.
6. Set the **Unit** and the **Window** — Daily, Weekly, Monthly, Total or Point-in-time.
7. Set the **Check frequency** in minutes. The server clamps it to a **15-minute minimum** whatever you type.
8. Click **Create Goal**. The Goal is created as a **draft**; nothing is evaluated until you press **Activate**.
9. Press **Evaluate now** once. This is where a wrong plugin ID or an unconfigured provider surfaces — activation deliberately does not verify that the provider exists.

:::caution Match the Window to what the metric supports

`balance_available` and every `custom-http-metrics` endpoint are **point-in-time only**; `gross_volume`, the PostHog metrics and the GA4 metrics are **day / week / month** only. A Goal whose Window the metric cannot serve saves and activates happily, then fails on every evaluation. The placeholder text in the form (`stripe` / `income`) is illustrative and is **not** a working pair — see the warning in [Goals](../features/goals.md).

:::

### Evaluation cadence

The dispatcher fires **every minute** and picks up the Goals that are due; your per-Goal check frequency (≥ 15 minutes) is what actually decides how often each one is read. Every evaluation records a sample, so the progress sparkline on `/goals/:id` fills in over time. **Pause** stops the schedule and keeps the history.

### The loop controls on the Goal page

The Goal detail page also carries **loop controls** — **Start loop**, **Advance now**, **Nudge**, **Pause loop**, **Restart session**, **Cancel loop** and **Adjust limits** — with a status chip reading _Loop running / paused / done / cancelled / stuck_. **Adjust limits** sets a spend cap, a wall-clock limit, a stuck-after-N-iterations threshold, how many iterations run at once, a session budget, a grace period, an execution target, planner and worker model hints, and a **Pinned agent**.

:::note Who runs the loop when no agent is pinned

A pinned agent always wins (**Adjust limits → Pinned agent**; _"No pin (round-robin)"_ is the default). Without a pin, routing round-robins over the agents that have already worked one of the Goal's iterations. A new Goal has none, so its first iteration goes to the default Agent of its Work when the Goal is on a Work that names one, and otherwise to the agents of the Goal's own scope, oldest first. Only an empty scope leaves the loop `stuck` with `no-candidate-agent`. A pin that no longer resolves (the agent was deleted, or sits outside the Goal's scope) is never routed around through the scope: fix or clear it. Treat these controls as an advanced surface: the reliable path from a number to work getting done is a [Mission](../features/missions.md) with Agents on it, and a Goal that reports whether it is working.

:::

## 3. Hire the Agents

An [Agent](../features/agents.md) is a named, persistent worker: an identity, a scope, a provider and model, an optional heartbeat, a budget, and a permission set where **every flag defaults to `false`**. You do not have to write one from scratch.

### Where the ready-made roles come from

| Source                     | What it gives you                                                                                                                                                                                                                                    | Where                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent template catalog** | 12 starter agents — PM, Coder, Researcher, Copywriter, Marketer, Sales, Support, Curator, Growth, Designer, DevOps, Founder — each with a persona, default Skills and a starter knowledge base. Picking one pre-fills only the name and title today. | Chips under the prompt on the **Agents** tab, whose **View All** opens the whole catalog, and the first step of the New Agent wizard. `/agents/templates` shows a smaller built-in list. |
| **Go-to-market presets**   | Seven in-code shapes: Content Marketer, SEO Auditor, Lead Researcher, Outreach Drafter, Social Scheduler, Competitive Analyst, and Ada (routing and coordination).                                                                                   | The onboarding profile step, the chat, and `POST /api/agents/from-template/:slug`.                                                                                                       |
| **Onboarding role kits**   | Your answer to _"what do you do"_ maps to a starter kit of agents **and** Skills. Every role has one — there are no dead ends.                                                                                                                       | The profile step of [onboarding](../features/onboarding.md).                                                                                                                             |

A few kits, so you can see the shape:

| Role            | Suggested agents                                         | Suggested Skills                                                                 |
| --------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Founder/CEO** | Content Marketer · Lead Researcher · Competitive Analyst | `digest-compilation`, `competitor-watch`, `campaign-reporting`                   |
| **Marketing**   | Content Marketer · Social Scheduler · SEO Auditor        | `newsletter-drafting`, `social-scheduling`, `seo-audit`, `campaign-reporting`    |
| **Sales**       | Lead Researcher · Outreach Drafter                       | `lead-research`, `lead-scoring`, `outreach-personalization`, `follow-up-cadence` |
| **Engineering** | SEO Auditor · Competitive Analyst                        | `seo-audit`, `news-signal-detection`, `digest-compilation`                       |

The first-party catalog is go-to-market shaped, and it says so: for the roles it covers well the kit is genuinely tailored; for roles it covers loosely — legal, HR, finance — the kit is the nearest useful starting point (a monitoring agent and the reporting Skills) rather than a pretend-tailored recommendation. Every kit is a suggestion you can ignore, and nothing is gated on the answer.

### How to: hire an Agent from a template

1. Open **Teams** in the sidebar, switch to the **Agents** tab, and click **Create Agent Manually** (`/agents/new`). (To browse the whole catalog first, click **View All** under the prompt on that tab; **Open in wizard** on a template opens the same flow.)
2. In **Start from a template (optional)**, pick a template, or click **Start from scratch**.
3. Choose the **scope** — see the table below. This is the decision that matters most.
4. Give it a **Name**, optionally a **Team** and **Reports to**, and click **Create Agent**.
5. The Agent starts in `draft`. On its **Settings** tab, choose an **AI provider** and **Model** (or keep **Account default**), fill in **Capabilities**, save, and click **Activate**.

:::note The catalog is repo-backed, and degrades quietly

The 12 starter agents come from the public [`ever-works/agents`](https://github.com/ever-works/agents) repo, read through the platform GitHub App (or an `EVER_WORKS_AGENTS_TOKEN` / `GITHUB_TOKEN` override on self-hosted installs), or without any token straight from the public file, and cached for an hour. Every failure path returns an empty list, so the wizard and the chips fall back to the built-in list and never break. See [Agents Catalog](../features/agents-catalog.md).

:::

### Tenant scope or Work scope?

| Scope       | The Agent is…                        | Hire at this scope for…                                                           |
| ----------- | ------------------------------------ | --------------------------------------------------------------------------------- |
| **Tenant**  | Available across everything you own. | Company-wide roles: a CEO, a Researcher who feeds every Mission, a Support agent. |
| **Mission** | Visible only inside one Mission.     | A specialist attached to one objective — a market researcher for one bet.         |
| **Idea**    | Scoped to a single Idea.             | Short-lived work on one proposal.                                                 |
| **Work**    | Acting on exactly one Work.          | A Blog Editor for one blog, a Curator for one directory.                          |

An Agent can only create or assign work to scopes **equal to or narrower than its own**, so scope is a containment boundary as well as a filing decision. Start narrow: a Work-scoped Agent that proves itself is easy to re-create at Tenant scope, and an over-broad Agent is harder to reason about later.

## 4. Draw the org chart — Teams and reports-to

Once you have more than a handful of Agents, _"which one owns this?"_ stops being obvious. [Teams](../features/teams.md) is the answer — and it is **organizational, not permissions**: putting an Agent on a team labels it, it does not grant or restrict anything. Access to a Work is granted through [Work Members](../features/work-members.md); what an Agent may _do_ comes from its own permission flags and guardrails.

### How to: build the org chart

1. **Create an organization first.** Teams only exist inside one. Use the **workspace switcher** at the top of the dashboard sidebar: with no organization yet it reads **Create organization** and opens the dialog; once you have one, its menu ends with **Add organization**. Until an organization exists, `/teams`, `/teams/new` and `/teams/org-chart` all stay gated.
2. Open **Teams** → **New Team**. Fill in **Name** (≤ 200 characters), an optional **Description** (≤ 4000), an optional **Parent team**, and an optional **Manager agent**. The slug is derived from the name and is permanent.
3. On the team page, use the **Roster** to add Agents, or people of the organization (**Type** → **Member**). The roles are **Lead** and **Member** — display labels, nothing more.
4. In **Resources**, attach the Works and Agents this team owns. Attached items link to their own pages, and detaching never deletes the underlying Work or Agent.
5. Set **Reports to** per Agent: open `/agents/:id/settings`, find the **Organization** card, and set **Team** and **Reports to** (default: _No manager_).
6. Open **Org Chart** (`/teams/org-chart`) to see the result: the organization at the root, teams nested by parent, then sub-teams, Agents and human members. Agents with no team hang off the root, chained by who they report to, so nothing is silently hidden. Drag to pan, scroll to zoom, or use **Zoom in** / **Zoom out** / **Fit**.

Nesting is capped at **10 levels**, cycles are rejected, and the depth check counts the whole result — moving a deep subtree under an already-deep parent can fail even when the parent itself sits well above the limit.

:::caution A trap in the current Teams UI

Every Teams screen resolves the organization itself by taking the **first** one on your account (the most recently created); if you have several, the sidebar switcher does not move these pages. It is documented in full in [Teams](../features/teams.md).

:::

## 5. Set the clock and the ceilings

This is the section that turns "I have agents" into "the business runs while I sleep" — and the section that keeps that from getting expensive.

### Heartbeats — the clock

A heartbeat is a cron cadence on the Agent. When it fires, the Agent is asked _"what is the next action you should take? Choose ONE"_ — and it may create a task, comment on an open one, propose an edit to one of its own definition files (nothing changes until you approve it in the Inbox), or observe and do nothing this tick. Set it on `/agents/:id/settings`:

| Cadence option         | Cron          | Good for                                             |
| ---------------------- | ------------- | ---------------------------------------------------- |
| **Manual**             | —             | Agents you drive by hand or by task assignment only. |
| **Hourly**             | `0 * * * *`   | Inbox triage, monitoring, anything reactive.         |
| **Every 6 hours**      | `0 */6 * * *` | Research and competitive watching.                   |
| **Daily at 09:00**     | `0 9 * * *`   | The default rhythm for most roles: one morning pass. |
| **Weekly on Monday**   | `0 9 * * 1`   | Planning, reporting, roadmap upkeep.                 |
| **Monthly on the 1st** | `0 9 1 * *`   | Reviews and retrospectives.                          |

You can also type any cron expression. All matching is **UTC**, deliberately, so daylight saving cannot move your schedule under you.

Mechanics worth knowing:

- The dispatcher runs every `AGENT_DISPATCH_INTERVAL_MINUTES` (**default 1**) and picks up Agents whose next heartbeat is due. When a run ends, the next slot is the next cron match after that moment, so a late or long run skips the slots it missed instead of shifting your cadence.
- `manual` means the Agent has no heartbeat: nothing dispatches it on a schedule, it does not appear in the Schedules view, and `POST /api/agents/:id/run-now` runs one heartbeat on demand.
- The API refuses to save a cron expression it cannot parse (`Invalid heartbeatCadence`), so a typo never leaves an Agent silently not firing.
- The Agent Dashboard tab shows **Heartbeat** and **Next heartbeat** as stat tiles, and every heartbeat also appears in the account-wide Schedules view (below).
- **Idle behavior** — _Propose work_, _Do nothing_ or _Observe only_ — decides what an idle tick is allowed to become.

### Budgets — the ceiling

Each Agent can carry one budget row: a cap plus an interval unit of **hour**, **day**, **week**, **month** or **unlimited**, anchored in UTC. Before any AI call the platform checks the remaining headroom for the current period and short-circuits the run when the cap is hit, logging `AGENT_BUDGET_EXCEEDED`. The Agent's **Budgets** tab shows the live snapshot — spend, cap, period start and end, with a **Refresh** — and `GET /api/agents/:id/budget` returns the same numbers. Nothing in the app or the API sets that cap yet, so today the tab shows an Agent's spend with no cap.

Agent budgets sit alongside the per-Work, per-Idea, per-Mission and account-wide caps described in [Budgets & Usage](../features/budgets-and-usage.md). Set at least one before leaving anything unattended.

### Guardrails — what needs you

Guardrails are a per-Agent policy evaluated **before** a proposed action reaches your queue. A new Agent has no guardrails, which means it queues **everything** — the conservative default, and a perfectly reasonable permanent setting.

| Setting                       | Values                                                                                           | Effect                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Dispatch mode**             | Require approval · Autonomous                                                                    | _Require approval_ queues every proposal. _Autonomous_ may auto-approve unflagged ones.                                 |
| **Auto-approve action types** | `spawn_agent`, `schedule_task`, `send_message`, `budget_override`, `merge_pull_request`, `other` | Narrows Autonomous to just these types; everything else still queues. A `merge_pull_request` always queues for a human. |
| **Blocked action types**      | the same list                                                                                    | Never allowed, in **either** mode; blocked proposals are rejected and recorded.                                         |

Set them in the **Guardrails** card on `/agents/:id`, or over the API with `PUT /api/agents/:id/guardrails`; `{"guardrails": null}` resets to the queue-everything posture. Risk-flagged proposals — **budget override**, **destructive**, **cross-scope**, **high fan-out** — queue for a human regardless of the mode. The full decision table lives in [Approvals & Escalations](../features/approvals-and-escalations.md).

### The nets underneath

| Net                    | What it does                                                                                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Auto-pause**         | Each failed run increments the Agent's error count; at **Pause after failures** (default 3, range 1–20) the Agent moves to `error` and its heartbeat is cleared. A successful run resets the count to zero.      |
| **Doom-loop detector** | Recognises a run cycling on the same normalised failure with no progress, stops it, and files a `loop-detected` escalation with the evidence attached. On by default; it only escalates — it never deletes work. |
| **Budgets**            | A per-Agent or per-Work ceiling short-circuits the next AI call and can raise a `budget-stop` escalation.                                                                                                        |
| **Merge policy**       | Decides whether an Agent may land its own pull request at all; a refusal becomes a `merge-refused` escalation.                                                                                                   |

### How to: put one Agent on the clock, safely

1. Open `/agents/:id` and confirm the **Guardrails** card is set to **Require approval**. Tick `budget_override` under **Blocked action types**, then **Save guardrails**.
2. Set a spend ceiling you would not mind losing: the account-wide budget under **Settings → Work Agent**, or a per-Mission cap (see [Budgets & Usage](../features/budgets-and-usage.md)). The Agent's **Budgets** tab shows what it spends, but has no control for a cap of its own yet.
3. On the **Settings** tab, set **Pause after failures** (3 is the default) and turn on only the permissions this Agent actually needs. Every flag starts off.
4. Set a **Heartbeat cadence** — start at **Daily at 09:00** rather than Hourly — and pick an **Idle behavior**.
5. With the Agent active, open **Activity → Schedules** (`/activity?view=schedules`), find its heartbeat row and choose **Run now** from the row's menu. **See past runs** in the same menu opens the Agent's **Activity** tab, where you watch one tick end to end.
6. Read what it proposed in the **Action approvals** block on the dashboard home before you widen anything.
7. After a few cycles, switch the mode to **Autonomous** and tick only the action types you trust — `schedule_task` and `send_message` are the usual first two. Keep `budget_override` blocked.

## 6. Operate it — approvals, Inbox, digest, schedules

Four surfaces carry everything the running organization needs from you.

### The approval queue on the dashboard home

The dashboard home (`/`) shows an **Action approvals** block with a live count whenever proposals are pending. Each row carries its action type and its risk badges — budget override, destructive, cross-scope, high fan-out — with **Approve** and **Reject** per row and **Approve all** in the header. Bulk approval reports how many were approved and how many were skipped because they had already been decided concurrently, so two operators working the same queue cannot double-apply a decision. Proposals whose approval cannot be undone, such as a merge, an email draft or an edit to an Agent's own definition files, are left out of **Approve all** and wait for a decision one at a time.

### The Inbox

`/inbox` is the operator message center — the only sidebar entry with an unread badge, sitting one click from the dashboard because a message here can be blocking work right now. It carries four kinds from your agents, your Works and the platform:

| Kind           | Arrives when                                                 | Your reply…                                                           |
| -------------- | ------------------------------------------------------------ | --------------------------------------------------------------------- |
| **Question**   | An agent calls `ask_human` mid-run and parks.                | Un-parks the run, seeded with your answer.                            |
| **Approval**   | Guardrails routed a proposal to a human.                     | Approves or rejects the underlying proposal.                          |
| **Escalation** | A run gave up, or hit a decision above its pay grade.        | Resolves the escalation and resumes the linked run when it is parked. |
| **Notice**     | The platform files an FYI — a budget threshold, for example. | Marks it answered; nothing is routed.                                 |

An integration connected through the API can also file mentions, assignments, emails and other messages.

Approvals and escalations are **mirrors** of their own records, so deciding the same proposal from the dashboard queue and from the Inbox cannot double-apply. The views are **Active** (`/inbox`), **Archived** (`/inbox?view=archived`) and **My Decisions** (`/inbox?view=decisions`, the questions, approvals and escalations waiting on you, ranked), and notifications deep-link straight to a message with `/inbox?id=<itemId>`.

### The digest

Turn on a briefing so you do not have to go looking. **Settings → Digest** (`/settings/digest`) → **Send me a personal digest** → choose **Daily** or **Weekly** → **Save**. Digests are **off by default**.

- Daily dispatches every day at **07:15 UTC** covering the trailing 24 hours; weekly rides the same run on **Mondays**, covering 7 days.
- It lists agent runs completed and failed, tasks moved to done or review, pull requests opened, events from connected sources, open escalations that need you, and where your Goals stand — every number counted from real rows, with empty sections simply omitted.
- An organization-wide digest is a separate, additive setting on the same page (organizations default to weekly; writing it requires organization-admin authorization).
- Delivery reuses [notifications](../features/notifications.md): an in-app row always, plus a `digest_ready` fanout to any channel you have subscribed — Slack, Discord, Telegram, WhatsApp, Novu.

### Activity → Schedules

`/activity?view=schedules` is the one place that answers _"what is going to run next?"_ across the whole account. It gathers **recurring tasks**, **agent heartbeats**, **Work schedules**, **Mission ticks**, **source validation**, **data sync**, **inbound triggers**, the **upstream sync** of App Works and the schedules on your own **computers** into a single list showing **Schedule**, **Agent**, **Cadence**, **Next**, **Last**, **Health** and **Status** (Active, Paused, Disabled, Error, Ended), with per-source filter chips, an **Active only** checkbox, and Agent, Status and Health filters. A banner counts the schedules that will never run, with a **Review** that says why.

:::note Each row has its own menu

The row menu offers **Run now**, **Pause**, **Resume**, **Edit** (it opens the owner), **Duplicate** and **Reassign to another agent…**, plus links to the owner and to its past runs. A control that does not apply to a row stays in the menu, disabled, with the reason under it. **Run now** never moves the next scheduled fire, and pausing a Mission tick asks first because it pauses the whole Mission. The **Inbound triggers** panel below the list creates, pauses, rotates and deletes signed webhook triggers. The list re-reads itself every 60 seconds and whenever the tab regains focus.

:::

## 7. A weekly operator routine

Once the above exists, running it is a habit rather than a project. This is a routine you can actually keep.

| Cadence       | Do this                                                                                                                                                  | Where                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Every day** | Read the digest. Clear the **Action approvals** block. Answer anything parked in the Inbox — an unanswered question is a run stopped dead.               | Digest → `/` → `/inbox`                                 |
| **Every day** | Scan the dashboard's "Needs attention" cards: agent errored, schedule failed or paused, generation failed, task blocked, budget exceeded.                | `/`                                                     |
| **Weekly**    | Open each Goal and read the sparkline, not just the latest sample. A flat line on an active Goal usually means the provider stopped answering.           | `/goals`, then `/goals/:id`                             |
| **Weekly**    | Check the Mission: outstanding Ideas against the cap, whether auto-build is still the right setting, and whether the attached Works still match reality. | `/missions/:id`                                         |
| **Weekly**    | Review every Agent in `error` state. Auto-pause means the failure count hit its fuse and the heartbeat was cleared — fix the cause, then **Resume**.     | `/agents` (each card shows its status)                  |
| **Weekly**    | Read the escalation trail. Repeated `loop-detected` or `merge-refused` escalations are a policy problem, not an agent problem.                           | `/inbox`, or `GET /api/escalations`                     |
| **Weekly**    | Skim the Schedules view. Anything showing **Error** or **Ended** that you still expect to run is your first fix.                                         | `/activity?view=schedules`                              |
| **Monthly**   | Reconcile spend against the caps: per-Agent budgets, per-Work and per-Mission caps, and the account-wide ceiling.                                        | `/agents/:id` → Budgets, and Settings → Usage & Credits |
| **Monthly**   | Re-read your guardrails. Widen what has earned it; block what surprised you.                                                                             | The **Guardrails** card on each `/agents/:id`           |
| **Quarterly** | Redraw the org chart. Agents accumulate and teams drift — re-parent, re-assign **Reports to**, archive what is idle.                                     | `/teams/org-chart`                                      |

Two rules of thumb that matter more than the checklist:

- **A quiet approval queue is only good news if nothing risky is happening.** Risky proposals queue regardless of mode, so a silent queue plus visible activity means your guardrails are working — while a silent queue and no activity means something is paused.
- **Widen one dial at a time.** Dispatch mode, action types, permissions and budget are four separate controls. Turning them together makes it impossible to tell which one caused the behaviour you did not want.

## What is not automatic yet

Being straight about the edges:

- **The Goal loop only reaches agents in the Goal's scope.** The controls exist on `/goals/:id`. An unpinned Goal routes to its Work's default Agent or to the agents of its scope; with none there, every advance answers `no-candidate-agent` until you pin one under **Adjust limits**. The dependable path from a number to work getting done is still a Mission with Agents on it; the Goal reports.
- **Per-Agent budget caps have no control yet.** The **Budgets** tab and `GET /api/agents/:id/budget` show what an Agent spends, but nothing sets its cap; rely on the account-wide and per-Mission caps.
- **Teams grant nothing.** Team membership, the Lead/Member roles and the Manager agent are all descriptive. Permissions come from [Work Members](../features/work-members.md), the Agent's own permission flags, and guardrails.
- **[Company Builder](../features/company-builder.md)** — the organization-as-a-registered-business direction — is still ahead. Prebuilt company templates that arrive with teams, rosters, manager agents and nesting already wired do work today; imported Agents arrive in **draft** with no heartbeat, so review them before starting anything.

## Related

- [Missions](../features/missions.md) · [Ideas](../features/ideas.md) · [Goals](../features/goals.md) — the objective layer
- [Agents](../features/agents.md) · [Agents Catalog](../features/agents-catalog.md) · [Skills Catalog](../features/skills-catalog.md) — the workforce
- [Teams](../features/teams.md) · [Organizations](../features/organizations.md) · [Work Members](../features/work-members.md) — structure and access
- [Approvals & Escalations](../features/approvals-and-escalations.md) · [Inbox](../features/inbox.md) · [Notifications](../features/notifications.md) — the human-in-the-loop surfaces
- [Digests](../features/digests.md) · [Activity Log & Schedules](../features/activity.md) · [Workers](../features/workers.md) — observability and the background layer
- [Budgets & Usage](../features/budgets-and-usage.md) · [Autonomous Operation](../features/autonomous-operation.md) · [Scheduled Updates](../features/scheduled-updates.md) — limits and cadence
- [Plugins](../features/plugins.md) — where the metrics providers are enabled
- [The Founder Journey](./founder-journey.md) · [Platform Tour](./platform-tour.md) · [Quickstart: Build a Directory](./quickstart-directory.md)
- API reference: [Agents](../api/agents.md) · [Tasks](../api/tasks.md)
