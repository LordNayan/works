# Company SI catalog and pending Ideas

A linked organization can authorize Company SI to read one approved public catalog
entry and propose a change to it. An administrator reviews the source and grants
before establishing the connection. The integration receives a credential once.
The administrator never receives the raw credential. A general integration key
cannot substitute for this connection.

## Boundaries

- Keep the integration off unless the Works feed, Company SI and link switches are on.
- Bind one key to one tenant, organization, Platform link and source. A changed
  link, owner, audience or source release requires a fresh approval.
- Read only the reviewed entry. A current projects grant is required. Withhold
  private data, agent prompts, repository credentials and other records.
- Require separate authority to submit an Idea. Bind the exact text to a reviewed
  request and a current organization member. Support a preview with no writes.
- Create an external pending Idea once and associate it with the request. Preserve
  local review. This key cannot change a Work, invoke an agent, buy a draft,
  approve, publish, impersonate a user or call another integration route.
- Refuse a missing or stale permission source and check grant changes at use time.
  A connection may always be disabled locally.

## Verification

Exercise two companies, mismatched and stale approvals, source replacement, transfer,
permission narrowing, key exchange replay and concurrent requests. Check every
prohibited path at the global integration guard. Check the pending record and
request correlation using a disposable database. Existing integration keys keep
their existing scope vocabulary and behavior.

## Deployment and configuration

This is an opt-in pilot for one public entry and its approving administrator. The entry
must already have a valid Work SI release. Each server must enforce the restricted key
kind before any key is issued, including servers serving older integration routes.
Apply `CreateEverSiFeed1798360004000`. Set `EVER_CONNECT_ENABLED`,
`EVER_CONNECT_LINK_CODES_ENABLED`, `EVER_COMPANY_SI_ENABLED` and
`EVER_WORKS_SI_FEED_ENABLED` to `true`. Keep the feed switch off without an active
permission publisher and a receiver that stores credentials outside the model.

Set `EVER_WORKS_SI_FEED_DIRECTORY` to a protected absolute directory mounted read-only
and `EVER_WORKS_SI_FEED_AUTHORITY` to the publisher's raw Ed25519 public key in
unpadded base64url. The publisher must be independent of the receiver. The
`FeedPermissions` interface is replaceable. The default reader checks a fresh
signed document on each access. It refuses to use a previous grant during outages.

The publisher replaces `<sha256(organizationId)>.json` atomically. Use lowercase
SHA-256 hex of the local organization ID in UTF-8. Each file is at most 16 KiB and
contains a JSON object with a string `payload` and an unpadded base64url `signature`
over the exact UTF-8 bytes of that string. The following example illustrates the
decoded payload. Replace all identifiers and the intentionally expired timestamps.
Use a new approval ID on a transfer or a new connection approval.

```json
{
  "purpose": "ever-works/si-feed/v1",
  "tenantId": "local-tenant",
  "organizationId": "local-organization",
  "link": "active-platform-link",
  "everOrgId": "paired-organization",
  "memberId": "local-approving-membership",
  "receiverKey": "raw-public-key-of-the-receiver",
  "approvalId": "connection-approval",
  "source": {
    "workId": "work",
    "itemSlug": "clock",
    "release": "approved-release",
    "digest": "sha256-of-exact-public-catalog-text"
  },
  "issuedAt": 1000,
  "expiresAt": 6000,
  "si_feed_works": ["dt.projects"],
  "si_act_works": ["act.ideas"],
  "idea": {
    "memberId": "local-approving-membership",
    "requestId": "approved-disclosure-uuid",
    "digest": "sha256-of-ordered-approval-fields"
  }
}
```

The two times are Unix milliseconds. Validity is at most five seconds. Keep clocks
synchronized. Publish only under the current tie and approved source. Remove
`act.ideas` and the optional `idea` for read-only access. Dropping `dt.projects`
stops reads and writes. The signed document contains only references and digests.
It must reflect live permissions. Never renew a document by advancing timestamps
without rechecking the authority and both grants.

## Exchange

1. The admin uses an explicit session bearer without cookies to call
   `GET /api/ever-connect/organizations/{orgId}/si/feed`. Review the returned source
   and permissions, then send just its `binding` to `POST …/feed/connect`. The response
   includes a one-time code, organization, link and expiry. Keep this response private.
2. Transfer the code to the trusted receiver. Its vault signs compact UTF-8 JSON
   `["ever-works/si-redeem/v1",organizationId,link,code]` with the private key
   corresponding to `receiverKey`. Send `organizationId`, `code` and `signature`
   to `POST /api/integrations/v1/ever-si/redeem` over HTTPS. Trust only the actual
   TLS terminator. The single successful redemption returns the raw integration
   key once. Keep it in the vault. No secret is available through personal rotation.
3. Authenticate with the issued key and the matching `X-Organization-Id`. Only
   `GET /api/integrations/v1/ever-si/catalog` and
   `POST /api/integrations/v1/ever-si/ideas` accept this principal. The catalog
   returns only the Work ID, item slug, release and text. It never follows links.
4. To disconnect, the organization's admin calls `POST …/feed/revoke` using the
   session. This works even after the permission file or Work is gone. For a fresh
   key, revoke the existing connection and repeat the reviewed exchange. Withhold
   this key from replicas that do not enforce its restricted routes.

## Approved Idea

Use lowercase SHA-256 hex of the following positional JSON encoded as compact
UTF-8 without escaping Unicode. The request ID is a lowercase UUID assigned by the
approving service. The operation must have its own approval before any submission.

```text
["ever-works/si-idea/v1",organizationId,link,workId,itemSlug,release,memberId,requestId,title,description]
```

Only `requestId`, `title` and `description` are accepted in the body. Call the route
with `?dryRun=true` to see the pending state without writing an Idea. For the actual
submission omit the query string, supply the request ID as `Idempotency-Key` and
return the preview response header `X-Ever-SI-Preview` under the same name.
Only the trusted transport handles this header. Keep it out of prompts and logs.
The proof expires after 60 seconds. A retry or a replay with an expired proof needs
a fresh preview of the same request ID. This does not create another Idea.

Set `EVER_WORKS_SI_PREVIEW_KEY` to an independent random 32-byte secret encoded
as unpadded base64url. Use the same key on every Works API replica. Rotation
invalidates outstanding proofs. Without a valid key, preview and submission fail
closed. Catalog reads and disconnect do not require this secret.

The Idea service records a pending external Idea for local review. The request
reference commits inside that transaction. The first approval is restricted to the
connecting administrator's active membership. The key cannot act as another user.

The HTTP and database tests use synthetic approvals and SQLite. A live permission
publisher, TLS deployment, PostgreSQL and MySQL checks and integration settings for
the handoff remain separate rollout checks. Keep deployment disabled until verified.
