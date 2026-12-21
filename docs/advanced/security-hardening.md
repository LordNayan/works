---
id: security-hardening
title: Security Hardening
sidebar_label: Security Hardening
sidebar_position: 12
---

# Security Hardening

The Ever Works platform implements multiple layers of security, from HTTP headers and CORS to input validation, authentication guards, and data sanitization. This guide covers the full security configuration as implemented in the codebase.

## Security Architecture

```
    Incoming Request
          |
    +-----v------+
    |   Helmet    |  HTTP security headers (CSP, HSTS, X-Frame-Options)
    +-----+------+
          |
    +-----v------+
    |    CORS     |  Origin validation, credential control
    +-----+------+
          |
    +-----v------+
    | Body Parser |  Payload size limits (10MB)
    +-----+------+
          |
    +-----v------+
    | AuthSessionGuard |  Authentication (unless @Public())
    +-----+------+
          |
    +-----v------+
    | UserAwareThrottlerGuard |  Rate limiting (see rate-limiting.md)
    +-----+------+
          |
    +-----v------+
    | ValidationPipe |  Input sanitization (whitelist, transform)
    +-----+------+
          |
    +-----v------+
    |   Handler   |  Business logic
    +-----+------+
          |
    +-----v------+
    | SentryInterceptor | Sanitized error reporting
    +-------------+
```

## Helmet Configuration

Helmet sets security-critical HTTP headers. The platform uses conditional CSP to allow the API documentation UI to function while keeping all other routes locked down.

From `apps/api/src/main.ts`:

```typescript
// Relaxed CSP for API docs (Scalar requires inline scripts)
app.use((req, res, next) => {
	if (req.path.startsWith('/api/docs')) {
		return helmet({
			contentSecurityPolicy: {
				directives: {
					defaultSrc: ["'self'"],
					scriptSrc: ["'self'", "'unsafe-inline'"],
					styleSrc: ["'self'", "'unsafe-inline'"],
					imgSrc: ["'self'", 'data:', 'https:']
				}
			}
		})(req, res, next);
	}
	// Strict defaults for all other routes
	return helmet()(req, res, next);
});
```

### Headers Set by Helmet

| Header                              | Value              | Purpose                          |
| ----------------------------------- | ------------------ | -------------------------------- |
| `X-Content-Type-Options`            | `nosniff`          | Prevent MIME type sniffing       |
| `X-Frame-Options`                   | `SAMEORIGIN`       | Prevent clickjacking             |
| `X-XSS-Protection`                  | `0`                | Disable legacy XSS auditor       |
| `Strict-Transport-Security`         | `max-age=15552000` | Force HTTPS (production)         |
| `Content-Security-Policy`           | Strict defaults    | Prevent XSS, injection           |
| `X-DNS-Prefetch-Control`            | `off`              | Disable DNS prefetching          |
| `X-Download-Options`                | `noopen`           | Prevent auto-open downloads (IE) |
| `X-Permitted-Cross-Domain-Policies` | `none`             | Restrict Flash/Acrobat access    |

## CORS Configuration

CORS is configured with an explicit allowlist of origins:

```typescript
app.enableCors({
	origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
	credentials: true,
	methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
	allowedHeaders: ['Content-Type', 'Authorization']
});
```

### Production CORS Setup

```bash
# .env
ALLOWED_ORIGINS=https://app.example.com,https://admin.example.com
```

Never use `origin: true` or `origin: '*'` in production. Always specify the exact domains that should be allowed.

## Input Validation and Sanitization

The global `ValidationPipe` is the primary defense against malformed or malicious input:

```typescript
app.useGlobalPipes(
	new ValidationPipe({
		whitelist: true, // Strip properties not in DTO
		transform: true, // Auto-transform types
		forbidNonWhitelisted: true // Throw on unknown properties
	})
);
```

### How It Protects

| Setting                | Protection                                          |
| ---------------------- | --------------------------------------------------- |
| `whitelist: true`      | Removes any properties not defined in the DTO class |
| `transform: true`      | Converts string "123" to number 123 per DTO types   |
| `forbidNonWhitelisted` | Returns 400 if unknown properties are sent          |

### DTO Validation Example

```typescript
import { IsString, IsEmail, MinLength, MaxLength } from 'class-validator';

export class RegisterDto {
	@IsString()
	@MinLength(2)
	@MaxLength(50)
	username: string;

	@IsEmail()
	email: string;

	@IsString()
	@MinLength(8)
	@MaxLength(128)
	password: string;
}
```

## Authentication Security

### Global Guard

The `AuthSessionGuard` is registered as `APP_GUARD`, meaning every route requires a session or an API key unless explicitly marked `@Public()`. See [Guards & Interceptors](../architecture/guards-interceptors.md).

### Password Security

Passwords are hashed with bcrypt at cost 12 by default. `BCRYPT_COST` changes it; values below 10 are raised to 10.

### Sessions

A session token is random and opaque. A session ends after 7 days, on logout, or on logout from all devices. There are no refresh tokens.

## Payload Size Limits

The API limits request body size to prevent denial-of-service via large payloads:

```typescript
app.use(json({ limit: '10mb' }));
app.use(urlencoded({ limit: '10mb', extended: true }));
```

## Data Sanitization in Monitoring

The `SentryInterceptor` sanitizes sensitive data before sending to external services:

```typescript
private sanitizeHeaders(headers: any): any {
    const sanitized = { ...headers };
    delete sanitized.authorization;
    delete sanitized.cookie;
    return sanitized;
}

private sanitizeBody(body: any): any {
    if (!body) return body;
    const sanitized = { ...body };
    delete sanitized.password;
    delete sanitized.token;
    delete sanitized.secret;
    return sanitized;
}
```

## Security Checklist for Production

```
[x] ALLOWED_ORIGINS set to specific production domains
[x] AUTH_SECRET set to a strong, unique secret (32+ characters)
[x] SENTRY_DSN auth events filtered via beforeSend
[x] DATABASE_AUTOMIGRATE=false with RUN_MIGRATIONS=true only on a database whose tables the migrations made
[x] DATABASE_AUTOMIGRATE=true kept on a database it created (the migrations stop on tables that already exist)
[x] HTTPS enforced at load balancer / reverse proxy
[x] Rate limiting configured (see rate-limiting.md)
[x] Body size limits applied (10MB)
[x] Helmet enabled with strict CSP
[x] bcrypt cost 12 by default (BCRYPT_COST; never below 10)
[x] PLUGIN_SECRET_ENCRYPTION_KEY and PLATFORM_ENCRYPTION_KEY set
[x] Sensitive fields stripped from error reports
```

## Best Practices

1. **Default to closed** -- The `AuthSessionGuard` as `APP_GUARD` means all new routes require auth unless you opt out with `@Public()`.

2. **Validate everything** -- Every DTO should use `class-validator` decorators. The `forbidNonWhitelisted` setting catches extra properties.

3. **Rotate secrets** -- A new `AUTH_SECRET` signs people out of the browser unless the web has its own `COOKIE_SECRET`. Shared-view, terminal and port-tunnel tokens signed with it stop working when those features have no secret of their own, and each site deployed to a member's own cluster is rebuilt once at its next deploy. Keep the old `*_ENCRYPTION_KEY` values: without them, saved secrets cannot be read. Use a secret manager, not hardcoded values.

4. **Never log secrets** -- The sanitization patterns in `SentryInterceptor` show how to strip sensitive data before external transmission.

5. **Use environment-specific CSP** -- Only relax CSP for API docs routes, keep strict defaults everywhere else.

## Troubleshooting

### CORS errors in the browser

Check that the request origin is listed in `ALLOWED_ORIGINS`. The `credentials: true` setting requires exact origin matching (no wildcards).

### 401 on new endpoints

New routes require authentication by default. Add `@Public()` if the route should be accessible without signing in.

### Password reset tokens expiring immediately

The reset token has a 1-hour expiry. Verify server clocks are synchronized, especially in containerized environments.

## Related Documentation

- [Rate Limiting](./rate-limiting.md) -- Throttler guard configuration
- [Middleware Pipeline](../architecture/middleware-pipeline.md) -- Guard and pipe execution order
- [Configuration Management](../architecture/configuration-management.md) -- Secret management
- [Monitoring Deep Dive](./monitoring-deep-dive.md) -- Error tracking with sanitization
