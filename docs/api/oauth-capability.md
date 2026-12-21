---
id: oauth-capability
title: OAuth Capability
sidebar_label: OAuth Capability
sidebar_position: 18
---

# OAuth Capability

The OAuth capability implements the OAuth 2.0 authorization code flow for connecting external services (GitHub, Google, etc.) to the Ever Works platform. It manages the full lifecycle: generating authorization URLs, handling callbacks, exchanging codes for tokens, storing credentials, and disconnecting providers.

Source: `apps/api/src/plugins-capabilities/oauth/`

## Architecture

```
OAuthModule
  ├── OAuthController           -- REST API endpoints
  ├── OAuthService              -- OAuth flow orchestration
  ├── OAuthFacadeService        -- Plugin OAuth operations
  ├── OAuthStateService         -- CSRF state cookie (from AuthModule)
  ├── AuthAccountRepository     -- Provider account persistence (TypeORM)
  └── PluginSettingsService     -- OAuth client credentials
```

```typescript
@Module({
	imports: [FacadesModule, DatabaseModule, AuthModule, ReadPackagesTokenScopeModule],
	controllers: [OAuthController],
	providers: [OAuthService, ReadPackagesTokenRevocationService],
	exports: [OAuthService]
})
export class OAuthModule {}
```

The module relies on `PluginsModule` being registered globally via `forRoot()` at the application root level for access to `PluginSettingsService`.

## OAuth 2.0 Flow

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant API as OAuthService
    participant Provider as OAuth Provider

    FE->>API: GET /:providerId/connect/url
    API->>API: Mint state, set it in the ew_oauth_state cookie
    API-->>FE: Return authorization URL

    FE->>Provider: Redirect user to provider
    Provider->>Provider: User authorizes application
    Provider-->>FE: Redirect with ?code &state

    FE->>API: GET /:providerId/callback/plugins
    API->>API: Verify state (CSRF protection)
    API->>Provider: Exchange code for access token
    Provider-->>API: Return access token
    API->>Provider: Fetch user profile
    Provider-->>API: Return profile
    API->>API: Persist token in AuthAccountRepository
    API-->>FE: Return connection info
```

## API Endpoints

All endpoints are under `/api/oauth` and require [authentication](./authentication.md).

### List Providers

```
GET /api/oauth/providers
Authorization: Bearer <session-token>
```

Returns all available OAuth providers and configuration status.

**Response:**

```json
{
	"configured": true,
	"providers": [{ "id": "github", "name": "GitHub", "enabled": true }]
}
```

### Check Connection

```
GET /api/oauth/:providerId/connection
Authorization: Bearer <session-token>
```

Checks if the current user has a valid OAuth connection.

**Response (connected):**

```json
{
	"id": "github",
	"name": "GitHub",
	"enabled": true,
	"connected": true,
	"username": "octocat",
	"email": "octocat@example.com",
	"avatarUrl": "https://avatars.githubusercontent.com/...",
	"connectionSource": "plugin"
}
```

`connectionSource` is `plugin` for an account connected through this flow and `social` for a sign-in account.

### Get Authorization URL

```
GET /api/oauth/:providerId/connect/url?callbackUrl=...&forceConsent=true
Authorization: Bearer <session-token>
```

Generates the OAuth authorization URL for the specified provider. The CSRF
`state` is always server-minted (never client-supplied) and bound to the
caller via an HttpOnly `ew_oauth_state` cookie; it is also returned in the
response body so a proxying web tier can mirror it into its own cookie.

**Query Parameters:**

| Parameter      | Type     | Required | Description                               |
| -------------- | -------- | -------- | ----------------------------------------- |
| `callbackUrl`  | `string` | No       | Custom redirect URI after authorization   |
| `forceConsent` | `string` | No       | Set to `"true"` to force re-authorization |

**Response:**

```json
{
	"url": "https://github.com/login/oauth/authorize?client_id=...&redirect_uri=...&scope=user%3Aemail+read%3Auser+repo+...&state=abc123def456...",
	"state": "abc123def456..."
}
```

### Handle Callback

```
GET /api/oauth/:providerId/callback/plugins?code=AUTH_CODE&state=STATE
Authorization: Bearer <session-token>
```

Processes the OAuth callback after user authorization.

**Query Parameters:**

| Parameter | Type     | Required | Description                                                                              |
| --------- | -------- | -------- | ---------------------------------------------------------------------------------------- |
| `code`    | `string` | Yes      | Authorization code from provider                                                         |
| `state`   | `string` | Yes      | CSRF state — must match the `ew_oauth_state` cookie minted by `connect/url` (single-use) |

**Response:**

```json
{
	"id": "github",
	"name": "GitHub",
	"enabled": true,
	"connected": true,
	"username": "octocat",
	"email": "octocat@example.com",
	"avatarUrl": "https://avatars.githubusercontent.com/...",
	"connectionSource": "plugin"
}
```

### Get User Info

```
GET /api/oauth/:providerId/user
Authorization: Bearer <session-token>
```

Returns the authenticated user's profile from the OAuth provider.

### Disconnect Provider

```
DELETE /api/oauth/:providerId
Authorization: Bearer <session-token>
```

Revokes the OAuth token and removes the stored credentials. Returns `204 No Content`.

## OAuthService Internals

### State Management (CSRF Protection)

The controller mints and checks the `state` with `OAuthStateService` from `AuthModule`. No state is kept in server memory: it travels in a cookie.

**State Lifecycle:**

1. **Generation**: `mint()` creates a random 32-byte nonce, base64url-encoded
2. **Storage**: the nonce is set as the `ew_oauth_state` cookie (`Path=/api/oauth`, `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Max-Age` of 10 minutes) and embedded as `state` in the authorization URL
3. **Verification**: on the callback, after the code-presence check, `verify()` compares the `state` query parameter with the cookie in constant time
4. **Cleanup**: the callback clears the cookie whatever the outcome, so a state works once

```typescript
// Runs before any credential lookup or code exchange
const result = this.oauthState.verify({ cookieHeader, stateQuery: state, secure });
this.appendSetCookie(res, result.clearCookie); // single use
if (!result.valid) {
	throw new BadRequestException(`OAuth state verification failed: ${result.reason}`);
}
```

`reason` is `missing state query`, `missing state cookie`, `state length mismatch` or `state value mismatch`.

### Token Exchange and Storage

When handling the callback, the service:

1. Exchanges the authorization code for tokens via `OAuthFacadeService`
2. Fetches the user profile using the new access token
3. Persists all token data via `AuthAccountRepository.upsertProviderAccount()`, under the plugin-namespaced provider ID:

```typescript
await this.authAccountRepository.upsertProviderAccount({
	userId,
	providerId: buildPluginProviderId(providerId),
	accountId: user.id,
	accessToken: token.accessToken,
	refreshToken: token.refreshToken,
	tokenType: token.tokenType,
	scope: token.scope,
	accessTokenExpiresAt: expiresAt, // Computed from token.expiresIn
	email: user.email || null,
	username: user.username,
	metadata: {
		oauthUserId: user.id,
		name: user.name,
		avatarUrl: user.avatarUrl
	}
});
```

### OAuth Configuration Resolution

Client credentials (`clientId`, `clientSecret`) are resolved from plugin settings:

```typescript
private async getOAuthConfig(providerId: string, redirectUri?: string) {
    const settings = await this.pluginSettingsService.getSettings(providerId, {
        includeSecrets: true,
    });

    const clientId = settings?.clientId;
    const clientSecret = settings?.clientSecret;

    if (!clientId || !clientSecret) {
        throw new BadRequestException(`OAuth credentials not configured for provider: ${providerId}`);
    }

    return {
        clientId,
        clientSecret,
        redirectUri,
        scopes: settings?.scopes,
    };
}
```

This means OAuth credentials are configured as plugin settings, not hardcoded.

## Connection Info Interface

```typescript
interface OAuthConnectionInfo extends OAuthProviderInfo {
	connected: boolean;
	username?: string;
	email?: string;
	avatarUrl?: string;
	connectionSource?: 'plugin' | 'social';
}
```

## Error Handling

| Scenario                                 | Exception             | Message                                                                     |
| ---------------------------------------- | --------------------- | --------------------------------------------------------------------------- |
| Missing authorization code               | `BadRequestException` | "Authorization code is required"                                            |
| Invalid state parameter                  | `BadRequestException` | "OAuth state verification failed: `{reason}`"                               |
| Missing OAuth credentials                | `BadRequestException` | "OAuth credentials not configured for provider: `{id}`"                     |
| No valid token (`GET /:providerId/user`) | Graceful return       | `{ success: false, user: null, error: "No valid token for provider {id}" }` |
| Provider not found                       | Graceful return       | `{ connected: false }`                                                      |

## Configuration

OAuth providers require these plugin settings:

| Setting        | Description                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------- |
| `clientId`     | OAuth application client ID                                                                 |
| `clientSecret` | OAuth application client secret                                                             |
| `scopes`       | Requested permission scopes (array, optional: without it the plugin's default scopes apply) |

These are configured per-provider through the plugin settings system, typically via environment variables prefixed with `PLUGIN_`.

## Supported Providers

| Plugin ID | Provider | Scopes                                                                                                                                                                                  |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github`  | GitHub   | `user:email`, `read:user`, `repo`, `workflow`, `write:repo_hook`, `read:org`, `project` by default (`delete_repo` too with `GITHUB_OAUTH_DELETE_REPO_SCOPE_ENABLED=true`), configurable |

Additional OAuth providers can be added by implementing the `IOAuthPlugin` interface from `@ever-works/plugin`.

## Source Files

| File                                                          | Purpose                  |
| ------------------------------------------------------------- | ------------------------ |
| `apps/api/src/plugins-capabilities/oauth/oauth.module.ts`     | Module definition        |
| `apps/api/src/plugins-capabilities/oauth/oauth.controller.ts` | REST API endpoints       |
| `apps/api/src/plugins-capabilities/oauth/oauth.service.ts`    | OAuth flow orchestration |
