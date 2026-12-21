---
id: ideas
title: Ideas
sidebar_label: Ideas
---

# Ideas

An **Idea** is a proposed Work — a title + description + suggested categories / fields / plugins that the platform is offering for you to build into a finished website. Ideas are the queue between "I have a topic" and "I have a Work".

You'll see Ideas at `/ideas`. They show up from these sources:

| Source           | Where it comes from                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------- |
| **auto-signup**  | Generated automatically when you sign up, based on your onboarding answers.                                     |
| **user-refresh** | You hit **Suggest more** in the Ideas section of the Dashboard (`/`).                                           |
| **discover**     | No longer written: the discovery page that created these was removed.                                           |
| **scheduled**    | A scheduled refresh job (account-level cadence).                                                                |
| **user-manual**  | You typed one directly via the `+ Add` button or `/new` → Idea chip.                                            |
| **mission**      | Spawned by a [Mission](./missions.md) tick — carries a `missionId` back-reference.                              |
| **external**     | Created by an integration connected to your account. It starts as Pending, and the integration never builds it. |

All sources produce the same Idea shape; only the `source` field on the Idea distinguishes them.

## Idea lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: create / spawn
    PENDING --> QUEUED: Build
    QUEUED --> BUILDING: worker picks up
    BUILDING --> ACCEPTED: build success
    BUILDING --> FAILED: build error
    FAILED --> QUEUED: Retry
    ACCEPTED --> BUILDING: Rebuild
    PENDING --> DISMISSED: Dismiss
    PENDING --> ACCEPTED: manual accept (link to existing Work)
```

| Status        | What it means                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------- |
| **PENDING**   | New, waiting for you to act on it.                                                                  |
| **QUEUED**    | You hit **Build**. Sits in the WorkAgent queue waiting for a free slot.                             |
| **BUILDING**  | A WorkAgent worker is actively generating the Work.                                                 |
| **ACCEPTED**  | A Work was successfully built (or manually linked). The `acceptedWorkId` points at the Work.        |
| **FAILED**    | Build hit an error. The Idea row carries `failureKind` (transient vs permanent) + `failureMessage`. |
| **DISMISSED** | You said "not interested". Won't resurface on refreshes. Not reversible from the UI.                |

## Build vs Accept

Two ways an Idea turns into a Work:

- **Build** — the common path. Opens the [Build dialog](#the-build-dialog), where you choose what the Idea becomes: a new Work, or an update of a Work you already have. Use when you want the platform to do the work.
- **Accept** — manual link to a pre-existing Work you already built. Use when you've already built the thing and just want the Idea row to point at it so the catalog reflects that the proposal is done.

The `Build` button on an IdeaCard is the primary CTA. `Accept` has no button of its own: the Work form calls it when you create a Work from an Idea, and the API (`POST /api/me/work-proposals/:id/accept`) and the chat's `acceptIdea` tool call it to link a Work you built outside the queue.

**Neither always means a human pressed something.** When the spawning Mission has **auto-build Works** turned on, every Idea that Mission spawns is queued for build into its own Work on the same tick that created it — nobody clicks **Build**. It is the same Build path with the same per-Mission and account-wide budget caps: when a cap is hit the build is skipped, not retried. See [Auto-build Works](./missions.md#auto-build-works).

Pressed or automatic, every queued build runs through one gate (**Accept** does not — it only links a Work you already have — and neither does an improvement of an existing Work, or a Work you create in the form): **Enable Work agent** on `/settings/work-agent` is unchecked on every new account, and while it is off the API answers `400 "Work agent is disabled."` — the Idea still commits its `PENDING → QUEUED` transition, but no build request is created and nothing generates. See [Autonomous Operation](./autonomous-operation.md) for all three gates, or [Build a Site Fully Autonomously from a Template](../guides/autonomous-site-from-template.md) for the walkthrough.

## The Build dialog

**Build** on an Idea's card or page opens a dialog with three choices.

- **Create a new Work, or improve an existing one.** The list of existing Works holds only the ones you may edit, in the organization you are in. A Work must have been generated at least once before an Idea can improve it.
- **Work type**, for a new Work. The AI suggests one when it writes the Idea, and the dialog opens on it with a **Suggested** mark. You can pick any other type the [Work form](./work-kinds.md) offers; a type that is switched off there is switched off here too. **Repository** and **App** start from a repository address, so picking one opens their own form and leaves the Idea open.
- **Plugins.** The dialog lists the plugins the AI recommends for the Idea. The ones that are ready start ticked. The ones that still need a key or a connected account start unticked, say what is missing and link to their settings. Save the key in the tab that opens, and the plugin is ticked when you come back. A recommended plugin that does not exist or is switched off is not listed. What you tick is turned on for that Work only.

What happens next depends on the choice:

| Choice                    | What the button does                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Improve an existing Work  | **Improve this Work** starts the update at once and opens the Work. The Idea is linked to it.                                                                                                                      |
| New Work, automatic build | **Build** queues the Idea and the platform creates the Work. Offered when the [Work agent and the build executor](./autonomous-operation.md) are both on.                                                          |
| New Work, otherwise       | **Continue to the Work form** saves your choices on the Idea and opens the form on the chosen type. When you create the Work, the Idea is linked to it and the plugins you ticked are turned on before generation. |

The choices stay on the Idea, so **Retry** and **Rebuild** use the same ones.

**Builds nobody pressed** (a Mission with auto-build on) use the type the AI suggested as it is, and turn on only the recommended plugins that need no setup. Feature switches for Work types are checked in the web app, so a suggested type that is switched off there is still built when no person is involved.

## Refreshing Ideas

The **Suggest more** button in the Ideas section of the Dashboard (`/`) triggers the AI research job to generate fresh proposals based on your account context (existing Works, accepted Ideas, dismissed Ideas — the model uses all three to lean adjacent to wins, away from rejections).

The refresh is **rate-limited per account**: 3 research runs a day by default (`USER_RESEARCH_MAX_RUNS_PER_DAY` on a self-hosted deployment). The button is hidden while you are at that limit or already have 6 Pending Ideas. A refresh refused for the daily limit shows _"Daily limit reached. Try again tomorrow."_

Refreshes pull from your account's research context, **not** from any individual Mission. To generate Mission-specific Ideas, run a Mission tick (auto on the Mission's cron, or via **Run now**).

## Failed Ideas

When a build fails, the Idea moves to `FAILED` and carries diagnostic info:

| Failure kind              | What to do                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `transient-network`       | Hit **Retry** — usually self-heals on the next try.                                    |
| `transient-rate-limit`    | Wait, then **Retry**. The upstream provider is throttling.                             |
| `transient-upstream-5xx`  | Hit **Retry**. External AI/search provider returned a 5xx.                             |
| `transient-plugin`        | Plugin glitched. **Retry**; if it persists, check the plugin's health.                 |
| `permanent-invalid-input` | The prompt or suggestion can't be built. **Build** with other choices, or **Dismiss**. |
| `permanent-unknown`       | Edge case the classifier didn't recognize. **Retry**, or **Build** with other choices. |

**Retry** moves a `FAILED` Idea back to `QUEUED` and builds it again with the choices it recorded. To change those choices, press **Build** on its card: the form it opens is pre-filled from the Idea. **Rebuild** is for an Idea that already became a Work (`ACCEPTED`): it builds a new Work and keeps the existing one.

## Mission-spawned Ideas

Ideas spawned by a [Mission](./missions.md) carry a `missionId` back-reference and show up both:

- On the global `/ideas` page (alongside non-Mission Ideas).
- On the Mission's detail page, filtered to just that Mission's Ideas.

Use the Mission detail page when you want context — you can see the Mission's description and the Ideas it produced side-by-side. Use `/ideas` when you want to triage everything at once.

If that Mission has [auto-build Works](./missions.md#auto-build-works) on, its Ideas do not wait for you at `PENDING` — each one is queued for build as soon as it is spawned, so you will meet most of them already `QUEUED`, `BUILDING` or `ACCEPTED`.

## Cost & budget

Every build costs AI credits. Per-Idea spend rolls up against the Mission (if Mission-spawned) and your account-wide cap. See [Budgets & Usage](./budgets-and-usage.md) for how to set caps and what happens when one is hit.

## API

The same verbs are reachable via the API + MCP server:

| Verb               | Endpoint                                          |
| ------------------ | ------------------------------------------------- |
| List Ideas         | `GET  /api/me/work-proposals?statuses=…`          |
| Get one            | `GET  /api/me/work-proposals/:id`                 |
| Create user-manual | `POST /api/me/work-proposals`                     |
| Refresh            | `POST /api/me/work-proposals/refresh`             |
| Build options      | `GET  /api/me/work-proposals/:id/build-options`   |
| Save build choices | `PUT  /api/me/work-proposals/:id/build-choices`   |
| Build              | `POST /api/me/work-proposals/:id/build`           |
| Improve a Work     | `POST /api/me/work-proposals/:id/improve`         |
| Retry / Rebuild    | `POST /api/me/work-proposals/:id/{retry,rebuild}` |
| Dismiss            | `PATCH /api/me/work-proposals/:id/dismiss`        |
| Delete             | `DELETE /api/me/work-proposals/:id`               |
| Accept             | `POST /api/me/work-proposals/:id/accept`          |
| Per-Idea budget    | `GET  /api/me/work-proposals/:id/budget`          |

**Build**, **Retry**, **Rebuild** and **Save build choices** take the same optional body: `kind` (the Work type), `pluginIds` and `targetWorkId`. A field you leave out keeps what the Idea recorded before, and an empty body builds exactly as it did before these fields existed. **Improve a Work** needs `targetWorkId` and takes `pluginIds`. The API checks every choice again: an unknown type, a plugin that still needs a key, or a Work you may not edit is refused.

Same routes are exposed as MCP tools (`list_ideas`, `build_idea`, etc.) for external MCP clients — see the [MCP Server](./mcp-server.md) docs.
