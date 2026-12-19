# S3. App services API

What an app may ask of the gateway: models, connections to other systems, people, events, mail, usage. The app never holds a
provider key. Everything is off until the App spec asks for it and a person grants it.

## 1. Calling

- Base address in `EVER_SERVICES_URL`; private to the target where the target allows it. Version in the path: `/v1`.
- The app proves itself with `Authorization: Bearer $EVER_APP_TOKEN`. The token belongs to one deployment, is replaced at each
  deploy and at least every 30 days, and the old one works for one more hour.
- On targets with private bindings the services are called through the binding and the caller is known from it; the token is sent as
  well and both must agree. When the control plane is away and cannot replace the token after 30 days, it keeps working and the
  console says so.
- To act **for a person**, the app sends the `X-Ever-Identity` it received, until its `exp`. For longer work it calls
  `POST /v1/identity/exchange` with a valid identity token and gets an **acting token**: its own `typ`, audience `services`, bound to
  this app, same `sub` and `sid`, 10 minutes, renewable while the session lives. At each use the gateway checks that the session is
  alive and the person still has the right. Work after the person has left needs the grant "may act for me in the background":
  the app calls `POST /v1/identity/background` `{ person }` with its own app token and gets the same kind of acting token, for that app
  and that grant only; each use is in the audit list, and the person can take the grant back.
- **Developer lease.** An app that runs on a developer's computer may use the services of a real gateway with a lease: asked for by a signed-in
  person, 8 hours, for one app and the environment `development`, with that person's own rights and a small limit, ended with one click. The gateway gives it only
  after that person said yes in a session at the gateway itself; the control plane's word alone is not enough (`lease_not_confirmed`).
- Without either, the app acts for itself and only gets what `as: app` grants.
- Every answer carries `X-Ever-Request-Id`. Errors use the form of S2 §6, with the codes `not_granted`, `limit_reached`,
  `approval_needed`, `provider_error`, `not_configured`.
- `Idempotency-Key` is accepted on every call that changes something and kept for 24 hours.

A replaced app token ends one hour after the release that carries the new one is live; the token of a release that can still be switched back to stays
valid. What the product does for a gateway (mail, notice, event to outside, credit call) it checks itself: the gateway's workspace, the granted
right, the receiver, its own counts. It never takes the gateway's word for it.

Tools of the product itself that a person reaches through a gateway use a token of the product, given after that person's yes on the product's own page; a
token of the gateway's server is never accepted by the product.

## 2. Models

Request and answer formats are the ones most tools already use for chat, embeddings, speech and images, so existing client
libraries work by changing the base address.

| Call                                                                                                                             | Class used                                                              |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `POST /v1/ai/chat/completions` (stream, tools, images in, structured output)                                                     | `chat`, `fast`, `reasoning`                                             |
| `POST /v1/ai/embeddings`                                                                                                         | `embeddings`                                                            |
| `POST /v1/ai/audio/transcriptions`                                                                                               | `speech-to-text`                                                        |
| `POST /v1/ai/audio/speech`                                                                                                       | `text-to-speech`                                                        |
| `POST /v1/ai/images/generations`                                                                                                 | `image`                                                                 |
| `POST /v1/ai/rerank` (second phase)                                                                                              | `rerank`                                                                |
| `POST /v1/ai/live/session` (second phase): a short-lived key for a live audio session, with the cost limit reserved at the start | `live`                                                                  |
| `GET /v1/ai/models`                                                                                                              | the classes this app may use and their limits, never the provider's key |

Rules:

1. `model` is a class name. A product may route the classes with task classes of its own inside; the mapping stands in its documentation, and an app never sees it. A provider's model name works only if the workspace allowed "free choice" for this app.
2. The workspace maps a class to an ordered list of provider and model; the next one is tried on a provider fault, never on a refusal
   and never after the first byte of an answer was sent.
3. **Reservation before the call.** For an entry paid with credits the highest cost is held against the balance before the provider is called.
    - The highest possible cost is the input (an upper bound from its size) plus the output limit, at the highest price among the
      providers mapped to the class. If the request names no output limit, the gateway sets one from the class and from what is left,
      and sends it to the provider.
    - It is taken from every limit that applies: app, person, agent, team or unit, workspace and provider (day and month, in the workspace's time zone, UTC by default) in one atomic step in a
      strongly consistent store. A store with late consistency is never used.
    - It ends by booking the real cost, or by its own expiry (request time limit plus 60 seconds); an expired one counts as spent.
    - When the caller goes away, the gateway stops the call upstream and books what the provider reports, or what was counted.
    - The balance of our own credits is counted and enforced only at our model service, per workspace key. A gateway enforces the limits the customer set; its
      numbers never change a bill.
    - No reservation possible: 402 `limit_reached`, with the limit and the reset time. (An older model API of a product may keep its own
      code for its own keys; apps see only this one.)
4. Cost is computed from **our** price table, dated, with a visible "unknown price" state that counts with the highest known price.
5. A broken stream is booked with the tokens counted so far.
6. Bodies are not stored. Usage is stored: time, app, person, class, provider, model, tokens, cost, length of time, result.

## 3. Connections

An installed connection holds the secret **at the gateway that makes the call**, in the customer's own account. The app sees only the
result of calls. Version 1 uses the workspace's own client per provider; a broker of ours is a later, separate decision. A secret that the gateway presents is
stored sealed with a key that is not in the same store and not in its copies; a token that the gateway only checks is stored as a hash.

| Call                                                                               | Use                                                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `GET /v1/connections`                                                              | which of the app's requested connections are ready for this person        |
| `POST /v1/connections/{provider}/start`                                            | address where the person gives consent                                    |
| `POST /v1/connections/{provider}/request` `{ method, path, query, headers, body }` | one call to the provider's API through the gateway, which adds the secret |

The gateway allows only the hosts, methods and path patterns of that provider's definition. `path` starts with `/`, is added to the
definition's base address and is matched after the normalisation of S2 §2. On an edge cloud only the exact hosts of the definition are
called and no address literal, because the worker cannot see the resolved address. On the other targets the name is resolved, the
address is checked (no private ones), and the connection goes to that checked address. Redirects to another host are not followed,
size and time are limited, secrets are removed from answers. Consent returns to one fixed address at the gateway home and is bound to
the person's session. `as: person`
uses that person's own consent; `as: app` uses one the workspace gave. When the person loses access, their consent stops at once.

## 4. People

`GET /v1/people/me` · `GET /v1/people?query=` (name, picture and id of people **who can open this app**; e-mail only if granted)
· `GET /v1/people/groups`. Two notices reach the app as events: `member.added`, `member.removed`.

`POST /v1/people/{id}/notices` `{ title, text, link }` shows a notice to a person who can open this app: in the product's inbox and, when
installed, on the desktop. Limits per app and person; a person can mute an app. It needs no mail provider.

## 5. Events

- `POST /v1/events` `{ name, id, time, data }`: the name must be in `events.emits`, the data must fit its schema, at most 64 KiB.
- Delivery to `events.listens[].path`: at least once, signed like S2 §4 with `kind: service`, tried again for 24 hours with
  growing pauses, then kept in a list a person can send again. Order is not promised. `id` lets the receiver drop repeats.
- Another app's events need a grant, given once by a person.

## 6. Mail

`POST /v1/mail` `{ to[], subject, text, html, replyTo, attachments[] }`. The sender address is fixed by the workspace per app.
Limits per app and day. By default only to people of the workspace; outside addresses need a grant. Incoming mail for
`<app>@<mail domain>` is delivered to `mail.receives.path` with the result of the sender checks.

Retries for 24 hours need a queue or timers; mail needs a mail provider and, for incoming mail, an own domain. The capability report
(S1 §6) says what a target offers; a call for something it lacks answers `not_configured`.

## 7. Usage

`GET /v1/usage?from=&to=` gives the app its own use and limits, so it can tell the person before it stops.

## 8. Later (reserved names)

`/v1/files` (first use: files for a model call), `/v1/search`, `/v1/jobs`, `/v1/apps/{app}/…` (one app calls another with a grant and the person's identity).

## 9. SDK

A thin wrapper, one for TypeScript, one for Rust: `identity(request)`, `requireRole(request, role)`, `ai(request)`,
`connections(request)`, `people(request)`, `events.emit(...)`, `mail.send(...)`, `desktop` (S5). No framework. It also has a
**local mode**: `ever` in development gives a fake identity with switchable people, an echo model and a local event list, so an
app can be written without any account. Local mode works only when the environment is `local` and the services address is a loopback
address; with an app token set it refuses to start. `identity()` checks `typ`, `iss`, `aud`, `nbf`, `exp` and the algorithm and has no
switch to skip a check.

## 10. Proof

Fixtures in `fixtures/S3/`: request and answer pairs for each call, plus: no grant, removed grant, limit reached, reservation
race of 50 parallel calls (must end with nothing spent above the limit), exchange after sign-out, unknown price, broken stream, connection to a private address, redirect to another host, old
identity token, token of another app, repeated event, oversize body.

- a replaced token before and after the hour; a gateway that claims a right, a workspace or a receiver it does not have; two calls that together pass the
  credit balance.
