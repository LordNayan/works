---
id: guards-interceptors
title: Guards & Interceptors
sidebar_label: Guards & Interceptors
sidebar_position: 20
---

# Guards & Interceptors

The Ever Works API uses NestJS guards and interceptors as middleware layers for authentication, authorization, rate limiting, logging, and monitoring. This page documents all guards, interceptors, decorators, and middleware registered in the application.

## Execution Pipeline

NestJS processes requests through a well-defined pipeline. Here is the order for the Ever Works API:

```
Incoming Request
  --> Express body-parser (1 MB default limit)
  --> Helmet Middleware (security headers)
  --> CORS Middleware
  --> Global Guards
      ├── AuthSessionGuard (authentication)
      ├── SessionScopeGuard (Organization and Tenant scope)
      ├── FleetRunOrgPinGuard (fleet-run token Organization pin)
      ├── IntegrationPrincipalGuard (integration keys)
      ├── ScopeOwnershipGuard (scope ownership)
      ├── AccountRequiredGuard (saved account)
      └── UserAwareThrottlerGuard (rate limiting)
  --> Route-specific Guards
      └── CrmSyncGuard, SessionOnlyGuard, etc.
  --> Global Interceptors
      ├── LoggingInterceptor
      ├── SentryInterceptor
      ├── PostHogInterceptor
      └── IntegrationAuditInterceptor
  --> Global Pipes
      └── ValidationPipe
  --> Controller Method
  --> Response
```

## Global Guards

Global guards are registered in `ApiModule` using the `APP_GUARD` token, and run in this order:

```typescript
@Module({
	providers: [
		{ provide: APP_GUARD, useClass: AuthSessionGuard },
		// SessionScopeGuard, FleetRunOrgPinGuard, IntegrationPrincipalGuard, ScopeOwnershipGuard, AccountRequiredGuard
		{ provide: APP_GUARD, useClass: UserAwareThrottlerGuard }
	]
})
export class ApiModule {}
```

### AuthSessionGuard

**Source:** `apps/api/src/auth/guards/auth-session.guard.ts`

The primary authentication guard, applied globally to all routes. It supports the `@Public()` decorator.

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

**Behavior:**

| Scenario                                                            | Result                                       |
| ------------------------------------------------------------------- | -------------------------------------------- |
| Valid session token in `Authorization: Bearer`, or a session cookie | Request proceeds; `request.user` populated   |
| Valid API key in `Authorization: Bearer` or `x-api-key`             | Request proceeds as the owner of the key     |
| Missing or invalid credential                                       | `401 Unauthorized`                           |
| Route decorated with `@Public()`                                    | Guard skipped; request proceeds without auth |

**Key Feature:** The guard checks both the handler method and the controller class for the `IS_PUBLIC_KEY` metadata using `getAllAndOverride`, meaning `@Public()` can be applied at either level.

### SessionScopeGuard

**Source:** `apps/api/src/scope/session-scope.guard.ts`

Runs after `AuthSessionGuard`. It loads the signed-in user's Tenant onto `request.user`. On a route where no slug resolved a scope, it seeds the user's Tenant with no Organization. A resolved Organization that is missing from the user's Tenant answers `404 Organization not found`. A fleet-run token (`ew_run_`) is held to the Organization it was minted for: a slug that names another Organization answers `403`.

### FleetRunOrgPinGuard

**Source:** `apps/api/src/auth/guards/fleet-run-org-pin.guard.ts`

For a fleet-run token only, `/api/works/{id}…` and `/api/deploy/works/{id}…` answer `404 Work not found` unless the Work belongs to the token's Organization. Sessions, personal API keys and integration keys pass untouched, and so does every request when `FLEET_RUN_TOKEN_ORG_PIN_ENFORCED=false`.

### IntegrationPrincipalGuard

**Source:** `apps/api/src/auth/integration/integration-principal.guard.ts`

For an integration key (`ew_int_`) only. The route must carry `@RequireScopes(...)` and the key must hold every listed scope (else `403 scope_missing`). The request must name a pinned Organization in `X-Scope-Slug` or `X-Organization-Id` (else `403 org_not_pinned`), unless the route is marked `@IntegrationOrgOptional()`. On writes, `X-Act-As-User` must name an active user of the key's Tenant (else `403 act_as_forbidden`).

### ScopeOwnershipGuard

**Source:** `apps/api/src/scope/scope-ownership.guard.ts`

When a scope was resolved, the signed-in user's Tenant must match it. A mismatch answers `403 Scope does not belong to authenticated user`.

### AccountRequiredGuard

**Source:** `apps/api/src/auth/account-required/account-required.guard.ts`

Refuses the routes listed in `ACCOUNT_REQUIRED_ROUTES` to a temporary account with `403 { code: 'ACCOUNT_REQUIRED', action }`. The `action` is one of `publish`, `share`, `payment`, `domain`, `apiKey` or `schedule`. Demo sandboxes pass.

### UserAwareThrottlerGuard

The global rate limiter, built on `@nestjs/throttler`, configured with three tiers:

| Tier     | Time Window | Max Requests |
| -------- | ----------- | ------------ |
| `short`  | 1 second    | 50           |
| `medium` | 10 seconds  | 300          |
| `long`   | 1 minute    | 1000         |

When any tier limit is exceeded, the guard returns `429 Too Many Requests`.

## Route-Specific Guards

### SessionOnlyGuard

**Source:** `apps/api/src/auth/guards/session-only.guard.ts`

Refuses API keys on routes that only a signed-in person may use, such as linking an account.

```typescript
@UseGuards(SessionOnlyGuard)
```

### CrmSyncGuard

**Source:** `apps/api/src/integrations/twenty-crm/guards/crm-sync.guard.ts`

A feature-flag guard that blocks CRM-related requests when the integration is disabled or misconfigured.

```typescript
@Injectable()
export class CrmSyncGuard implements CanActivate {
	constructor(private readonly configService: CrmConfigService) {}

	canActivate(context: ExecutionContext): boolean {
		if (!this.configService.isEnabled) {
			this.logger.warn('CRM integration is disabled - request blocked');
			return false;
		}

		try {
			this.configService.validateConfig();
			return true;
		} catch (error) {
			this.logger.error('CRM configuration validation failed:', error);
			return false;
		}
	}
}
```

| Check                     | Failure Result                   |
| ------------------------- | -------------------------------- |
| `isEnabled` is false      | `403 Forbidden` with warning log |
| `validateConfig()` throws | `403 Forbidden` with error log   |
| Both pass                 | Request proceeds                 |

## Global Interceptors

Registered in `ApiModule` using the `APP_INTERCEPTOR` token:

```typescript
@Module({
    providers: [
        { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
        { provide: APP_INTERCEPTOR, useClass: SentryInterceptor },
        { provide: APP_INTERCEPTOR, useClass: PostHogInterceptor },
        { provide: APP_INTERCEPTOR, useClass: IntegrationAuditInterceptor },
    ],
})
```

### LoggingInterceptor

**Source:** `apps/api/src/logging.interceptor.ts`

Logs HTTP request/response details when debug mode is enabled.

```typescript
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
	private logger = new Logger('HTTP');

	intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
		if (!config.debug()) {
			return next.handle(); // No-op when debug disabled
		}

		const now = Date.now();
		const { method, originalUrl } = request;

		this.logger.log(`Incoming Request: ${method} ${originalUrl}`);

		return next.handle().pipe(
			catchError((err) => {
				const delay = Date.now() - now;
				this.logger.error(`Error Response: ${method} ${originalUrl} ${statusCode} - ${delay}ms`);
				return throwError(() => err);
			}),
			tap(() => {
				const delay = Date.now() - now;
				this.logger.log(`Outgoing Response: ${method} ${originalUrl} ${statusCode} - ${delay}ms`);
			})
		);
	}
}
```

**Output Examples:**

```
[HTTP] Incoming Request: POST /api/deploy/works/abc123
[HTTP] Outgoing Response: POST /api/deploy/works/abc123 200 - 342ms
[HTTP] Error Response: POST /api/screenshot/capture 400 - 15ms
```

### SentryInterceptor

**Source:** `@ever-works/monitoring`

Captures unhandled exceptions and forwards them to Sentry for real-time error tracking. Configured via:

```typescript
MonitoringModule.forRoot({
	sentry: {
		dsn: process.env.SENTRY_DSN,
		environment: process.env.NODE_ENV || 'development'
	}
});
```

### PostHogInterceptor

**Source:** `@ever-works/monitoring`

Tracks API usage events and errors in PostHog for product analytics. Configured via:

```typescript
MonitoringModule.forRoot({
	posthog: {
		apiKey: process.env.POSTHOG_API_KEY,
		host: process.env.POSTHOG_HOST || 'https://app.posthog.com'
	}
});
```

### IntegrationAuditInterceptor

**Source:** `apps/api/src/auth/integration/integration-audit.interceptor.ts`

Writes one `integration_write` activity row (`actorKind: 'external'`) for each successful write made with an integration key. It does nothing for other credentials, for reads and for failed requests. A failed insert is logged and the caller still gets its response.

## Custom Decorators

### @Public()

**Source:** `apps/api/src/auth/decorators/public.decorator.ts`

Marks a route or controller as publicly accessible, bypassing authentication.

```typescript
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

**Usage:**

```typescript
@Public()
@Get('health')
healthCheck() {
    return { status: 'ok' };
}
```

### @CurrentUser()

**Source:** `apps/api/src/auth/decorators/user.decorator.ts`

Parameter decorator that extracts the authenticated user from the request.

```typescript
export const CurrentUser = createParamDecorator((data: unknown, ctx: ExecutionContext) => {
	const request = ctx.switchToHttp().getRequest();
	return request.user;
});
```

**Usage:**

```typescript
@Post('deploy')
async deploy(@CurrentUser() auth: AuthenticatedUser) {
    // auth.userId is available
}
```

The returned `AuthenticatedUser` object contains at minimum `userId`, `email`, `username`, `emailVerified` and `isActive`.

### @CrmSync()

**Source:** `apps/api/src/integrations/twenty-crm/decorators/crm-sync.decorator.ts`

Metadata decorator for marking routes that require CRM synchronization:

```typescript
export const CRM_SYNC_KEY = 'crm_sync';
export const CrmSync = (enabled: boolean = true) => SetMetadata(CRM_SYNC_KEY, enabled);
```

## Middleware Stack

### Helmet

Security headers middleware applied in `main.ts`. Uses a relaxed Content Security Policy for the API documentation route (`/api/docs`) to support Scalar's inline scripts:

```typescript
// Documentation routes: relaxed CSP
helmet({
	contentSecurityPolicy: {
		directives: {
			defaultSrc: ["'self'"],
			scriptSrc: ["'self'", "'unsafe-inline'"],
			styleSrc: ["'self'", "'unsafe-inline'"],
			imgSrc: ["'self'", 'data:', 'https:']
		}
	}
});

// All other routes: strict defaults
helmet();
```

### CORS

Cross-Origin Resource Sharing configured for the web frontend:

```typescript
// ALLOWED_ORIGINS, comma-separated; ['http://localhost:3000'] when unset
app.enableCors(applicationCors(effectiveOrigins, (origin) => Boolean(workSiSites.workForOrigin(origin))));

// What applicationCors answers on every route except the Work SI visitor and evidence routes
{
	origin: allowed, // the request's Origin is in effectiveOrigins
	credentials: allowed,
	methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
	allowedHeaders: ['Content-Type', 'Authorization']
}
```

In production the API refuses to start when `ALLOWED_ORIGINS` is empty.

### Body Parser

Payload limits:

```typescript
app.use(json({ limit: bodyLimit, verify: captureRawBody }));
app.use(urlencoded({ limit: bodyLimit, extended: true, verify: captureRawBody }));
```

`bodyLimit` is `1mb` unless `BODY_LIMIT` sets another value. A value that does not parse, or one above 10 MB, falls back to `1mb`. The inbound email webhook (`/api/email/inbound`) and the two account import routes get their own 25 MB parsers (`INBOUND_EMAIL_BODY_LIMIT`, `ACCOUNT_IMPORT_BODY_LIMIT`), mounted before these.

## Guard Application Patterns

### Controller-Level Guard

```typescript
@Controller('api/twenty-crm/companies')
@UseGuards(AuthSessionGuard, CrmSyncGuard)
export class CompaniesController { ... }
```

### Method-Level Guard

```typescript
@UseGuards(SessionOnlyGuard)
@Get('export')
async export() { ... }
```

### Global Guard (all routes)

```typescript
{ provide: APP_GUARD, useClass: AuthSessionGuard }
```

## Source Files

| File                                                                    | Purpose                               |
| ----------------------------------------------------------------------- | ------------------------------------- |
| `apps/api/src/auth/guards/auth-session.guard.ts`                        | Global authentication guard           |
| `apps/api/src/auth/guards/session-only.guard.ts`                        | Refuses API keys on chosen routes     |
| `apps/api/src/auth/decorators/public.decorator.ts`                      | `@Public()` decorator                 |
| `apps/api/src/auth/decorators/user.decorator.ts`                        | `@CurrentUser()` decorator            |
| `apps/api/src/logging.interceptor.ts`                                   | HTTP logging interceptor              |
| `apps/api/src/api.module.ts`                                            | Global guard/interceptor registration |
| `apps/api/src/main.ts`                                                  | Middleware and pipe configuration     |
| `apps/api/src/config/throttler.config.ts`                               | Rate limiter configuration            |
| `apps/api/src/integrations/twenty-crm/guards/crm-sync.guard.ts`         | CRM feature guard                     |
| `apps/api/src/integrations/twenty-crm/decorators/crm-sync.decorator.ts` | CRM sync decorator                    |
