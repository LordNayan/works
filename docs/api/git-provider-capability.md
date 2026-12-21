---
id: git-provider-capability
title: Git Provider Capability
sidebar_label: Git Provider Capability
sidebar_position: 17
---

# Git Provider Capability

The Git Provider capability exposes REST endpoints for interacting with Git hosting platforms (GitHub, GitLab, etc.) through the plugin system. It provides repository listing, organization discovery, user info retrieval, and connection status checks.

Source: `apps/api/src/plugins-capabilities/git-provider/`

## Architecture

```
GitProviderModule
  ├── GitProviderController     -- REST API endpoints
  ├── GitProviderService        -- Business logic layer
  ├── GitFacadeService          -- Plugin resolution (from @ever-works/agent)
  └── AuthAccountRepository     -- OAuth account lookup (from DatabaseModule)
```

```typescript
@Module({
	imports: [FacadesModule, DatabaseModule, AuthModule],
	// GitProviderController, plus a test-only seeding controller
	// registered only outside production when its gate is open
	controllers: CONTROLLERS,
	providers: [GitProviderService],
	exports: [GitProviderService]
})
export class GitProviderModule {}
```

## API Endpoints

All endpoints are under `/api/git-providers` and require [authentication](./authentication.md).

### List Available Providers

```
GET /api/git-providers
Authorization: Bearer <session-token>
```

Returns all available Git providers and overall configuration status.

**Response:**

```json
{
	"configured": true,
	"providers": [{ "id": "github", "name": "GitHub", "enabled": true }]
}
```

### Check Connection

```
GET /api/git-providers/:providerId/connection
Authorization: Bearer <session-token>
```

Checks if the current user has a valid connection to the specified Git provider. Returns connection details including authentication method.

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
	"authMethod": "oauth"
}
```

**Response (disconnected):**

```json
{
	"id": "github",
	"name": "GitHub",
	"enabled": true,
	"connected": false
}
```

### Get Organizations

```
GET /api/git-providers/:providerId/organizations
Authorization: Bearer <session-token>
```

Lists organizations the authenticated user belongs to.

**Response:**

```json
{
	"success": true,
	"organizations": [
		{
			"login": "ever-works",
			"name": "Ever Works",
			"avatarUrl": "https://avatars.githubusercontent.com/..."
		}
	]
}
```

### Get Repositories

```
GET /api/git-providers/:providerId/repositories?page=1&perPage=30
Authorization: Bearer <session-token>
```

Lists repositories accessible to the authenticated user with pagination support.

**Query Parameters:**

| Parameter | Type     | Required | Description                  |
| --------- | -------- | -------- | ---------------------------- |
| `page`    | `number` | No       | Page number (1-based)        |
| `perPage` | `number` | No       | Items per page (at most 100) |

**Response:**

```json
{
	"success": true,
	"repositories": [
		{
			"name": "my-repo",
			"fullName": "user/my-repo",
			"isPrivate": false,
			"permissions": {
				"admin": true,
				"push": true,
				"pull": true
			}
		}
	]
}
```

### Get User Info

```
GET /api/git-providers/:providerId/user
Authorization: Bearer <session-token>
```

Returns the authenticated user's profile from the Git provider.

**Response:**

```json
{
	"success": true,
	"user": {
		"login": "octocat",
		"name": "The Octocat",
		"email": "octocat@example.com",
		"avatarUrl": "https://avatars.githubusercontent.com/..."
	}
}
```

## GitProviderService

The service layer handles business logic and delegates to facades.

### Authentication Methods

The service supports two authentication methods, detected automatically:

| Method                          | Priority      | Description                         |
| ------------------------------- | ------------- | ----------------------------------- |
| **OAuth**                       | Checked first | Token obtained via OAuth flow       |
| **Personal Access Token (PAT)** | Fallback      | Token configured in plugin settings |

```typescript
export type GitAuthMethod = 'oauth' | 'personal-access-token';
```

### Connection Check Flow

```
1. Find provider by ID from GitFacadeService (unknown ID: name "Unknown", enabled false, connected false)
2. Look up the user's connected OAuth account via AuthAccountRepository
3. Without one, check any credentials (OAuth or PAT) via GitFacadeService
4. If credentials exist, fetch user profile (with the OAuth account's token when there is one)
5. Return connection info with detected auth method (connected false when the profile fetch fails)
```

```typescript
async checkConnection(userId: string, providerId: string): Promise<GitProviderConnectionInfo> {
    const oauthAccount = await this.authAccountRepository.findConnectedProviderAccount(
        userId,
        providerId,
        { usePluginProviderId: true },
    );
    const hasAnyCredentials =
        !!oauthAccount || (await this.gitFacade.hasValidCredentials({ userId, providerId }));

    if (!hasAnyCredentials) {
        return { ...provider, connected: false };
    }

    const user = await this.gitFacade.getUser(
        oauthAccount?.accessToken
            ? { providerId, token: oauthAccount.accessToken }
            : { userId, providerId },
    );
    return {
        ...provider,
        connected: true,
        username: user.login,
        email: user.email,
        avatarUrl: user.avatarUrl,
        authMethod: oauthAccount ? 'oauth' : 'personal-access-token',
    };
}
```

### GitProviderConnectionInfo

The extended provider info returned by connection checks:

```typescript
interface GitProviderConnectionInfo extends GitProviderInfo {
	connected: boolean;
	username?: string;
	email?: string;
	avatarUrl?: string;
	authMethod?: GitAuthMethod;
}
```

## Plugin Integration

### Git Provider Plugin Types

The service works with these types from `@ever-works/plugin`:

```typescript
// Organization from the Git platform
interface GitOrganization {
	id: string;
	login: string;
	name?: string;
	avatarUrl?: string;
}

// User profile from the Git platform
interface GitUser {
	id: string;
	login: string;
	name?: string;
	email?: string;
	avatarUrl?: string;
}

// Repository with permission details
interface GitRepositoryWithPermissions extends GitRepository {
	name: string;
	fullName: string;
	isPrivate: boolean;
	// also from GitRepository: owner, description?, defaultBranch, url, cloneUrl, isFork?, ...
	permissions?: {
		admin: boolean;
		push: boolean;
		pull: boolean;
	};
}
```

### Facade Methods Used

| Facade Method                                                                                           | Purpose                                 |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `gitFacade.isConfigured()`                                                                              | Check if any Git provider is available  |
| `gitFacade.getAvailableProviders()`                                                                     | List all registered Git providers       |
| `gitFacade.hasValidCredentials(ctx)`                                                                    | Check if user has any credentials       |
| `gitFacade.getUser(ctx)`                                                                                | Get authenticated user profile          |
| `gitFacade.getOrganizations(ctx)`                                                                       | List user's organizations               |
| `gitFacade.listRepositories(ctx, page, perPage)`                                                        | List accessible repositories            |
| `authAccountRepository.findConnectedProviderAccount(userId, providerId, { usePluginProviderId: true })` | Find the user's connected OAuth account |

The context object (`ctx`) contains `userId` and `providerId`. The connection check passes `{ providerId, token }` instead when the user has a connected OAuth account.

## Error Handling

All endpoints (except listing providers) use try-catch with graceful degradation:

```json
{
	"success": false,
	"repositories": [],
	"error": "Failed to fetch repositories"
}
```

This pattern ensures the frontend always receives a consistent response shape, even when the Git provider API is unreachable or credentials are invalid.

## Supported Providers

| Plugin ID | Platform | Capabilities                           |
| --------- | -------- | -------------------------------------- |
| `github`  | GitHub   | Full support: repos, orgs, user, OAuth |

Additional providers can be added by implementing the `IGitProviderPlugin` interface from `@ever-works/plugin`.

## Source Files

| File                                                                        | Purpose                                |
| --------------------------------------------------------------------------- | -------------------------------------- |
| `apps/api/src/plugins-capabilities/git-provider/git-provider.module.ts`     | Module definition                      |
| `apps/api/src/plugins-capabilities/git-provider/git-provider.controller.ts` | REST API endpoints                     |
| `apps/api/src/plugins-capabilities/git-provider/git-provider.service.ts`    | Business logic and facade coordination |
