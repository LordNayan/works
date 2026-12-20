# S2. Gateway protocol

What every gateway does in front of every app, on every target. An app written against this text runs behind either product.

## 1. Parts and addresses

| Part                            | Address                        | Notes                                                                                           |
| ------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------- |
| Gateway home                    | `apps.<domain>` (configurable) | sign-in, the person's list of apps, administration, MCP, services, the one authorisation server |
| App                             | `<app>.<domain>`               | served **by the gateway**; the app itself has no public address                                 |
| Preview                         | `<app>--<preview>.<domain>`    | same rules, own environment, own data unless the person chose otherwise                         |
| Reserved path on every app host | `/.ever/*`                     | answered by the gateway, never forwarded                                                        |

**With an own domain**: one route and one DNS record per app, both in the ledger, unless the zone or sub-level is given to apps alone;
only then a wildcard is used. The gateway never answers for a host it does not know.

**Without an own domain**: each app gets a thin front part with its own free address, so every app still has its own web origin. The
front part reaches the gateway over a private binding to a **named** entry that cannot be reached from outside. The binding's fixed
properties name the app and its host; the gateway reads them from there and never from the request. The default entry loses
these properties when the gateway has a placement hint, so it never reads them. Where a target has no such binding, each front part has its own key and signs host,
method, path and time for 30 seconds. Limits that are shown before the person chooses this form: about 49 apps on the cloud's free
plan (two workers per app), no previews by default, and a few programs are refused by their
name (one language's built-in client today); a name of their own lets them pass. On the free address the cloud obeys a version override before our code runs, so a test version of the gateway or of a front part
stays in a deployment only while it is tested.

**On a host suffix shared with other customers** (our generated hosts) a notice is shown, and an app marked sensitive is not offered it.

## 2. Life of a request

1. Find the app by exact host. The host is taken from the connection or the trusted binding, lower-cased, without port and without
   a trailing dot; a forwarding header sent by a client never names it. Unknown host: 404 `app_not_found`, the same for an app
   of another gateway or workspace. An app of this gateway sends a visitor to sign in (step 5), so its address is no secret.
2. Remove from the outside request: `X-Ever-Identity`, `X-Ever-Request-Id`, `X-Ever-Account`, `X-Ever-Route` and every
   header whose name starts with `X-Ever-Gateway-` (new headers of the gateway use this prefix). Every other `X-Ever-*` name is removed too, except the
   signed names between apps listed in `fixtures/S2/headers/pass.json`: `X-Ever-Client-IP`, `X-Ever-Timestamp`, `X-Ever-Signature`,
   `X-Ever-Signature-256`, `X-Ever-Delivery`, `X-Ever-Token`, `X-Ever-Email-Signature` and the names that start with `X-Ever-Works-`. Also removed: `Forwarded`, every
   `X-Forwarded-*`, `X-Real-IP`, headers that steer the cloud itself (such as a version override), and the names in `access.signIn.headers`. An `Authorization` value
   that holds a token of this gateway is removed before the app sees the request; the app's own tokens pass. The same on a WebSocket
   upgrade.
    - **Names** are compared without letter case and with `_` read as `-`. A header whose name holds a character other than letters, digits and `-` is removed, so one with `_` too;
      reading `_` as `-` matters for names written with `_` in `access.signIn.headers` and in `Connection`.
      Headers named in `Connection` are removed, then `Connection` itself, before step 9; `Upgrade` is kept only for an accepted upgrade. Removed as well, because they belong to one connection: `Keep-Alive`, `Proxy-Connection`,
      `Proxy-Authorization`, `Transfer-Encoding`. And `X-Original-URL` and `X-Rewrite-URL`, because some frameworks take the path from them.
    - **Names an app could take for the caller's address** are removed: `CF-Connecting-IP`, `True-Client-IP`, `X-Client-IP`, `X-Cluster-Client-IP` and the
      client-address header of one more content delivery network; the
      address stands in `X-Forwarded-For` (step 9). `Proxy` is removed, because some programs take their own outgoing proxy from it.
    - **On a public route** `X-HTTP-Method-Override`, `X-HTTP-Method` and `X-Method-Override` are removed too: the method was decided before the app saw the request.
    - **A token of this gateway starts with `evg_`.** One that does not verify answers 401 and is never forwarded; the same for a value that holds `evg_` in any other form (another scheme, inside a basic sign-in). Any other `Authorization` value passes
      to the app and gives no identity: on a route that is not public step 5 answers 401.
    - The paths of `events.listens`, `mail.receives` and schedules answer 404 to every request from outside. They are compared in the most lenient reading: escapes decoded, doubled slashes merged,
      path parameters after `;` dropped, letter case ignored.
3. `/.ever/*`: handled here. **Own pages:** a request that changes something on the home host or under `/.ever/` of any host is accepted only when its
   `Origin` is that same host and it carries the form token bound to the session; these pages send `frame-ancestors 'none'`. Anything else answers
   `origin_refused`.
4. Public route (method and path match): continue as the person, if a valid session is present and the request passes step 7;
   otherwise as `nobody`.
   **4a. Preflight.** `OPTIONS` with `Access-Control-Request-Method` is answered by the gateway itself, without a session: 204 with the allow headers when
   `Origin` is the same host, an app with a grant to this app, or an origin the App spec lists; otherwise 403. It repeats the method and the names that were asked and sends no `Access-Control-Max-Age`.
   It never reaches the app unless the App spec says `access.cors: app`.
5. Session cookie or bearer token. Otherwise a top-level `GET` navigation is sent to sign in; every other request gets 401 with a
   JSON body. A request body is never replayed after sign-in. An answer the gateway makes itself to an origin that 4a allows carries
   `Access-Control-Allow-Origin` with that origin, `Access-Control-Allow-Credentials: true` and `Vary: Origin`, so the calling app can read it.
6. Access: the person's grant for this app, read from the current policy. No grant: 403 with a page that lets them ask.
7. **Cross-app and cross-site check**, for every method except `GET`, `HEAD`, `OPTIONS`, and for every WebSocket upgrade.
   `Origin` present: the same host passes, which means the same web origin: scheme, host and port as the browser sees them; another app of this gateway needs a grant between the two apps; any other origin is
   refused unless the App spec lists it. A listed origin never replaces the grant of an app of the same gateway. `Origin` absent: `Sec-Fetch-Site` of `same-origin` or `none` passes, `same-site` and
   `cross-site` are refused. Both absent: passes only with a bearer token, not with a cookie. "Same site" is never a reason to pass.
8. Cookies. A request with more than one `__Host-ever_app`, `__Host-ever_home` or `__Host-ever_state` is refused with 400
   `bad_cookie`. The gateway's own cookies are removed; the app's pass. From the answer, a `Set-Cookie` whose name starts with
   `__Host-ever_` or `__Secure-ever_` is dropped, and a `Domain` attribute is removed.
9. Add `X-Ever-Identity`, `X-Ever-Request-Id`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Forwarded-For`. The last one holds exactly
   one address, the caller's: the peer of the connection, or, when the gateway runs behind an entry whose address ranges were named at
   installation, the last address that this entry added. If the last value is no address, the peer counts. A range that covers everybody (`/0`) is refused. A forwarded header from any other peer is never believed.
   On the edge cloud the gateway also writes the same one address as `CF-Connecting-IP` and `X-Real-IP`, because apps made for that cloud read them; it takes it from the cloud's own header of the incoming request. On every other target
   both stay removed.
10. Forward. Answers are streamed and server-sent events are not buffered. Request bodies are streamed by the gateway; on the edge cloud the cloud itself collects a request body before the gateway starts and
    refuses one above its limit (100 MB on the free address), and the capability report says so (`requestBody: collected`). Larger files go straight to the store with a signed address. For a WebSocket or a long streamed answer the
    gateway stays in the path and checks the right again at least every 60 seconds, and for a connection that a page of another origin opened also whether that origin may still call the app. The only
    upgrade it carries on is `websocket`; any other `Upgrade` field is taken off and the request goes on as an ordinary one. Where a target does not allow that, a connection
    lives at most 15 minutes and the client connects again (the SDK does it); the capability report says which (the edge cloud allows it). Connections that the old code of a gateway
    holds after a new release of it are ended within 15 minutes by this check. Where nobody trusted can end the connection, upgrades on routes
    that are not public are offered only to apps that use the SDK, and the plan says so.
11. On answers of routes that are not public, when the app did not set them: `Cross-Origin-Resource-Policy: same-origin`,
    `X-Content-Type-Options: nosniff`, `frame-ancestors 'self'`. An app opts out in its spec. An `X-Frame-Options` of the app counts as its own rule for frames when its value is `DENY` or `SAMEORIGIN` (browsers ignore others): then no `frame-ancestors` is added, which would weaken a `DENY`.
    **Who may read an answer of the app** follows the same rule as 4a, on every method. With `access.cors: gateway` the app's own `Access-Control-Allow-Origin` and
    `Access-Control-Allow-Credentials` are removed. For an origin that 4a allows the gateway sets both (that origin, `true`) and adds `Origin` to `Vary`. For any other origin only the value `*` of the app stays,
    without credentials. `Access-Control-Expose-Headers` passes. While the app has at least one grant from another app or one listed origin, `Origin` is added to `Vary` on every answer, also for a request without `Origin`, so that a cache
    never hands a stored answer to the wrong reader. Reason: `GET` is not checked in step 7, apps of one domain are the same site and so carry the session, and many programs answer with whatever origin
    asked; without this rule one app could read another with the person's rights. With `access.cors: app` the app's fields pass, and the plan says what that opens.

**Test call.** The product that releases an app may send a signed request to a version that is not live yet (S6 §3, `verified`), or
to the live version for a health check: a
short-lived token of kind `service` with `aud` of the app and the digest of the release in it, signed with the policy key, accepted only by the
gateway of that app, each token once. It opens no session and counts in no statistic of people. It is accepted only with
`GET` and `HEAD` on the paths the app's document names for health and for the check after a release, and for the question that reads the tool list on
the app's tool path (the protocol's opening message and the list question; the gateway keeps the list and reports names, texts, schemas and hashes, no other
body leaves it). Everything else answers `test_path_refused`.

**Paths.** Normal form: hexadecimal digits of escapes in upper case; escapes of letters, digits, `-`, `.`, `_`, `~` decoded; `.` and
`..` segments removed; nothing else changed (slashes are not merged, an escaped slash stays escaped). The gateway decides on the
normal form and forwards the normal form. Refused with 400 `bad_path`: a zero byte, a backslash or its escape, a `%` without two
hexadecimal digits, an escaped percent sign followed by two hexadecimal digits, a dot segment written with escapes, `..` above the
root, an escaped slash in a path that matches a public route or `/.ever/` (the border of `/.ever/` included, as in `/.ever%2Fx`), a raw character outside
printable ASCII, a raw `?` or `#` inside the path, and a segment that is `.` or `..` followed by `;` or its escape, or beside an escaped slash, because some servers read it as a dot
segment. Refused too: a path that is not `/.ever` or below it, but is in the most lenient reading (§2 step 2), as `//.ever/x`, `/.EVER/x` and `/.ever;a/x`, because a server behind could take it for ours.
A public route matches exactly, or as a prefix that ends at a segment border; letter case counts.

## 3. Sign-in and sessions

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as App host (gateway)
  participant G as Gateway home
  participant I as Identity provider
  B->>A: GET /page (top-level)
  A->>B: 302 to G /authorize (app, return path, state) + state cookie
  B->>G: GET /authorize
  G->>I: sign in if there is no session (code flow with PKCE)
  I->>G: code
  G->>B: 302 to A /.ever/session?code&state
  B->>A: code + state cookie
  A->>B: app session cookie, 302 to /page
```

- Gateway home session: `__Host-ever_home`. App session: `__Host-ever_app`, valid for that host only. Both `Secure`, `HttpOnly`,
  `Path=/`, `SameSite=Lax`, opaque random value, stored only as a hash.
- State cookie: `__Host-ever_state`, `HttpOnly`, `SameSite=Lax`, 10 minutes, one per app host.
- `/authorize` accepts only a host that is in the policy and returns only to `/.ever/session` of that host. The return path starts
  with one `/` and has no second `/` or `\` after it, also not escaped.
- The hand-off code: one use, 60 seconds, bound to app, state cookie and return path.
- A person without a grant gets no app session.
- Lifetimes (defaults, changeable by the workspace): home 30 days idle, app 7 days idle, 24 hours for administration, fresh sign-in
  within 10 minutes for dangerous actions.
- Sign-out: `/.ever/sign-out` ends this app; the home page ends all. Removing a person ends their sessions within 60 seconds.

**Sources of people**: any OpenID Connect provider (with group claims), the product's own account (it also covers providers that
are not OpenID Connect), e-mail code, passkey. An e-mail
code is offered only where mail can be sent. A passkey is bound to the home's host, so moving the home needs another way in. Second
phase: SAML and SCIM; the policy already holds groups, so they change no token and no document.

**Recovery without us**: recovery codes are shown once at install, and whoever controls the cloud account or server can always reset
the first administrator.

**One authorisation server per gateway** serves OpenID Connect clients (apps in `oidc` mode) and MCP clients (S4). Exact return
addresses, PKCE, the client id as audience. New clients are limited per address; one that nobody approved is removed after 24 hours.

**Desktop shells.** The desktop shell of each product is a built-in public client of this server (Ever Works: `ever-works-desktop`; the shell of the other product has an id of its own): PKCE, return
only to the shell's own scheme, no secret, never removed as unapproved. Its token is a desktop session of one person at this gateway and is rotated at each
use. `/authorize` for an App accepts it in `Authorization: Bearer` in place of the home cookie, only when the request carries no `Origin` header, and answers
with the address a signed-in browser would be sent to; the shell loads that address in the App's own view. The token opens nothing else: no administration, no
service, no tool.

A source that the product itself runs tells a gateway who a person is without a question only when that person has a part in the gateway's workspace.
Anybody else sees one page that names the workspace and the values, and says yes first.

## 4. Identity token

Header `X-Ever-Identity`, a JWT signed with ES256, `typ: ever-identity+jwt`, with `kid`.

| Claim                                        | Meaning                                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iss`                                        | gateway home address                                                                                                                                     |
| `aud`                                        | `app:<app id>:<environment>`; a preview's environment is `preview:<name>`                                                                                |
| `sub`                                        | stable id of the person, agent or service in this workspace; not the e-mail                                                                              |
| `kind`                                       | `person`, `agent`, `service`, `nobody`                                                                                                                   |
| `act`                                        | when an agent or service acts for somebody: `{ sub, kind }` of the one acting                                                                            |
| `email`, `email_verified`, `name`, `picture` | only for `person`. Every app that the person opened gets them, until S1 has a field with which an app asks for less; the plan of an installation says so |
| `roles`                                      | array, from `access.roles` plus `user`, `admin`                                                                                                          |
| `wks`, `env`, `sid`                          | workspace, environment, random id stored with the session                                                                                                |
| `iat`, `nbf`, `exp`, `jti`                   | `exp` = `iat` + 120 s; accepted clock difference 30 s                                                                                                    |

- Key set: `GET <gateway home>/.well-known/ever-apps/jwks.json`, or through the private binding. Keys rotate every 90 days by
  default: a new key is published at least 24 hours before it signs and stays 24 hours after its last use. An SDK keeps keys at most
  10 minutes and asks once more when it meets an unknown `kid`. A withdrawn key stops working within those 10 minutes. No app is
  redeployed.
- An app **must** check signature, `typ`, `iss`, `aud`, `nbf`, `exp` and that `alg` is `ES256`. The SDK does it in one call. `nobody`
  has no `email` and no roles.
- The gateway may reuse one token for the same session and app for up to 30 seconds. `jti` names the token, the request id names the
  request.
- Identity tokens, access tokens, acting tokens (S3) and ID tokens have different `typ` and `aud` and are never accepted for one
  another. Nothing accepts a token after `exp`.

Other modes: `headers` sends plain values named by the App spec, only where nothing but the gateway can reach the app (S1 §3.3);
`oidc` gives the app its own client at the authorisation server; `own` sends the identity token too and changes nothing in the app.

## 5. Policy document

The control plane gives the gateway one signed document, by push or by the gateway asking for it; the gateway decides alone from it.
One gateway belongs to one workspace on one target. One program may run many gateways; then each has its own keys, its own store
space and its own document, and a request reaches only the gateway of its host.

<!-- prettier-ignore -->
```json
{ "protocol": 1, "gateway": "gtw_…", "version": 412, "localSeen": { "number": 17, "id": "lch_…" }, "issuedAt": "...", "staleAfter": "PT24H", "refuseAfter": "P30D",
  "workspace": "wks_…", "owner": "cp_…",
  "apps": [{ "id": "app_…", "environment": "production", "host": "notes.example.com", "route": {},
    "access": { "default": "members", "publicRoutes": [], "roles": [] },
    "grants": [{ "subject": "grp_…", "role": "editor" }],
    "services": { "ai": {}, "connections": [], "tools": [] } }],
  "people": [{ "id": "per_…", "status": "active", "groups": ["members", "grp_…"] }],
  "groups": [{ "id": "grp_…", "name": "Editors", "claim": "editors" }],
  "limits": {}, "signIn": {} }
```

**Fields of an app.** `id`, `environment`, `host`; `route` with exactly one of `binding`, `inner`, `service`, `port`; `access` with `default`, `publicRoutes`, `roles`, `foreignOrigins`, `frameable`,
`resourcePolicy`, `cors`, `adminsMayOpen` (S1 §3.3); `signIn` with `mode` and `headers`; `grants` with `subject`, `role`, `mailDomain`, `until`; `closedPaths` (answered with 404 from outside, §2);
`checkPaths` (health and test paths); `state` (`ready`, `deploying`, `needsSetup`, `paused`, `off`, `removed`; left out: the gateway knows only what it sees); `mode`, `until`, `services`.
`limits`, `signIn` and `services` may be left out or be empty; what stands in them is read by the part of the gateway that uses it, and a field that this part does not know counts as unknown too.
**Spelling of `route`.** Two routes are the same if they are the same letter for letter, so each has one spelling and another one refuses the document (`form`): `service` is `http://<name>.<namespace>:<port>`
(always both names and the port, lower case, nothing after it; the namespace is not a number, also not one that starts with `0x`, because a host that ends so is read as an IP address), `inner` a host as in `host`, `binding` `[A-Z][A-Z0-9_]*` with at most 64 characters, `port` a number. A gateway takes only the kinds it
can serve: at the edge `binding` and `inner`, in a cluster `service`, on a node and on a person's own computer `port`.
**Fields of `signIn`** of the document, all optional: `lifetimes` with `home`, `app`, `admin`, `fresh` (defaults in §3), each with one unit: `P<n>D`, `PT<n>H` or `PT<n>M`; at most 90 days, 30 days,
1 day and 1 hour, at least 5 minutes, for `fresh` 1 minute; `secondFactor`: `off`, `admins` (default) or `everyone`; `failClosed`: `false` (default) or `true`. Another value refuses the document (`form`).
Sign-in sources never stand in the document: an owner changes them on the gateway's own page only, so nobody who holds the control plane can add one.
**Times** are UTC and end in `Z`, to the second or with exactly three digits after it; `mode` is `readOnly` or left out. Other spellings refuse the document (`form`).
**For which gateway.** `gateway` is the id given at the installation. A document with another `gateway` or `workspace` is refused, also when the signature is right and the number is higher: one key
signs for all gateways of a workspace, and each has its own numbers. Another `owner` is refused unless rule 1 changes it.
**Refused** always means the whole document, and the one in force stays. The report (rule 7) names the reason: `form`, `signature`, `gateway`, `workspace`, `owner`, `protocol`, `version`, `part_missing`,
`hash`, `field_unknown`.
**A field the gateway does not know** refuses the document, because it may be one that closes something. So that this does not
happen at an update, the control plane writes the document in the newest `protocol` that the gateway has reported (rule 7). A setting that needs a newer one waits, and the console says for which gateway.

**Head, parts and signature.** The document is sorted JSON (S6 §1), cut into at most 64 parts of at most 1 MiB. The head is sorted JSON too: `{ "gateway", "kind": "policy", "parts": ["sha256:…"],
"protocol", "size", "version" }`, and `next` when a key or an owner changes. The signature is over the bytes of the head; `kind` keeps it from being used for anything else the key signs. `gateway`,
`protocol` and `version` stand in the head and in the document and must be equal. So a gateway refuses a wrong or old document before it fetches a part.
**Who counts.** Only a person with `status: active` has rights. With every other word, also one the gateway does not know, the person has none and their sessions end; in a public app they are a
visitor like everyone else: they may enter, with no role and no name, and the app is told `nobody`. The document is not refused for such a word. An agent or a service needs a grant in every app, also in a
public one: who shows a token wants to be known, and gets a refusal instead of passing as a visitor without noticing. On a public route it goes on as `nobody`. Two apps with the same `id` and `environment`, two apps with one `host`, and a person or a group that stands twice refuse it (`form`).
**What the gateway stores** beside a document: the key and the owner that counted when it took the document. After a change of the key it reads its stored document with these, not with the new key.
**Who has which role.** `people[].groups` has the built-in groups `admins` and `members` beside `grp_…`. A person in `admins` has the role `admin` in every app, and the gateway writes down that it came
from there and not from a grant. In an app with `adminsMayOpen: false` an admin has only the rights of everybody else: a grant to the person or to another of their groups counts, one to `admins` does not.
**Groups that a sign-in source states.** A person also has every `grp_…` whose `claim` is, letter for letter, a group name that the source stated at this sign-in, for as long as this session lives. That
counts only for a source that an owner trusts for groups: a setting of the source on the gateway's own page, off at first, because whoever runs another source could call a group there `editors` too.
`admins` and `members` cannot come from a source. The session keeps the names (at most 200, each at most 256 characters) and not the groups, so a change of the document counts at once. A person who is in `people`
and not `active` has none of them.
The emergency step is a session of the gateway and not part of the document. A grant to `app:<id>` counts only for the same environment of that app, so a preview never calls production. A grant
with a role that the app does not have gives `user` and nothing more; the document is not refused for it, because a removal in the same document has to take effect.

0. **Subjects of a grant**: a person, a group, the built-in groups `admins` and `members`, everyone of one sign-in source (`source:<id>`,
   optionally with a mail domain), another app (`app:<id>`), an agent or a service. An app marked read-only (`apps[].mode: readOnly`) lets only
   `GET`, `HEAD` and `OPTIONS` through, refuses upgrades and ends within 60 seconds the open ones and the requests that change something; an answer to a `GET` goes on, because people export their data just then. It also holds back
   events, incoming mail and writing tool calls, and carries an end time (`until`); it is used while an app moves.
1. **Signed** with one key per workspace, pinned by the gateway at install. A new key is announced in the head: `next` with `key` (a public JWK) and, when the
   owner changes, `owner`. Such a head has two signatures, of the pinned key and of the new one. From the moment it applies only the new key counts.
   If the old key is lost (S6 §4 rule 7), the gateway accepts a new key only from one of its administrators, with a fresh sign-in at the gateway, who types the
   installation id and sees the fingerprint of the new key; the change is written to the audit and shown to all administrators for 30 days. Version numbers
   continue; sessions, grants and people stay.
2. The version only goes up; an older or badly signed document is refused and reported. The highest version seen is kept in the
   strongly consistent store. A gateway that reports an older version than the console confirmed (restored from a copy) is shown as
   a fault, not fed silently.
3. Secrets are never in it. `people` holds only people with a right at this gateway. A large document is sent in parts of at most
   1 MiB, each named by its hash in the signed head.
4. After `staleAfter` the console shows a warning. After `refuseAfter` nothing that needs the control plane is offered: invitations,
   new apps and wider rights wait. People keep working, unless the workspace chose "fail closed".
5. At the gateway itself an administrator can always remove a person, close an app, end sessions and rotate keys, with a fresh
   sign-in. Each such change gets a rising number and a random id in the gateway's store. A policy document names the last one it has taken in (`localSeen`, number and id;
   left out when there is none). Changes above that number stay applied on top of the document. **If the gateway does not find exactly this number with this id in its store, the
   document has taken in none of its changes**: all of them stay applied, and the gateway reports `local_changes_unknown`. That happens when its store began anew or came back from
   a copy: its numbers start again, and by the number alone a removal made there would be taken for an old one and undone. A document that gives back what a local change took (the same person, the same app open again) is a widening
   change of rule 6 and waits for a yes at the gateway, also when the setting of rule 6 is off.
6. The gateway shows its administrators each change that widens access (new administrator, public route or public app, new check
   path, a grant to a source, to another app or to `members` of an app for invited people, a new `claim` of a group, a `route` that another app has, a longer lifetime, a weaker second factor, `failClosed` switched off, and a new sign-in source made at the gateway itself), also when the control plane is silent. A workspace may require that such a change is confirmed at the gateway; the setting
   lives in the gateway's own store and is switched off only there. A waiting change keeps its old value, the rest of the document applies.
7. **Report back.** Every 60 seconds and after a change the gateway tells the control plane: the policy version it applied or refused and why (a copy of the program that cannot read a newer document of the gateway's own store goes on with the older one and says so, with both versions, in each report until it can),
   the digest of its program, the protocol range it speaks, what administrators did at the gateway; and counts per app and minute by status class
   and by time to answer (borders 10, 25, 50, 100, 250, 500 ms, 1, 2.5, 5, 10 s), people per app and hour as a number. Never a path, a query, an
   address or a name of a person. Each report is signed with a key the gateway made at installation and carries a rising number. A control plane that cannot be
   reached from outside fetches the reports; the gateway keeps them for 24 hours. No bill and no safety decision rests on a report.

## 6. Errors

JSON body `{ "error": { "code", "message", "requestId", "help" } }`; browsers get a page with the same facts.

`app_not_found` 404 · `app_gone` 410 · `sign_in_required` 401 · `no_access` 403 · `app_closed` 403 · `cross_app_denied` 403 · `origin_refused` 403 · `test_path_refused` 403 · `device_ended` 401 ·
`bad_path` 400 · `bad_cookie` 400 · `too_large` 413 · `rate_limited` 429 with `Retry-After` · `app_unreachable` 502 ·
`app_starting` 503 with `Retry-After` · `app_not_ready` 503 (a required setting is missing, or the gateway is not set up yet; names the reason only to an admin) ·
`app_read_only` 503 with `Retry-After` · `app_too_slow` 504 · `policy_refused` 503 ·
`not_found` 404 (nothing at one of the gateway's own addresses, or a closed path) · `bad_request` 400 (a JSON body for the gateway itself that cannot be read) ·
`sign_in_failed` 400 (one answer, whatever is wrong with a code, a state or a return page; the reason stands only in the audit) · `gateway_unavailable` 503 with `Retry-After` (the gateway's store is away) ·
`changed_meanwhile` 409 (a change that an administrator makes at the gateway lost against one made at the same moment, perhaps at another copy: a yes to what waits, the confirm setting, removing a person, closing an app, or withdrawing a key; "Somebody changed this at the same moment.", help "Look again, and decide once more."; nothing of it was written) ·
`gateway_fault` 500 (a defect; says the request id and nothing else).

An old host after a rename answers with a redirect, after a deletion with `app_gone`; it is given to no other app for 30 days (the same app in another environment may take it). An app that moved to a host that is still
kept for another app is `off`: its own old host answers `app_closed`, without a redirect, and the new one goes on answering for the app that had it. Within the 30 days the old origin belongs to no app: a call to another app that comes from it is `origin_refused`.
A document that is taken writes the audit line `policy.take`, by the owner whose key signed it (`cp_…`). One that is refused writes none; the report has the reason, path and time of the last refusal and their number since the last
document that was taken.

## 7. Audit

Written: sign-in, refusal, grant change, administration, opening an app as an admin, each emergency access (also shown to the app's
own admins), key change, public-route use (counted), service call (S3), tool call (S4), test call. Each line: time, request id, who, acting for
whom, app, action, result, and where there is one `target` (the id of whom or what it is about: a person, a group, an app, a key) and `change`
(`lch_…`, the change made at the gateway), because the list of changes does not live as long as the audit. Never: bodies, query strings, tokens, cookies. Kept 90 days by default, exportable, append-only.

## 8. Local profile, for apps on this computer

Hosts are `<app>.localhost:<port>` over plain HTTP. Not every engine resolves such names or accepts `__Host-` and `Secure` cookies
there. So inside our shells each app has its own storage profile, and the profile, not the host, separates the cookies; their names
are `ever_app_local`, `ever_home_local` and `ever_state_local`. In an ordinary browser a local app is supported only in engines that
pass the local fixture; elsewhere the shell is needed. Spike 3 fixes the list. A local page never gets the rank of the shell's own
bundled page. There is one local gateway per person on a computer for the apps installed there, in each product (the two products never share one). A
development folder may run its own under the same rules, with its lock file in that folder. It writes a lock file into the
person's data folder, readable by this user only, with its port, its process number and a key of 32 random bytes. A second start reads the file, lets the
program on that port prove the key, and only then uses it. The local gateway sends the key it was given for an App at that App's start with every request it
passes on, has no entry in front of it, and drops every forwarded header.

## 9. Proof

Shared black-box suite that both gateways must pass before each release; a release names the version it passed. Data files in
`fixtures/S2/`:

- tokens: forged, replayed, wrong audience, token of app A at app B, preview token at production, `alg: none`, old key, wrong `typ`,
  expired token at the services;
- hosts and headers: port, trailing dot, upper case, a client's forwarding header, each header of §2 step 2 from outside (removed) and `X-Ever-Client-IP` (kept), header smuggling, length
  and transfer encoding both present, oversized headers, a host of the zone that is no app;
- names: `X_Forwarded_For`, `X_Ever_Identity`, `Connection: X-Ever-Identity`, a name of `access.signIn.headers` written with `_`, each `X-Ever-*` name inside and outside `pass.json`;
- preflight: same host, app with and without a grant, listed and unlisted origin; the caller can read the gateway's own 401 and 403;
- `policy/new-store-then-local-remove`: the store is new, the document names change 17 of the old store, then a person is removed as change 1; the person stays removed;
- `policy/restored-store-same-number`: change 17 was made again after a restore, with another id; it stays applied;
- `policy/unknown-field`: a document with a field that is not in section 5 is refused (`field_unknown`), the one before stays in force;
- `policy/other-gateway`: a rightly signed document of another gateway of the workspace, with a higher number, is refused (`gateway`);
- `policy/next-key`: a head with `next` and only the old signature is refused; with both it applies, and after that the old key is refused;
- `policy/local-remove-then-old-document`: a person removed at the gateway stays removed when a later document still names them;
- key lost: a new key without an administrator's yes, with a wrong installation id, with both right;
- own pages: a changing request from a sibling app host, one without the form token, the home inside a frame;
- desktop: bearer at `/authorize` with and without `Origin`, a rotated token used twice;
- widening: one policy document per kind of change of §5 rule 6, with and without the setting; a test call to any other path;
- paths: each refused form of §2, public-route overlap, segment border;
- sessions: two session cookies, a state cookie written by a sibling host, code replay, code on another host, state mismatch, return
  paths `//host` and `/\host` and their escapes, open redirect, cookie for a parent domain;
- origins: cross-app request, another customer under the same suffix, WebSocket upgrade from another site;
- policy: stale, older version, wrong key, removed person with an open WebSocket.

Targets: added delay under 15 ms at the median and 50 ms at the 99th percentile on the same network; a gateway restart, a new app or
a removed app drops no request of another app.

## 10. What a break-in gives away

- **The control plane** signs policy and test calls, and it holds the credential that deploys into the account, or the agent on the server. With that credential it can
  replace the gateway and read its stores. Rule 6 of section 5 guards against a stolen policy key and a wrong click, not against this. Guards: the credential is kept
  sealed and used only inside a release lease; every use is in the cloud's own audit, which the person can read without us; the gateway's page for administrators shows
  the digest it runs and since when.
- **The gateway**: its signing keys, sessions and the secrets of connections; not the policy key, not other workspaces.
- **An app**: its own data and what its grants allow.
- **A package**: nothing before `approved`.

No text of ours promises more than this.
