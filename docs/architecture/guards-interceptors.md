---
id: guards-interceptors
title: Guards, Interceptors & Auth Decorators
sidebar_label: Guards & Interceptors
sidebar_position: 16
---

# Guards, Interceptors & Auth Decorators

## Overview

The Ever Works API uses NestJS guards and custom decorators to handle authentication and authorization. One global guard accepts two kinds of caller: a person with a session, and a program with an API key.

## Architecture

```mermaid
sequenceDiagram
    participant Client
    participant Guard as AuthSessionGuard
    participant Reflector
    participant ApiKeyService
    participant Provider as AuthProvider
    participant Controller

    Client->>Guard: HTTP Request
    Guard->>Reflector: Check @Public() metadata
    alt Route is public
        Reflector-->>Guard: isPublic = true
        Guard-->>Controller: Allow (no auth)
    else Route requires auth
        Guard->>Guard: Extract API key from headers
        alt API key present (ew_live_...)
            Guard->>ApiKeyService: validateKey(apiKey)
            ApiKeyService-->>Guard: keyRecord
            Guard->>Guard: Build AuthenticatedUser
            Guard-->>Controller: Allow (API key auth)
        else No API key
            Guard->>Provider: authenticate(headers)
            Provider-->>Guard: AuthenticatedUser from the session
            Guard-->>Controller: Allow (session auth)
        end
    end
    Controller->>Controller: @CurrentUser() extracts user
```

## Source Files

| File                                                   | Purpose                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------- |
| `apps/api/src/auth/guards/auth-session.guard.ts`       | Main authentication guard: sessions and API keys           |
| `apps/api/src/auth/guards/session-only.guard.ts`       | Refuses API keys on routes only a signed-in person may use |
| `apps/api/src/auth/providers/auth-provider.service.ts` | Creates, reads and ends sessions                           |
| `apps/api/src/auth/services/api-key.service.ts`        | Creates and checks API keys                                |
| `apps/api/src/auth/services/social-auth.service.ts`    | OAuth sign-in (GitHub, Google, Facebook, LinkedIn)         |
| `apps/api/src/auth/decorators/public.decorator.ts`     | `@Public()` decorator to skip auth                         |
| `apps/api/src/auth/decorators/user.decorator.ts`       | `@CurrentUser()` parameter decorator                       |

## Key Classes

### AuthSessionGuard

The primary guard applied globally. It checks these in order:

1. Is the route marked `@Public()`? If so, allow.
2. Does the request carry a machine credential, such as an API key (`ew_live_` prefix)? If so, validate it. A wrong key answers `401` and never falls back to a cookie.
3. Is the bearer a relay token (`ew_rly_` prefix)? If so, check its signature.
4. On a route marked `@DelegatedRead` or `@DelegatedWrite`, is the bearer an Ever ID access token? If so, verify it.
5. Otherwise look up the session, from the bearer token or a session cookie.

```typescript
@Injectable()
export class AuthSessionGuard {
	async canActivate(context: ExecutionContext): Promise<boolean> {
		// 1. Routes marked @Public() pass
		// 2. A machine credential (ew_live_, ew_run_, ew_int_) is checked against its own store
		// 3. A relay token (ew_rly_) is checked by its signature
		// 4. On @DelegatedRead / @DelegatedWrite routes, an Ever ID access token is verified
		// 5. Anything else is a session: bearer token or session cookie, looked up in the database
	}
}
```

### API Key Extraction

API keys are accepted via two headers. Simplified:

```typescript
private extractApiKey(request: any): string | null {
    // x-api-key header
    const headerKey = request.headers?.['x-api-key'];
    if (headerKey?.startsWith('ew_live_')) return headerKey;

    // Authorization: Bearer ew_live_...
    const authHeader = request.headers?.authorization;
    if (authHeader) {
        const [scheme, token] = authHeader.split(' ');
        if (scheme === 'Bearer' && token?.startsWith('ew_live_')) return token;
    }

    return null;
}
```

### @Public() Decorator

A simple metadata decorator that marks routes as publicly accessible:

```typescript
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

### @CurrentUser() Decorator

A parameter decorator that extracts the authenticated user from the request:

```typescript
export const CurrentUser = createParamDecorator((data: unknown, ctx: ExecutionContext) => {
	const request = ctx.switchToHttp().getRequest();
	return request.user;
});
```

### Sessions

A session token is a random string, not a JWT. `AuthProviderService.authenticate()` hashes it, finds the row in the `session` table, checks its expiry date and that the account is active, and returns the `AuthenticatedUser`. A session lasts 7 days.

## Configuration

### Global Guard Registration

The `AuthSessionGuard` is the first global guard in the API module, so all routes require authentication by default:

```typescript
@Module({
	providers: [
		{
			provide: APP_GUARD,
			useClass: AuthSessionGuard
		}
	]
})
export class ApiModule {}
```

### Authentication Settings

| Environment Variable         | Purpose                                                       |
| ---------------------------- | ------------------------------------------------------------- |
| `AUTH_SECRET`                | Required, at least 32 characters                              |
| `REQUIRE_EMAIL_VERIFICATION` | `false` lets people sign in before they confirm their address |
| `BCRYPT_COST`                | Cost of password hashing, 12 by default                       |

The length of a session is not a setting.

## Code Examples

### Public Route (No Auth)

```typescript
@Public()
@Get('api/health')
@ApiOperation({ summary: 'Health check' })
healthCheck() {
    return { status: 'success', message: 'API is running' };
}
```

### Protected Route with User Context

```typescript
@Get('api/works')
@ApiBearerAuth()
async getWorks(@CurrentUser() user: AuthenticatedUser) {
    return this.workService.findByUser(user.userId);
}
```

### Route Accepting Both Sessions and API Keys

No special configuration needed -- the `AuthSessionGuard` handles both automatically:

```typescript
@Post('api/works/:slug/generate')
@ApiBearerAuth()
async generate(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
) {
    // Works with both a session token and an API key (ew_live_...)
    return this.generationService.generate(slug, user.userId);
}
```

## Best Practices

1. **Default to authenticated** -- all routes require auth unless explicitly marked `@Public()`. This prevents accidental exposure.

2. **Use `@CurrentUser()`** -- never access `request.user` directly in controllers. The decorator provides type safety.

3. **Lazy-load services in guards** -- the `AuthSessionGuard` uses `ModuleRef.get()` to lazily resolve `ApiKeyService` and `UserRepository`, avoiding circular dependency issues.

4. **API key prefix convention** -- all API keys use the `ew_live_` prefix to distinguish them from session tokens in the `Authorization` header.

5. **Check user active status** -- after API key validation, always verify `user.isActive` before allowing access.

6. **Use Swagger decorators** -- pair `@ApiBearerAuth()` with auth-required routes so the OpenAPI docs show the lock icon.

7. **OAuth only opens the session** -- the OAuth providers handle login and registration, and the `AuthSessionGuard` handles all subsequent requests.
