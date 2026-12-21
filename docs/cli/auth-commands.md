---
id: auth-commands
title: CLI Authentication Commands
sidebar_label: Auth Commands
sidebar_position: 3
---

# CLI Authentication Commands

The `auth` command group manages authentication for the Ever Works CLI. It signs you in through the browser (the default), with a pasted token (`--manual`), or with an Ever ID code shown in the terminal (`--ever-id`), and stores the result locally.

## Architecture

```
apps/cli/src/commands/auth/
  index.ts                    # Commander auth command group
  login.command.ts            # Login: browser, manual token or Ever ID
  logout.command.ts           # Remove stored credentials
  status.command.ts           # Display auth status and verify token
  credentials.service.ts      # Credential storage and validation
  oauth.service.ts            # Local HTTP server for the browser callback
  ever-id-device.service.ts   # Ever ID sign-in with a code (--ever-id)
```

Running `ever-works auth` without a subcommand prints the group's help and exits with code `1`.

## Commands

### `ever-works auth login`

Authenticate with the Ever Works API. Defaults to the browser flow; use `--manual` for direct token entry or `--ever-id` for the Ever ID code flow.

| Option            | Default                               | Description                                                                             |
| ----------------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| `--api-url <url>` | The `API_URL` compiled into the build | API server URL. The source default is `http://localhost:3100`                           |
| `--manual`        | off                                   | Skip the browser and enter a token by hand                                              |
| `--ever-id`       | off                                   | Sign in with Ever ID using a code shown in the terminal. Cannot be used with `--manual` |

If you are already logged in, the CLI asks `Do you want to login with a different account?` (default No). Answering no prints `Operation cancelled.` and leaves the stored session as it is.

A failure of the browser or manual flow prints `Login failed:` with the reason and exits with code `1`. The Ever ID flow prints its own one-line reason instead, also with exit code `1`.

**Browser flow (default):**

1. Asks the operating system for a free port on `127.0.0.1` and starts a local HTTP server on it, bound to `127.0.0.1` only.
2. Opens the browser to `{WEB_URL}/api/auth/authorize` with `redirect_uri=http://127.0.0.1:<port>/?state=<random>`, `response_type=token` and `client_id=cli`. `WEB_URL` is compiled into the build (source default `http://localhost:3000`).
3. You authenticate in the browser.
4. The browser is sent back to the local server with a `sessionToken` query parameter. The callback must carry the same `state` value; otherwise it is refused with `Authentication state mismatch`.
5. The CLI fetches your profile with the token, then saves the credentials to `~/.ever-works/.credentials.json`. If the profile cannot be fetched, the token is still saved, without the email, and the CLI prints `Could not fetch user profile, but authentication was successful.`
6. The local server shows a success page, which closes itself after 15 seconds.

The browser flow times out after 5 minutes with `Authentication timeout`. The authorization URL is always printed (`If the browser doesn't open, visit: <url>`), so you can open it by hand.

**Manual flow (`--manual`):**

1. Prompts for the API URL (default: the `--api-url` value) and an API token, which can be a session token or a platform API key.
2. Verifies the token by fetching the user profile, then saves it. If that fails, your previous login is put back (or the file is removed when there was none) and the command exits with code `1`.

**Ever ID flow (`--ever-id`):**

This is the OAuth 2.0 device authorization grant, run against Ever ID with the CLI's own public client:

1. Reads the Ever ID issuer and client ID from `GET <api>/api/auth/ever-id/client-config`, then the issuer's `/.well-known/openid-configuration`.
2. Requests a code from the device authorization endpoint and prints `To sign in, open <address> and enter the code: <code>`, followed by how many minutes the code stays valid (at most 15).
3. Polls the token endpoint at the interval Ever ID gives, never more often than every 5 seconds, and slower when Ever ID asks for it.
4. Exchanges the Ever ID access token for an Ever Works session at `POST <api>/api/auth/ever-id/session`.
5. Saves the session in the same file, with the same shape and permissions, as the browser flow, and prints `Signed in as <email>.`

The terminal shows only the verification address and the code: the device code, the Ever ID access token and the session are never printed. Every failure prints one line and exits with code `1`, for example `The code expired. Run the command again.`, `Sign-in was declined at Ever ID. Run the command again to retry.`, or `Connect Ever ID to your Ever Works account in Settings → Security first.` An `--api-url` that uses `http:` is refused unless its host is `localhost`, `127.x.x.x` or `[::1]`, and the same rule applies to the Ever ID addresses the API returns (issuer, device and token endpoints, verification page). See [Ever ID](../features/ever-id.md).

### `ever-works auth logout`

Remove stored credentials: deletes `~/.ever-works/.credentials.json` and prints `Successfully logged out from <email>!`. When there is no session, it prints `No active session found.`

### `ever-works auth status`

When no valid credentials are stored, prints `Not authenticated.` with a hint to run `ever-works auth login`, and exits with code `0`.

Otherwise it displays:

- Email, and username when the token carried one
- Email verification status, when known
- API URL
- Token expiry (days, hours, or minutes remaining), when the token carries one
- A live check of the token against the API (`GET /api/auth/profile/fresh`)

The live check prints `Token is valid`, and updates the stored email when the profile has a different one. A network or server error prints `Token verification failed`. When the API refuses the token with `401`, the HTTP client prints `Authentication failed. Please login again with "ever-works auth login".` and the command exits with code `1`.

If the stored token is a JWT that has expired, or the file is malformed, the credentials file is removed before any of this, and the command reports `Not authenticated.`

## Credential Storage

`CredentialsService` manages a JSON file at `~/.ever-works/.credentials.json`. The file is written with mode `0600` inside a `0700` directory (POSIX permissions; Windows ignores them).

```typescript
interface Credentials {
	token: string; // session token or API key
	apiUrl: string; // API base URL
	email?: string; // From the profile
	username?: string; // From a JWT token only
	provider?: string; // Auth provider
	emailVerified?: boolean;
	isActive?: boolean;
	avatar?: string | null;
	expiresAt?: string; // ISO 8601 expiration
}
```

### Key Methods

| Method                 | Description                                                |
| ---------------------- | ---------------------------------------------------------- |
| `get()`                | Load and validate credentials; removes the file if invalid |
| `save(credentials)`    | Write credentials to disk                                  |
| `update(partial)`      | Merge fields into the stored credentials                   |
| `remove()`             | Delete the credentials file                                |
| `requireAuth()`        | Load credentials or exit with error message                |
| `createWithExpiry()`   | Build credentials, with the claims of a JWT token          |
| `getTokenExpiryInfo()` | Remaining time, when the token says it                     |

`requireAuth()` prints `Not authenticated. Please run "ever-works auth login" first.` and exits with code `1` when `get()` returns nothing. Every command that talks to the API with your session calls it first. The commands that need no session are `auth login`, `auth logout`, `auth status`, `work register` (it uses a GitHub token), `fleet tools` (it reads a catalogue built into the CLI) and `completion`.

### Validation on Load

When `get()` is called, the service checks:

1. The file exists and contains a JSON object.
2. The token is present and non-empty.
3. A token that is a JWT is not expired (via `isJWTExpired()`). Session tokens and API keys carry no expiry date; the API decides, and a `401` asks you to log in again.

If any of these checks fails, the credentials file is silently removed and `null` is returned. When the API URL is missing, it is filled with the `API_URL` compiled into the build and the file is saved again.

## OAuth Server Details

The local callback server (`oauth.service.ts`):

- Listens on `127.0.0.1` only, for a request with a `sessionToken` or `error` query parameter
- Strips control characters from the `error` value and cuts it to 200 characters before showing it
- Renders styled HTML pages for three states: `success`, `error`, and `waiting` (any other request)
- Supports dark mode via `prefers-color-scheme` media query
- Tracks all connections and force-closes them after resolution
- Opens the browser with `open` (macOS), `cmd /c start "" <url>` (Windows) or `xdg-open` (other systems), and refuses any URL that is not `http:` or `https:`
