# Running Work SI and Company SI

Both integrations start disabled. They require an operator to approve the model route and an authorized user to activate it. A directory can still use its existing chat settings without either integration.

## Work SI

The source preview compares each currently eligible listing with the active release. Operators can see how many listings their selection adds, updates, keeps or removes. An unchecked listing leaves the model release when it is replaced. Its directory record is unaffected. Retired listings contribute only to the count. The comparison never contains their old text or identifiers. A changed release requires another review.

The Works API owns directory access, public data selection and the current release. The model service owns compute selection, model health, metering and model credentials. Works never asks a visitor to provide a model address or a Work ID.

1. Run the API migrations, including `1798360000000-CreateWorkSiReleases`, `1798360001000-CreateWorkSiProposals`, `1798360002000-CreateWorkSiTraining`, `1798360003000-CreateWorkSiFeedback` and `1798360007000-CreateKnowledgeRetentionFloor`. Use the same database and signing key on every API replica.
2. On the API set `WORK_SI_ENABLED=true`, a high-entropy `WORK_SI_SIGNING_KEY` of at least 32 characters and `WORK_SI_PUBLIC_BINDINGS`. Use verified origins and the actual owner, tenant and organization IDs. Set absent IDs to null. A minimal binding looks like this.

```json
[
    {
        "workId": "demo",
        "userId": "owner",
        "tenantId": "tenant",
        "organizationId": "organization",
        "origin": "https://directory.example.com",
        "endpoint": "https://api.example.com/api/work-si/ask",
        "epoch": 1,
        "limit": 500,
        "payer": "workspace",
        "profiles": [
            {
                "id": "pilot",
                "label": "Approved GPU",
                "gateway": "https://inference.example.com",
                "tokenEnv": "WORK_SI_TOKEN_DEMO",
                "workPolicy": {
                    "payer": "workspace",
                    "schemas": ["directory-answer-v1", "directory-draft-v1", "public-evidence-v1"]
                }
            }
        ]
    }
]
```

1. Inject the profile-specific bearer through the named environment variable. Use one opaque credential per scope and profile. Never put its value in browser configuration, YAML, logs, commands or the bindings JSON. Production origins must use HTTPS. Development and test runs also allow loopback. Advance `epoch` on a rights or ownership change. Refresh the environment on every replica. Changing the signing key invalidates every existing signature. Plan re-signing before rotating it.
2. In directory settings, open **Manage model and sources**, review the public projection, select only cleared records, then activate the profile. Activation starts a model deployment and checks readiness. Pending requests can be retried with the same selection and revision. A failed replacement leaves the old release available. Activation can cost money and does not train a model.
3. To start visitor access, select **Work SI**, choose a position, enable chat and save the website settings. Deploy the site with the updated configuration. The directory uses an anonymous request with an Origin header. No credentials, account context or chat history accompany it. An origin check limits browser access, and cannot authenticate arbitrary HTTP clients. Set an ingress rate limit as well as a server-side provider budget.
4. Revoke a release to end its use, including by members. Disabling visitor chat alone retains member access. A release holds a reviewed snapshot. Revoke it before withdrawing permission for a source, and publish a new selection after edits. Deployment retirement and cancellation of any separately rented GPU remain operator actions.

The request allowance applies per release across replicas. A timeout uses a reservation. The compute service must enforce its own monetary and daily limits across releases. Personal API keys, machine credentials and a tenant ID alone do not authorize a member request.

### Ask from the Ever SI participant switcher

Set `NEXT_PUBLIC_WORK_SI_ENABLED=true` at web build time to offer **Work SI** in the assistant's participant switcher on a connected Work. A member must be in the matching workspace. The API checks current access and the exact active release before reserving a request. Without an active release the switcher hides the option. The panel sends the typed question alone, independently of any provider configured for the main assistant. Citations link to approved entries on the verified directory.

To offer **Also ask Ever SI**, enable `WORK_SI_GLOBAL_ENABLED=true` on the web server and grant both delegation and evidence access for the current public release. The user must check this option. Both models receive the submitted public question in this mode. If either route is unavailable, the request fails without a provider fallback.

The assistant's `askWorkSi` tool defaults to Work SI alone even when joint questions are available.
For a joint question, ask to include Ever SI. The card names both recipients. Approval covers
one exact question, its recipients, the target Work and its current release. Draft cards also
bind the approved release. The tool reads only release metadata before confirmation. A changed
destination, replacement release or old card requires fresh confirmation. If the joint route is
disabled, that call stops.

### Approve a public fine-tuning trial

Publication and model activation grant no training rights. This separate, default-off route is for reviewed public directory examples for this Work alone. It never includes chats, organization answers, draft items, private repositories or entries linked to knowledge summaries. It does not purchase compute, start a job or replace a model.

Set `WORK_SI_TRAINING_ENABLED=true` on the API. Add a `training` object to the existing verified Work binding. Configure a separate randomly generated 32–256 character bearer using letters, digits, underscores or hyphens. Use a distinct credential per Work. The object contains its environment name only.

```json
{
    "tokenEnv": "WORK_SI_TRAINING_TOKEN_DEMO",
    "policyEpoch": 1,
    "expiresAt": 1800000000,
    "licenses": [
        {
            "sourceRef": "4efeeb5fb96b803483f371ac5b9eb029688971da1727c6f60f61ad79846a6022",
            "rightsRef": "license1"
        }
    ]
}
```

Replace the example digest, license reference and Unix expiry. Keep supporting license records outside this projection. A source reference is the lowercase SHA-256 of UTF-8 `JSON.stringify({slug,title,description})` in that key order, using the exact reviewed strings. The public manifest exposes this digest when discovery is enabled. A license reference must be 1–96 lowercase letters or digits. Only one grant per digest is accepted, with at most 200 grants. An edited description requires a new digest and review. Omit a source if its rights are unclear.

With a current public Work SI release, the Work owner can open **Manage model and sources**, then **Review licensed examples**. Review the exact questions and answers, select individual examples and confirm rights. Record the approval ID. New approvals last up to 24 hours minus a five-second clock margin, or until the earlier license deadline. Keep the two hosts synchronized. The receiver refuses any remaining lifetime above 24 hours. Use **Withdraw training approval** before turning off chat or moving the Work. Withdrawing stops further reads. An operator must also cancel downstream jobs and account for previously obtained copies. Increment `policyEpoch` whenever authorization changes, including before re-enabling a disabled trial. Keep monotonically increasing epochs and the signed decision history on every replica.

A trusted trainer may make an authenticated server-only `POST /api/work-si/training-material` with exactly `workId` and `consentRef`. Pin the HTTPS origin, prohibit redirects and omit cookies and the browser Origin header. The version 1 response binds the exact model, Work, release, approval, policy epoch, expiry and selected examples. Only the server constructs prompts, answers and rights references. A missing, changed, expired or withdrawn grant must stop the job. Revalidate before every use and promotion. Require independent rights review, an isolated evaluation set, spend limits, cleanup verification and release approval at the trainer. The API does not provide a general-purpose dataset export.

### Check a fine-tuning trial

The Work owner can use **Check training progress** beside an active approval. This
reads a snapshot. It never schedules a job or authorizes spending. The provider and
attempt identify where the trial ran. The cost comes from the settled usage record.
A missing update does not establish that the job stopped. A registered model still
needs separate evaluation and deployment approval. The existing withdrawal action
remains available when the status service cannot be reached.

Enable `WORK_SI_TRAINING_STATUS_ENABLED=true` on the API. Pin
`WORK_SI_TRAINING_STATUS_ORIGIN` to an approved private HTTPS gateway without a
path or trailing slash. Only isolated tests may use HTTP on 127.0.0.1. The server
sends a bounded request to `/v1/tuning/jobs/{operationId}/summary`. Use a dedicated
random 32–256 character URL-safe bearer for this one summary. Never supply the job
client credential or the material reader. Disable redirects and restrict outbound hosts
on the private network.

After the independent training operator binds an approved job, add its mapping to
`WORK_SI_TRAINING_STATUS_BINDINGS` on all API replicas. For example, replace each
identifier below with the verified value. Each Work, operation and credential name must
appear only once. Use explicit nulls for absent tenant or organization IDs.

```json
[
    {
        "workId": "demo",
        "userId": "owner",
        "tenantId": "tenant",
        "organizationId": "org-a",
        "releaseId": "approved-release",
        "consentRef": "current-approval",
        "policyEpoch": 1,
        "operationId": "trial-1",
        "tokenEnv": "WORK_SI_STATUS_TOKEN_DEMO"
    }
]
```

The status mapping is independent of the training rights snapshot. Rotate or remove the
mapping when the job changes. Expired, replaced and withdrawn approvals no longer show
the old report. The API returns no provider endpoint, credential, operation handle,
checkpoint or manifest to the browser. The trial status switch defaults to off.

### Publish an optional discovery feed

Set `discoverable` to `true` on a verified Work binding and reapprove its release. Discovery is off by default. This change invalidates the previous approval. With public Work SI chat enabled, anonymous `GET /api/work-si/manifest` accepts the exact directory `Origin` header and returns `origin`, `work_si_release` and `sources`. Each source contains only `slug`, `title`, `description`, `path` and the same `digest` used by chat citations. Treat the entire list as public. Origin checks do not authenticate automated clients.

Pin the API URL and directory origin in any consuming directory server. Send no cookies or authorization headers. Do not follow redirects, cache across requests or substitute an unreviewed catalog on failure. A disabled site, withdrawn approval or outdated knowledge revision makes this feed unavailable.

### Generate a reviewed item

Deploy the plugin SDK and both built-in pipeline plugins with the API. Enable the selected plugin for the Work. Under **Add item**, choose **Draft an entry with Work SI** and supply an authorized public excerpt. Standard requests one quotation selection. Agent may request one correction for invalid quotations. Both run the selected plugin in its restricted mode, with no autonomous file writes, provider fallback or publication. Existing full-generation workflows keep their existing provider settings. The chat tool uses the agent mode after confirmation.

An editor can call `POST /api/works/:workId/si/draft` with `url`, `excerpt` and `pipeline` set to `standard-pipeline` or `agent-pipeline`. An unreviewed duplicate request returns the same proposal. The proposal ledger retains signed quotation offsets and opaque identifiers. It does not retain the excerpt or training examples. Review with `POST /api/works/:workId/si/draft/review` using `operation`, `receipt` and `decision` set to `accepted` or `rejected`. Acceptance only fills the editor. Save separately. Changed membership or release invalidates the review.

An unfinished or failed request blocks a duplicate on that release to avoid charging twice. Check the provider ledger before resubmitting a corrected source. Rejecting a proposal also prevents the same editor from submitting the same source text again on that release.

### Protocol and feature switches

| Consumer          | Configuration                                | Behavior                                                                                                                                                                                                                          |
| ----------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner             | API feature above                            | `GET /api/works/:workId/si` and `/preview`, `PUT /release`, `POST /revoke`                                                                                                                                                        |
| Directory         | Enabled Work SI in published configuration   | `POST /api/work-si/ask` with `question` and optional `locale` and signed `cursor`                                                                                                                                                 |
| Chat tools        | Web server `WORK_SI_ENABLED=true`            | User confirmation binds the target Work, question and recipients or the exact source excerpt.                                                                                                                                     |
| Item editor       | Web build `NEXT_PUBLIC_WORK_SI_ENABLED=true` | Generate a draft from a clean HTTPS URL and a public excerpt. Approve the proposed fields before saving through the existing form                                                                                                 |
| Global delegation | Web server `WORK_SI_GLOBAL_ENABLED=true`     | Use `/global-ask`. Configure per-Work `globalTokenEnv` and `evidenceTokenEnv` on the binding, named with the `WORK_SI_GLOBAL_` and `WORK_SI_EVIDENCE_` prefixes. Register the exact active release and directory with the service |

The hosted binding needs a `payer` of `workspace` or `platform`. Every profile must match it. Include `directory-answer-v1` for publication and chat. Grant `directory-draft-v1` for reviewable extraction and `public-evidence-v1` for delegation only where approved. The server checks permissions before reserving a request, including each agent repair. A missing grant cannot select another account or provider. These are output contracts enforced by the application. They do not imply native constrained decoding.

For upgrades, configure the same payer and ordered schemas on the serving grant before replacing the hosted binding. A profile without this policy is unavailable. Reapprove the release. Simple endpoint-only assignments and ordinary plugin routing are unchanged.

The gateway accepts `POST /v1/model-deployments` with `scope`, `profile`, `model`, `work_policy` (the profile’s `workPolicy`) and an idempotency header. It returns an opaque `id`, `status` and the model identifier. `GET /v1/model-deployments/:id` verifies readiness. `POST /v1/chat/completions` uses that deployment in `X-Ever-Deployment`, a unique `Idempotency-Key`, two messages and `work_call` containing the approved `payer`, `schema` and `operation`. The operation is the same 32 lowercase hexadecimal characters as the header. Reuse it for delivery retries of the same request. The approved base is `Qwen/Qwen4-35B-A3B`. A missing grant, wrong base, redirect or invalid reply fails closed. Each provider can host its own adapter behind this interface. The item form accepts up to 6,000 characters. Chat tools limit excerpts to 400 so the approval card can display the full URL and text.

The gateway may consult `POST /api/work-si/public-evidence` with a separate read-only bearer and `{question,release}`. This endpoint checks that the public release remains active. Global replies are reduced to matching quoted text and paths from the same release. Private Company SI answers stay outside this flow.

### Knowledge base summaries

For a public directory that needs additional evidence, an operator may add a `knowledge` list to the binding. Each record requires a Work KB `documentId`, its exact integer `revision`, an existing `itemSlug`, `audience` set to `public` and a Unix `expiresAt` in seconds. Use one approved summary per item, up to 50. Only the active document description is eligible. The owner sees its projected text during review. A changed revision, expiry, archive or removal invalidates an affected release. The service never adds document bodies, organization documents, uploads or inherited memory to public evidence.

### When knowledge events expire

Apply `1798360007000-CreateKnowledgeRetentionFloor` before restarting the relay and readers. Upgrade all relay leaders before relying on this protection. An old relay can still prune events without recording their effect. Read from the same authoritative database as the relay. The new organization access digest requires owners to review organization knowledge again. Check the original document's current access before reapproval, especially if older event payloads have already expired. The migration cannot reconstruct those events. Personal Works keep their existing approval format.

The retention job saves the minimum acceptable live version before removing a dispatched knowledge event. An ordinary update at version 4 requires version 4 or newer. An archive, deletion or private marker at version 4 requires at least version 5. Only the largest minimum survives for each hash of tenant, organization and document. A later replay at version 3 cannot lower it. A failed write leaves the event for a later sweep. Undispatched events are still evaluated directly.

The reader checks live ownership, tenant, grant, review and revision, the remaining events and then this saved minimum. Satisfying the minimum alone cannot publish text. If a reader observes a mismatch, the old signed release is withdrawn. A corrected document still needs publication approval. Keep the table in protected database recovery sets alongside releases. It contains no event payloads and is excluded from workspace exports. Missing retention history requires a fresh review before enabling publication on a restored installation. The down migration refuses to discard the surviving withdrawal evidence.

### Search and dated corrections

The current KB review must allow every summary. Work SI skips pending reviews, superseded memories and decisions without explicit acceptance. Legacy human-authored entries with no review state still need the explicit grant. The approval digest and the active release check include the KB document version, even when the public text is unchanged. Review and republish existing KB-backed releases after upgrading. A change to a selected document can suspend the release until the next approval. Neither version nor document ID appears in the source text or citation.

A grant always resolves through the current Work, creator, organization and tenant. A legacy document without a tenant inherits only its verified parent’s tenant. An explicit tenant mismatch is never inherited. The adapter compares event versions for organization-owned Works using the existing Works domain outbox, including rows awaiting relay. It reads only event metadata for granted Work documents. Personal Works have no organization feed and rely on the current document. Duplicate and delayed events cannot supply text. A newer event, private marker, archive or deletion can block publication even when the local document has not caught up.

The release digest covers separate content and access receipts. On the first read that detects a mismatch, a conditional write replaces that exact release with a signed withdrawal and advances its revision. Restoring a document cannot reactivate it. A concurrent replacement wins over any stale invalidation. The integration feed is supplementary and the live check is mandatory. Revocation is checked at use time, with no background sweep of idle directories or remote caches.

The optional per-Work binding field `retrieval` accepts `lexical` (the default) or `hybrid`. Hybrid mode combines exact word ranking and cosine similarity between sparse character trigram vectors using reciprocal rank fusion. It favors explicitly named products. Short queries and empty similarity results keep the original keyword ranking. Similarity is local to the already approved sources for one request. It uses no external model, embedding service or shared visitor cache. Trial it on representative questions for each language. Character overlap helps with spelling variations and cannot establish semantic equivalence.

Changing modes invalidates the previous approval. Review the projection and publish again. Visitors cannot override the choice. Visitor chat, authenticated questions, delegated evidence checks and item drafting use the same setting. The optional claim `span` points into the approved source description using half-open UTF-16 offsets. Check the release and source digest before slicing. It identifies relevant context. A paraphrase may have no exact text match, in which case the span can cover the entire description.

For a reviewed correction, add `correctedAt` (Unix seconds) to the existing public knowledge grant. It must precede `expiresAt`. The current approved summary replaces the stale description in full. Until the correction is effective, and after withdrawal, expiration or revision change, the affected listing is unavailable for new publication. An active release that loses the approved correction is held. A correction cannot silently fall back to the original text. Publish an updated projection after review. Ordinary summaries without this field continue to append context. Corrections and other KB-linked entries remain excluded from automatic training material.

## Company SI

Enable Ever Connect and organization linking, then set `EVER_COMPANY_SI_ENABLED=true` on the API and `NEXT_PUBLIC_COMPANY_SI_ENABLED=true` at web build time. Set the API-only `EVER_COMPANY_SI_BINDINGS` to an array of approved mappings.

```json
[
    {
        "organizationId": "local-org",
        "tenantId": "local-tenant",
        "everOrgId": "linked-org",
        "link": "verified-link",
        "platform": "https://platform.example.com",
        "service": "https://inference.example.com",
        "instanceTokenEnv": "EVER_COMPANY_SI_INSTANCE_EXAMPLE",
        "adminTokenEnv": "EVER_COMPANY_SI_ADMIN_EXAMPLE"
    }
]
```

Inject separate, expiring credentials for the named link and for changing the approved profiles. The admin key is optional for query-only installations. Register the local roster member ID as the link's member identity. The API resolves that ID, the active link and the user's tenant through its database. It rechecks access before dispatch and again before showing the answer. A tenant-wide permission without an organization membership row cannot use this client.

In **Organization settings**, administrators can select an approved company profile or disconnect this app. A revision and policy check protects other apps' selections. Members can ask questions there using the approved records for that organization. The browser receives evidence and answer text only. If the organization changes, the panel discards the question and reply.

### Follow Company SI events on the server

Works asks the installation service for a credential scoped to one mapped member and
`si:ask`. Configure an issuer that returns exactly `api_url`, `expires_at` (Unix seconds) and
`token` (compact signed form). The service origin must match the binding. Keep clocks
synchronized. Expired and over-five-minute credentials are refused before a question is sent.
Check expiry again before reading or displaying an answer. The receiver verifies the signature,
audience, current organization link, membership and scope.

The API uses the direct installation route by default. Keep
`EVER_COMPANY_SI_SDK_TOKENS_ENABLED` off with the pinned Connect SDK 1.0.0-rc.8.
The published rc.10 package also lacks `instances.tenantLinks.siAppToken`.
Verify the actual package against the local exchange test before enabling SDK issuance.
Both paths check the service and expiry. A missing operation or failed SDK exchange
stops the request. The API logs only the failed step, without issuer text or credentials.
Never pass an installation key or app credential to the browser.

From `apps/api`, run `pnpm exec jest --runInBand --runTestsByPath
src/ever-connect/links/company-si-sdk.spec.ts`. Set `TEST_COMPANY_SI_SDK=true`
in the test process to require both the installed SDK and the direct path to pass.
Only the network transport is simulated. The test checks the issuer, member, scope,
question destination, credential isolation and refusal of a misdirected grant.

Set `EVER_COMPANY_SI_STREAMS_ENABLED=true` on the API after the linked service
supports authenticated run events. Existing installations use status polling by
default. The browser continues to receive a single answer with its references
and short-lived display receipt. Service credentials and model output in
progress stay on the server.

The API derives the stream address from the configured service and the run ID.
A progress event triggers a fresh membership check. A complete progress-only
response allows one reconnection to the same run with a fresh grant and
`Last-Event-ID: 1`. The original 35-second deadline still applies. An invalid
event, missing reference, expired grant or incomplete reply fails closed.
The client attempts to stop unfinished runs, never submits another question
automatically and never redirects one to another provider. A terminal answer
requires another access check. Disabling the switch restores ordinary polling
for new consultations.

### Cancel a question when a member leaves

For an abortable consultation, set `NEXT_PUBLIC_COMPANY_SI_CANCEL_ENABLED=true`
alongside `NEXT_PUBLIC_COMPANY_SI_ENABLED=true` when building the web app. Configure
the public web origin using `NEXT_PUBLIC_WEB_URL` or `WEB_URL`. Keep that origin
and the per-tab workspace selector intact through the proxy. The optional
same-origin POST route forwards the explicit question and session bearer.
It refuses foreign origins, stale workspace selectors, arbitrary input fields,
redirects and malformed replies. The browser never supplies a service token.

**Clear question and answer**, closing the panel, switching organizations and
hiding or leaving the page abort the request. The API requests a stop on the
existing run for both polling and event connections. If a start is already
in flight, the API tries to finish reading its ID so it can stop that exact
run. No automatic resubmission follows. Loss of the start response, an expired
grant or an intermediary that buffers disconnects can prevent a stop from
arriving. The service timeout and spending limits still apply. Already dispatched
work can incur usage. With this web option off the existing server action
remains available and clears the local display when the member leaves.

### Consult from the Ever SI panel

When `NEXT_PUBLIC_COMPANY_SI_ENABLED=true`, members in an organization workspace can open the participant switcher and select **Company SI** under their organization's name. An eligible link and active membership are required. The personal workspace, hidden panel and pending agent context offer no Company SI target. The member sees the exact question, approved answer and source references. The consultation receives no assistant transcript or attachments. Answers never enter the general assistant, generation pipeline or local chat history.

The settings and participant views share a transient question form. Closing the consultation, hiding the page or changing the organization clears the text and discards late results. The reply carries a signed five-minute display receipt scoped to the roster identity, app link, original run and result digest. Every 15 seconds the app checks that receipt using fresh authorization and a read of the original evidence. A failed check clears the answer. No extra generation is started. On a timeout the app attempts to stop the original run. The serving system must independently expire abandoned runs.

### Let Company SI propose a catalog change

The [optional connection](specs/features/integrations-ever-si/spec.md) reads one reviewed
public entry and files an external pending Idea. The key cannot start a Work, use AI chat,
request a paid draft, approve or publish a change. The push feed below remains independent.

### Share one reviewed catalog entry

To let an administrator share a public item, add an optional `feed` object to that organization's binding. Set `workId` and `itemSlug` to one public listing, `roles` to the receiving roles and `tokenEnv` to a dedicated `EVER_COMPANY_SI_FEED_…` secret name. Configure the receiving service for the matching company, source `works` and kind `catalog`. Give this credential ingestion access only. Leave the field absent to disable sharing.

Both a current organization administrator and management access to the matching Work are required for sharing. Review the projected title, description and audience in **Organization settings**. Confirm within five minutes. Any change to the publication, member or roles requires a new preview. The company copy expires after one hour. Revoke it separately with **Review withdrawal** before changing a binding or removing its organization link. Withdrawal works even if the original item is already gone. Sharing never enables automatic synchronization, training or access to the private repository.

For signed confirmation, enable release history and feed receipts at the receiving Company SI
service. Give the `works` and `catalog` source its own credential. Set
`EVER_COMPANY_SI_FEED_RECEIPTS_ENABLED=true` on the Works API and add `receiptKey` to each
configured feed. Pin the receiver's raw Ed25519 public key in unpadded base64url. Keep the
signing seed exclusively on the receiver. A missing pin with verification enabled or a pin
with verification disabled stops that feed. A pin change requires a new preview.

Works sends the paired organization and reviewed delivery to `POST /v1/ingest/confirmations`.
It verifies the signature over the exact ordered delivery, organization and disclosure ID.
The admin API returns `receipt.disclosureId` and `receipt.signature` only after successful
verification. Keep them private with the approval. A signed withdrawal confirms that Company SI
committed a tombstone. It cannot establish erasure of external copies. A missing or invalid receipt
leaves delivery uncertain. Check the recipient ledger before taking further action. There is no
fallback to unsigned delivery. Existing feeds without the switch or pin use the original endpoint.

The receiver rejects future observations. A short clock difference can return HTTP 422 with
`future_observation` and a `Retry-After` of one to three seconds. Works waits, rechecks approval,
membership and the current source, then retries the identical bytes once. Older receivers support
only a one-second difference inferred from their HTTP date. Larger clock differences require
clock synchronization. A retry never changes the approved revision or extends its expiry.

The API checks membership and the exact publication again before sending and after a possible delivery,
including a lost response. If authority or the source changes in flight, it attempts withdrawal at the
next revision after the original approval. Newer shares retain precedence. A failed transfer can leave
an uncertain delivery. Recheck the receiving service and confirm withdrawal there. The one-hour lease
limits retention if the receiver is unavailable. This check cannot retract information already viewed.

### Monitor a signed share for access changes

Apply `CreateCompanySiWatches1798360006000` and configure signed receipts first. Set
`EVER_COMPANY_SI_CATALOG_WITHDRAWALS_ENABLED=true` on all Works API replicas alongside
Company SI and organization links. With this option off, the existing manual flow continues.
The monitor only covers new signed shares. It records the approving account and link identifiers,
an approval fingerprint, a keyed route check, revision and retry state before sending.
The row contains no summary, key, destination or reusable approval. It expires with the one-hour
share. Keep the monitor running through expiry before disabling it.

Every five seconds each replica can claim up to 32 due approvals in groups of four. A claim
expires after 30 seconds. A monitor checks administrator status, organization membership, the
active link, Work management rights, the current publication and audience. Failure to confirm
them starts withdrawal. The monitor sends only a null record at the original revision plus one.
It retries an unconfirmed withdrawal even if the original item reappears. A transfer requires
a new approval in the receiving organization. A later independently approved revision takes
precedence. Only aggregate counts of pending and confirmed withdrawals enter the log.

Polling can miss a change that reverses between checks. Backlogs, service outages or a replaced
route, key or pin can delay withdrawal until the original lease expires. Review the receiver's
ledger on a pending warning. Explicitly withdraw before moving a Work, unlinking or rotating
credentials. The monitor cannot use a new destination or recover copies that were already read.

### Company replies stay in their own panel

Both the server action and the cancellation route mark each Company SI reply for display only.
The shared chat contract also recognizes earlier signed display receipts. Keep the label and
receipt together if adding a new renderer. Neither grants access. The panel still checks the
current member, link, evidence and expiry. It clears the question and reply on expiry, or when
the page is hidden. It does not create an ordinary conversation.

Ordinary chat rejects marked requests before reading attachments into memory or calling a
model, including on the compatibility endpoint with a provider override. A marked result also
blocks saving the derived turn, generating a title, showing a stored preview or stream event,
retrying a message and offering it to an agent. The restriction persists when the panel is off.
Start a new ordinary question in your own words for an agent task.

This check identifies the transport label and signed receipt structure. It cannot recognize
arbitrary text copied without either one. It does not remove older records or introduce a
Company SI history archive. An operator investigating a rejected copy should inspect the
integration path without logging the rejected body.

## Verification

Run the agent package tests under `src/work-si`, the API's `work-si.controller.spec.ts` and `company-si.client.spec.ts` and the matching web unit tests. The HTTP test uses a loopback model double by default. To exercise a separately running test gateway set `WORK_SI_TEST_ORIGIN` to a loopback origin and inject a synthetic `WORK_SI_TEST_GRANT` for `work:demo`, profile `pilot`. Use isolated data and a model double that cites `clock`. This verifies routing and authorization. A real model still needs independent quality, cost, data-rights and infrastructure acceptance tests.

## Member reports

Apply the feedback migration before enabling `WORK_SI_FEEDBACK_ENABLED=true` in the API. This option starts off. A signed-in member can report a wrong answer, outdated information or a citation problem from a Work consultation. The one-use ticket expires in five minutes and binds the member, Work scope, active release, target and cited source identifiers. Anonymous visitor and Company SI responses have no ticket.

Only the Work owner can review or dismiss a report. A page contains up to 25 pending reports for the current release. Each decision refreshes the list. Replacing the release, rotating the signing key or changing ownership makes the old queue inaccessible. Records remain in the database under the operator's retention policy. The report stores a reason, target and cited identifiers with an opaque receipt. It contains no question, answer, member name or free text. Decisions never publish content or add an example to training.

## Member authentication

The dashboard server reads its session and forwards a single bearer token to the API. Work SI and Company SI member routes require a verified interactive session and reject Cookie headers, including requests carrying both a token and a cookie. Keep ambient browser cookies at the web tier. A credentialed CORS origin alone cannot authorize an SI operation. The anonymous visitor routes and server-only material and evidence routes have their own authentication contracts.

A failed Company SI display check clears the question and answer. A stalled check clears both at the next interval. Five minutes is the maximum receipt lifetime. Reloading or reconnecting requires a new question.
