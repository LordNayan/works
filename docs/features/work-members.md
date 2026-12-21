---
id: work-members
title: Work Members
sidebar_label: Work Members
sidebar_position: 6
---

# Work Members

Work Members lets you invite collaborators to work on a work together. Each member is assigned a role that controls what they can do — from full management down to read-only access.

## Roles

| Role        | Description                                                 | Assignable?   |
| ----------- | ----------------------------------------------------------- | ------------- |
| **Owner**   | Full access; the Work's creator, or whoever claimed it      | No (implicit) |
| **Manager** | Can invite/remove members, edit content, trigger generation | Yes           |
| **Editor**  | Can edit content and items, cannot manage members           | Yes           |
| **Viewer**  | Read-only access                                            | Yes           |

The account that creates a Work is its Owner, until an [owner-claim link](#owner-claim-links) hands the Work to someone else. The API's `members` list leaves the Owner out; the Members screen shows the Owner first, with a **Creator** badge.

### Permission Matrix

| Action                                   | Owner | Manager | Editor | Viewer |
| ---------------------------------------- | :---: | :-----: | :----: | :----: |
| View work, items, and taxonomy           |  Yes  |   Yes   |  Yes   |  Yes   |
| View member list                         |  Yes  |   Yes   |  Yes   |  Yes   |
| Edit content (items, taxonomy, settings) |  Yes  |   Yes   |  Yes   |   —    |
| Trigger AI generation                    |  Yes  |   Yes   |  Yes   |   —    |
| Manage schedules and advanced prompts    |  Yes  |   Yes   |  Yes   |   —    |
| Invite and remove members                |  Yes  |   Yes   |   —    |   —    |
| Update member roles                      |  Yes  |   Yes   |   —    |   —    |
| Open the Members screen                  |  Yes  |   Yes   |   —    |   —    |
| Create and revoke member claim links     |  Yes  |   Yes   |   —    |   —    |
| Create an owner-claim link               |  Yes  |    —    |   —    |   —    |
| Delete the work                          |  Yes  |    —    |   —    |   —    |
| Leave the work                           |   —   |   Yes   |  Yes   |  Yes   |

## The Members screen

Open a Work, then **Settings → Members** (`/works/<id>/settings/members`). The older address `/works/<id>/members` sends you there. The tab is shown to Managers and the Owner only. An Editor or a Viewer who opens the address gets a page-not-found.

The screen lists:

- the Owner first, with a **Creator** badge;
- each member, with their email and role. Pick another role (Viewer, Editor or Manager) from the menu on the row to change it. The delete button removes the member after you confirm;
- **Pending invitations**: the claim links nobody has accepted yet, each with its role, the email or git login it was made for, and when it expires. **Revoke** cancels one. The section is hidden while there are none.

**Invite Member** opens the **Invite Team Member** dialog. It has two modes:

| Mode              | What it does                                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Direct invite** | Adds a person who already has an account, by email, with the role you pick (Viewer unless you change it). They are a member at once. See [How Invitation Works](#how-invitation-works). |
| **Claim link**    | Creates a single-use link the recipient opens to join. See [Invitation links](#invitation-links).                                                                                       |

## How Invitation Works

1. A Manager or Owner calls the invite endpoint with the collaborator's email and desired role.
2. The platform looks up the email — the user must already have an Ever Works account, and that account's email address must be verified.
3. A membership record is created immediately (no pending/accept flow).
4. The invitee receives an email notification with the work name, their role, and a link to the work.

:::info
Invitations through this endpoint are direct — the invited user becomes a member as soon as the API call succeeds, with no invitation token or acceptance step. The **Invite Team Member** dialog also has a link mode, backed by `POST /api/works/:workId/invitations`, which creates a single-use link the recipient opens to join. See [Invitation links](#invitation-links).
:::

## Invitation links

A claim link lets someone join a Work by opening a link, instead of being added directly.

### Creating a link

In the **Invite Team Member** dialog, choose **Claim link**, pick the role and enter the recipient's email address, then press **Create link**. The role starts on Manager.

- A Manager or the Owner can create links for the Manager, Editor and Viewer roles. Only the Owner sees the fourth choice, **Owner (claim)**; see [Owner-claim links](#owner-claim-links).
- A link for a member role needs an email address.
- The link has the form `<web app address>/claim/<token>`. It is shown once, when you create it: press **Copy URL** then. The pending list and the API never show it again. To replace a lost link, revoke it and create a new one.
- When the invitation has an email address, Ever Works sends the link there, with the Work's name, your name, the role and the expiry date. With no address, nothing is sent and you hand the link over yourself.
- A link expires 30 days after it is created. Through the API, `expiresInDays` sets 1 to 90 days; the dialog always uses the 30-day default.

### Opening a link

The recipient opens the link while signed in to Ever Works. A signed-out visitor is sent to the sign-in page; open the link again after signing in.

The page names the Work and the role the link gives, and when the link expires. **Accept invitation** adds the account to the Work with that role at once. Each link works once: after one account accepts it, it cannot be used again.

| The page says                              | Why                                    |
| ------------------------------------------ | -------------------------------------- |
| This invitation link is invalid.           | The link does not match any invitation |
| This invitation has been revoked.          | A Manager or the Owner revoked it      |
| This invitation has already been accepted. | Someone already used it                |
| This invitation has expired.               | It is past its expiry date             |

Accepting is also refused when the signed-in account is already a member of the Work, or is the Work's Owner.

### Owner-claim links

An owner-claim link hands a Work, and the repositories it created, over to another person. Only the Work's Owner can create one.

1. In **Claim link** mode, choose **Owner (claim)** and enter the recipient's git provider login (their GitHub login, for example). The email address is optional here.
2. The recipient opens the link. The page asks them to sign in with the account linked to that login.
3. They press **Accept and start transfer**. The signed-in Ever Works account must have that login connected on the Work's git provider; any other account sees "The signed-in account does not match the recipient on this invitation."
4. Ever Works asks the git provider to transfer each repository this Work created to that login, using the Owner's own connection. Any other repository, such as one another Work also uses, is kept where it is, and the page lists each kept repository with the reason. Only the GitHub plugin can transfer repositories.

The page then shows the outcome:

| Outcome   | What the recipient sees                                                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Completed | The transfer is done.                                                                                                        |
| Pending   | The transfer waits for them to accept it on the git provider, with a link to the provider's transfer page when it gives one. |
| Failed    | The transfer did not go through. The acceptance is recorded, and the recipient is asked to contact the inviter to retry.     |

Accepting the claim makes the recipient the Work's Owner at once, even while a repository transfer still waits on the git provider, and the page links to the Work. The previous Owner stays on the Work as a Manager, and the new Owner can remove them like any other member. A personal Work moves into the new Owner's personal workspace. A Work of an Organization stays in that Organization, so only an account of the same workspace can claim it; anyone else sees "This Work belongs to an organization you are not part of, so it cannot move to your account. Ask the person who invited you to add you to the Work as a manager instead." The Work's activity feed records the hand-over.

## API

All endpoints require [authentication](../api/authentication.md). Base path: `/api/works/:workId/members`

### List Members

| Method | Endpoint                 | Description                    |
| ------ | ------------------------ | ------------------------------ |
| `GET`  | `/api/works/:id/members` | List all members and the owner |

```bash
curl http://localhost:3100/api/works/<work-id>/members \
  -H "Authorization: Bearer <token>"
```

**Response:**

```json
{
	"status": "success",
	"members": [
		{
			"id": "<membership-uuid>",
			"userId": "<user-uuid>",
			"username": "alice",
			"email": "alice@example.com",
			"role": "editor",
			"invitedBy": { "id": "<user-uuid>", "username": "bob" },
			"createdAt": "2026-02-15T10:00:00.000Z"
		}
	],
	"owner": {
		"id": "<user-uuid>",
		"username": "bob",
		"email": "bob@example.com"
	}
}
```

The `owner` field shows the Work's Owner. The `members` array contains only explicit membership records (the owner is not included).

### Invite a Member

| Method | Endpoint                 | Description            |
| ------ | ------------------------ | ---------------------- |
| `POST` | `/api/works/:id/members` | Invite a user by email |

**Required role:** Manager or Owner

```bash
curl -X POST http://localhost:3100/api/works/<work-id>/members \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "alice@example.com",
    "role": "editor"
  }'
```

**Request body:**

| Field   | Type   | Required | Description                                                 |
| ------- | ------ | -------- | ----------------------------------------------------------- |
| `email` | string | Yes      | Email of the user to invite (must have an existing account) |
| `role`  | string | Yes      | `manager`, `editor`, or `viewer`                            |

**Errors:**

| Status | Reason                                          |
| ------ | ----------------------------------------------- |
| `400`  | Role is `owner` or invalid                      |
| `400`  | Email belongs to the Work's Owner               |
| `400`  | User is already a member                        |
| `400`  | The invitee's email address is not verified yet |
| `404`  | No registered user found for that email         |

### Get Member

| Method | Endpoint                           | Description                   |
| ------ | ---------------------------------- | ----------------------------- |
| `GET`  | `/api/works/:id/members/:memberId` | Get a single member's details |

### Update Member Role

| Method | Endpoint                           | Description            |
| ------ | ---------------------------------- | ---------------------- |
| `PUT`  | `/api/works/:id/members/:memberId` | Change a member's role |

**Required role:** Manager or Owner

```bash
curl -X PUT http://localhost:3100/api/works/<work-id>/members/<member-id> \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{ "role": "manager" }'
```

### Remove a Member

| Method   | Endpoint                           | Description                   |
| -------- | ---------------------------------- | ----------------------------- |
| `DELETE` | `/api/works/:id/members/:memberId` | Remove a member from the work |

**Required role:** Manager or Owner

```bash
curl -X DELETE http://localhost:3100/api/works/<work-id>/members/<member-id> \
  -H "Authorization: Bearer <token>"
```

### Leave a Work

| Method | Endpoint                       | Description                      |
| ------ | ------------------------------ | -------------------------------- |
| `POST` | `/api/works/:id/members/leave` | Leave a work you are a member of |

```bash
curl -X POST http://localhost:3100/api/works/<work-id>/members/leave \
  -H "Authorization: Bearer <token>"
```

:::warning
The Owner cannot leave their own Work. Only invited members can use this endpoint.
:::

### Invitation Link Endpoints

These routes have their own base paths. The two `/api/claim` routes back the `/claim/<token>` page, and the preview is the one route here that needs no sign-in.

| Method   | Endpoint                                       | Who                                           | Description                                                                                    |
| -------- | ---------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `POST`   | `/api/works/:workId/invitations`               | Manager or Owner; the Owner for `owner-claim` | Create a link. The response carries `claimUrl`, this one time only                             |
| `GET`    | `/api/works/:workId/invitations`               | Manager or Owner                              | Pending invitations, newest first, without their links                                         |
| `DELETE` | `/api/works/:workId/invitations/:invitationId` | Manager or Owner                              | Revoke a pending invitation                                                                    |
| `GET`    | `/api/claim/preview?token=<token>`             | Anyone with the token, signed in or not       | What the link offers: `workName`, `role`, `expiresAt`, `expectedProviderUsername`, `sourceUrl` |
| `POST`   | `/api/claim/accept`                            | Signed in                                     | Accept the link. Body: `{ "token": "<token>" }`                                                |

```bash
curl -X POST http://localhost:3100/api/works/<work-id>/invitations \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "role": "editor",
    "email": "alice@example.com",
    "expiresInDays": 7
  }'
```

**Request body:**

| Field                      | Type    | Required          | Description                                        |
| -------------------------- | ------- | ----------------- | -------------------------------------------------- |
| `role`                     | string  | Yes               | `manager`, `editor`, `viewer` or `owner-claim`     |
| `email`                    | string  | For member roles  | Where the link is sent. Optional for `owner-claim` |
| `expiresInDays`            | integer | No                | 1 to 90. Defaults to 30                            |
| `expectedProviderUsername` | string  | For `owner-claim` | The git provider login that must accept the claim  |

The token in `claimUrl` is the last part of the link. Accepting a member-role link answers with `transferStatus: "not_required"`. Accepting an owner-claim link answers with the overall `transferStatus` (`completed`, `pending_recipient_acceptance` or `failed`, or `not_required` when the Work has no repository) and a `repoTransfers` entry per repository.

## Related

- [Works API](/api/works) — Full endpoint reference including member management
- [Authentication](/api/authentication) — User accounts and sign-in
