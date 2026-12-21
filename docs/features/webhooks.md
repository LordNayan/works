---
id: webhooks
title: Outbound Webhooks
sidebar_label: Webhooks
description: Register HTTPS endpoints that receive signed POSTs when your Works are created, generated or deployed — subscriptions, HMAC signature verification, retries with backoff, and the deliveries log.
---

# Outbound Webhooks

An **outbound webhook** is a URL of yours that Ever Works calls when something happens inside the platform. You register the endpoint once, the platform hands you a signing secret, and from then on every matching event arrives as a signed `POST` with a JSON body — a Work finished generating, a deployment went live, a deployment failed.

This is the mirror image of [Inbound Triggers](/features/inbound-triggers). A trigger is _the outside world calling the platform_; a webhook subscription is _the platform calling the outside world_.

:::note Dashboard screen and API
**Settings → Webhooks** (`/settings/integrations/webhooks`) creates, pauses, resumes, tests, rotates and deletes subscriptions and shows their deliveries. There is no `ever-works webhooks` CLI command. The same actions are available over REST at `/api/webhooks`, and everything below is written against that API.
:::

:::info Not the same thing as the internal event bus
[Event & Notification System](/advanced/webhook-system) documents the **internal** NestJS `EventEmitter2` bus that platform services and plugins subscribe to in-process. That page is for plugin authors. This page is the **external, over-the-wire** surface — HTTPS calls that leave the platform and land on your server.
:::

## The API at a glance

Every route is authenticated. Send either your dashboard session cookie or an [API key](/features/api-keys) as `x-api-key: ew_live_…` (or `Authorization: Bearer ew_live_…`). Anything belonging to another account answers **404**, never 403 — the API refuses to confirm that an id it does not own exists.

| Route                                            | Method   | What it does                                                                                                                                                                                 | Rate limit |
| ------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `/api/webhooks`                                  | `GET`    | List your subscriptions, whatever their status (active, paused, failed or disabled). No secret material is ever returned.                                                                    | global     |
| `/api/webhooks`                                  | `POST`   | Create a subscription. Returns the raw `signingSecret` **once**.                                                                                                                             | 10 / min   |
| `/api/webhooks/:id`                              | `PATCH`  | Pause (`{"status":"paused"}`) or resume (`{"status":"active"}`) a subscription. A v2 subscription can also change `url`, `events`, `organizationIds`, `excludeOriginTags` and `description`. | 20 / min   |
| `/api/webhooks/:id`                              | `DELETE` | Delete a subscription. Irreversible; answers `204`.                                                                                                                                          | global     |
| `/api/webhooks/:id/test`                         | `POST`   | Fire a synthetic `webhook.test` delivery now and return the outcome inline.                                                                                                                  | 5 / min    |
| `/api/webhooks/:id/rotate-secret`                | `POST`   | Mint a new signing secret. The old one is irretrievable afterwards.                                                                                                                          | 5 / min    |
| `/api/webhooks/deliveries`                       | `GET`    | Recent deliveries across your subscriptions, newest first. Optional `subscriptionId` and `limit` (default 50, at most 200).                                                                  | global     |
| `/api/webhooks/deliveries/:deliveryId/redeliver` | `POST`   | Re-enqueue one past delivery, reusing its original payload. Answers `202`.                                                                                                                   | 10 / min   |
| `/api/webhooks/integration-keys`                 | `GET`    | The subscriptions owned by the integration keys you manage. See [Webhooks of integration keys](#webhooks-of-integration-keys).                                                               | global     |

An [integration key](/features/api-keys#integration-keys) (`ew_int_…`) cannot call these routes. It manages the subscriptions it owns through `/api/integrations/v1/webhooks`, with the `webhooks:manage` scope.

## Which events fire

A v1 subscription is either **account-scoped** (no `workId`) or **Work-scoped** (`workId` set — the caller must be allowed to view that Work, or the create call answers 404). Account-scoped subscriptions receive the events of every Work you own; Work-scoped subscriptions receive only that Work's.

| Event                       | Fires when                              | Extra payload fields                                             |
| --------------------------- | --------------------------------------- | ---------------------------------------------------------------- |
| `work.created`              | A Work is created                       | `workId`, `workName`                                             |
| `work.generation.completed` | A generation run finishes               | `workId`, `workName`, `itemsCount`, `generateStatus`             |
| `deployment.dispatched`     | A deployment is handed to its provider  | `workId`, `providerId`, `providerName`                           |
| `deployment.completed`      | A deployment succeeds                   | `workId`, `providerId`, `providerName`, `url`                    |
| `deployment.failed`         | A deployment reaches a terminal failure | `workId`, `providerId`, `providerName`, `terminalState`, `error` |
| `webhook.test`              | You call `POST /api/webhooks/:id/test`  | `note`                                                           |

That is the whole catalog of a v1 subscription, which receives every event in its scope. A v2 subscription picks its own `events` (catalog types, `<prefix>.*` or `*`) and the `organizationIds` it covers.

## Webhooks v2: organization events

A v2 subscription follows what happens inside one or more [Organizations](/features/organizations): Tasks, Agents, Missions, Knowledge Base documents and the rest of the event catalog below. Send `events` and `organizationIds` together to create one. With neither, the call creates a v1 subscription; with only one of the two, it answers `400`. **Settings → Webhooks** always creates v2 subscriptions: its **New webhook** dialog asks for at least one Organization and one event group.

### Who a subscription belongs to

| Kind                  | Scoped by                                                       | Receives                                  |
| --------------------- | --------------------------------------------------------------- | ----------------------------------------- |
| v1, no `workId`       | Your account                                                    | The v1 events of every Work you own       |
| v1 with `workId`      | One Work you can view                                           | That Work's v1 events                     |
| v2                    | `organizationIds`, 1 to 50 Organizations                        | The catalog events of those Organizations |
| v2, integration-owned | The Organizations of its integration key, a subset of the key's | The same, as long as the key stays active |

Every listed Organization must belong to your account's Tenant (see [Tenant vs. Organization](/features/organizations#tenant-vs-organization)), or the call answers `404`. A v2 subscription cannot also carry a `workId`.

A v2 subscription receives only events that happen after it was created. A subscription you created receives an event only while you are still a member of that Organization and can still read the record in the app; a private record arrives only as its id-only `*.visibility_changed` notice. Events of your personal scope, outside any Organization, never arrive.

### Choosing events

Each entry of `events` is one of:

- an exact event type, such as `task.comment.created`;
- a group, written `<prefix>.*`, such as `task.*`. It matches every type that starts with `task.`, and never a longer word such as `taskforce.x`. The prefix must exist in the catalog;
- `*`, every type.

Up to 200 entries, each at most 64 characters. `task.runtime_updated` (pull request, CI and run state) is frequent, so it is delivered only when you name it exactly: neither `*` nor `task.*` includes it. The **New webhook** dialog offers one checkbox per group, plus a separate one for `task.runtime_updated`.

| Group            | Event types                                                                                                                                                                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organization.*` | `created`, `updated`, `member.added`, `member.updated`, `member.removed`                                                                                                                                                                                                                                                                                      |
| `agent.*`        | `created`, `updated`, `status_changed`, `archived`, `deleted`, `visibility_changed`                                                                                                                                                                                                                                                                           |
| `team.*`         | `created`, `updated`, `deleted`, `member.added`, `member.updated`, `member.removed`, `resource.added`, `resource.removed`                                                                                                                                                                                                                                     |
| `work.*`         | `created`, `updated`, `archived`, `deleted`, `member.added`, `member.updated`, `member.removed`                                                                                                                                                                                                                                                               |
| `mission.*`      | `created`, `updated`, `status_changed`, `deleted`, `goal.linked`, `goal.unlinked`, `work.linked`, `work.unlinked`, `visibility_changed`                                                                                                                                                                                                                       |
| `goal.*`         | `created`, `updated`, `status_changed`, `archived`, `unarchived`, `deleted`, `progress_changed`, `visibility_changed`                                                                                                                                                                                                                                         |
| `idea.*`         | `created`, `updated`, `status_changed`, `deleted`, `visibility_changed`                                                                                                                                                                                                                                                                                       |
| `task.*`         | `created`, `updated`, `transitioned`, `deleted`, `assignee.added`, `assignee.removed`, `watcher.added`, `watcher.removed`, `block.added`, `block.removed`, `relation.added`, `relation.removed`, `comment.created`, `comment.updated`, `comment.deleted`, `attachment.added`, `attachment.removed`, `visibility_changed`, and `runtime_updated` by exact name |
| `inbox.*`        | `item.created`, `item.answered`, `item.state_changed`, `item.deleted`, `item.updated`                                                                                                                                                                                                                                                                         |
| `kb.*`           | `document.created`, `document.updated`, `document.moved`, `document.archived`, `document.unarchived`, `document.deleted`, `document.review_changed`, `folder.created`, `folder.updated`, `folder.deleted`                                                                                                                                                     |
| `email.*`        | `message.received`, `message.sent`, `message.status_changed`                                                                                                                                                                                                                                                                                                  |

`inbox.*` and `email.*` events are one person's messages. They go only to a subscription owned by an integration key that holds `inbox:read` or `email:read`; a subscription you create in Settings never receives them.

Each v2 delivery is one event envelope with `id`, `seq`, `type`, `version`, `occurredAt`, `tenantId`, `organizationId`, `aggregate`, `actor`, `origin`, `changedFields`, `data`, `previous` and, when set, `correlationId`. Its headers are listed in [What arrives on the wire](#what-arrives-on-the-wire). So the v2 `work.created` is a different delivery from the v1 `work.created` in the table above, even though the two share a name.

### Skipping your own changes

When your system writes to Ever Works and also listens to its events, it would receive its own changes back. To avoid that, send an `X-Sync-Origin` header on your writes, and list the same value in the subscription's `excludeOriginTags`. Events caused by a write that carried one of those tags are not delivered.

- A tag is 1 to 100 printable characters, without spaces. Any other value is ignored, and the write still succeeds.
- Matching is exact. A subscription takes up to 20 tags.
- Ever Gauzy tags its writes `gauzy:<connectionId>`.
- In the **New webhook** dialog, the **Skip events from these origins** field takes a comma-separated list.

### Webhooks of integration keys

A subscription created through the integration API belongs to the integration key, and lists only Organizations that key is pinned to. The same rule holds when you edit it from Settings. When the key is revoked, its subscriptions switch to `disabled`, and a disabled subscription can no longer be paused or resumed.

`GET /api/webhooks/integration-keys` lists these subscriptions, without any secret material, for the keys you manage. The Tenant owner gets the subscriptions of every active key in the Tenant. An Organization admin gets those of the keys they created. Anyone else gets an empty list. **Settings → Integrations → Ever Gauzy** shows the same subscriptions under each key.

## What arrives on the wire

Every delivery is a single `POST` whose body is JSON. The envelope always carries `event`, `sentAt` (ISO-8601) and `accountId`, plus the extra fields from the table above:

```json
{
	"event": "deployment.completed",
	"sentAt": "2026-09-04T09:12:44.108Z",
	"accountId": "9f1c…",
	"workId": "3a7e…",
	"providerId": "vercel",
	"providerName": "Vercel",
	"url": "https://my-directory.example.com"
}
```

Four headers ride with a v1 delivery. A v2 delivery keeps `X-Ever-Works-Event` and `X-Ever-Works-Delivery`, replaces the two `sha256=` headers with `X-Ever-Works-Signature: t=<unix>,v1=<hex>` (an HMAC-SHA256 of `<t>.<raw body>`), and adds `X-Ever-Works-Event-Id`. The v1 headers:

| Header                       | Value                                                                       |
| ---------------------------- | --------------------------------------------------------------------------- |
| `X-Ever-Works-Event`         | The event name, e.g. `deployment.completed`                                 |
| `X-Ever-Works-Delivery`      | The delivery id — the same id the deliveries log shows                      |
| `X-Ever-Works-Signature-256` | `sha256=<hex>` — HMAC-SHA256 of the raw body under your signing secret      |
| `X-Hub-Signature-256`        | A GitHub-style alias carrying the **same** value, for receivers wired to it |

## How to register a webhook

1. **Create the subscription.** `workId` is optional — omit it to receive events for every Work you own.

    ```bash
    curl -X POST http://localhost:3100/api/webhooks \
      -H "Authorization: Bearer <session-token>" \
      -H "Content-Type: application/json" \
      -d '{"url": "https://hooks.example.com/ever-works"}'
    ```

2. **Store the `signingSecret` from the response immediately.** It is returned only in that one response body and is never readable again — the platform keeps only an AES-256-GCM envelope of it. Lose it and your only route back is `rotate-secret`.

3. **Verify the signature on your side** before trusting a body (see below).

4. **Test-fire it** and read the outcome inline, before anything real depends on it:

    ```bash
    curl -X POST http://localhost:3100/api/webhooks/<subscription-id>/test \
      -H "Authorization: Bearer <session-token>"
    ```

    The response reports `outcome`, the HTTP `status` your endpoint returned, and `ok`. The attempt is also recorded in the deliveries log.

5. **Watch the deliveries log** as real events start flowing:

    ```bash
    curl http://localhost:3100/api/webhooks/deliveries \
      -H "Authorization: Bearer <session-token>"
    ```

## Verifying the signature

The signature is `HMAC-SHA256(signingSecret, rawBody)`, hex-encoded and prefixed with `sha256=`. Two rules matter:

- Verify against the **raw request bytes**, not a parsed-and-re-serialized object. Whitespace, key order and unicode escaping all change the hash.
- Compare in **constant time**. A plain `===` leaks the expected signature one byte at a time.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(rawBody: Buffer, header: string | undefined, secret: string): boolean {
	if (!header) return false;
	const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
	const a = Buffer.from(header);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}
```

Worked receivers for Node.js, Bun and Deno live in the receiver-side contract, the [webhook delivery spec](/specs/features/webhook-delivery).

## Retries, backoff and dead-lettering

A delivery is attempted, classified, and retried only when retrying could plausibly work:

| What your endpoint did                        | Outcome             | Retried?                                    |
| --------------------------------------------- | ------------------- | ------------------------------------------- |
| Answered `2xx`                                | `success`           | No — the failure counter resets             |
| Answered `3xx`                                | `redirect_refused`  | **No** — redirects are never followed       |
| Answered `4xx`                                | `client_error`      | **No** — the request was wrong, not unlucky |
| Answered `5xx`, or the connection failed      | `server_error`      | Yes                                         |
| Took longer than 10 s                         | `timeout`           | Yes                                         |
| Body would exceed 1 MiB                       | `payload_too_large` | **No** — refused before it is signed        |
| URL resolved to a private or internal address | `ssrf_blocked`      | **No** — that URL can never be safe         |

Retries use exponential backoff with jitter, starting around 30 s and capping at 24 h, for up to `WEBHOOK_MAX_CONSECUTIVE_FAILURES` attempts (default `10`).

:::warning A dead-lettered subscription does not resume by itself
After that many **consecutive** failures the subscription flips to `status: failed` and stops receiving deliveries. It stays in `GET /api/webhooks`. Fix your endpoint, then resume it with `PATCH /api/webhooks/:id` and `{"status":"active"}`, which resets the failure streak. A resumed subscription counts toward the limit of 25 active subscriptions.
:::

## Pausing, rotating and deleting

- **Pause** — `PATCH /api/webhooks/:id` with `{"status":"paused"}`. Deliveries stop.
- **Resume**: `PATCH /api/webhooks/:id` with `{"status":"active"}`. Deliveries start again and the failure streak resets. A `disabled` subscription cannot be resumed: create a new one.
- **Rotate the secret** — `POST /api/webhooks/:id/rotate-secret` returns a new raw secret once. On a v1 subscription the old secret stops at once, so deploy the new one to your receiver in the same change window. On a v2 subscription the old secret keeps signing as a second `v1=` value for 24 hours by default.
- **Delete** — `DELETE /api/webhooks/:id`, answering `204`. There is no undo.
- **Changing the URL of a v1 subscription is not an edit.** `PATCH` only moves its `status`; a new destination means a new subscription, so whoever owns the old endpoint gets a clear signal (deliveries stop) instead of a silent redirect. A v2 subscription accepts a new `url` in the same `PATCH`.

## Limits and guardrails

| Guardrail            | Value                                                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active subscriptions | **25** per account; the 26th `POST` answers 400                                                                                                                 |
| Scheme               | `https://` required outside local dev and test, so a signed body never crosses plaintext                                                                        |
| SSRF                 | Loopback, private, link-local, CGNAT and cloud-metadata targets are refused at create time, again at redeliver, and again at delivery                           |
| Redirects            | Never followed — the URL you registered is the URL that is called                                                                                               |
| Body size            | 1 MiB, enforced before signing                                                                                                                                  |
| Per-attempt timeout  | 10 s                                                                                                                                                            |
| Secret at rest       | AES-256-GCM under `PLATFORM_ENCRYPTION_KEY`. Without that key set, a non-local instance **refuses** to mint a signing secret rather than store one in cleartext |
| Delivery log page    | Newest first. `limit` defaults to 50 and is capped at 200; `subscriptionId` narrows it to one subscription                                                      |

## Replaying a delivery

Every attempt is recorded with its `event`, `status`, `attempts`, `lastResponseStatus`, `lastOutcome`, `lastError`, `durationMs` and — when the delivery ran on Trigger.dev — its `triggerRunId`. To replay one:

```bash
curl -X POST http://localhost:3100/api/webhooks/deliveries/<delivery-id>/redeliver \
  -H "Authorization: Bearer <session-token>"
```

The replay reuses the **original** payload, so your receiver sees exactly what it would have seen the first time. It is recorded as a new delivery row, and the response carries the new `deliveryId` plus the `runId` when one exists.

## Related

- [Inbound Triggers](/features/inbound-triggers) — the other direction: a signed call from outside spawns a Task
- [Notifications](/features/notifications) — the human-facing delivery surface (bell, Slack, Discord, Telegram, WhatsApp)
- [Digests](/features/digests) — scheduled briefings built on the same notification stack
- [API Keys](/features/api-keys) — the `ew_live_…` credential these routes accept
- [Activity](/features/activity) — the in-platform log of the same events
- [Event & Notification System](/advanced/webhook-system) — the internal `EventEmitter2` bus these outbound deliveries are fanned out from
- [Webhook delivery contract](/specs/features/webhook-delivery) — the full receiver-side spec, with worked Node.js, Bun and Deno receivers
- [Authentication](/api/authentication) — how the API decides who you are
