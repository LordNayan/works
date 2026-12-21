---
id: auth-components
title: Auth Components
sidebar_label: Auth Components
sidebar_position: 23
---

# Auth Components

## Overview

The auth components handle user authentication flows in the Ever Works web application, including email/password login, registration, OAuth social login (GitHub, Google, Facebook and LinkedIn, as configured), password reset, and email verification. These components live in `apps/web/src/components/auth/` and work closely with the server actions in `apps/web/src/app/actions/auth.ts` and the OAuth API routes in `apps/web/src/app/api/oauth/`.

## Architecture

```
Auth Flow
├── Login Page
│   ├── Email/Password form (server action: login)
│   └── SocialLoginButtons
│       ├── Google OAuth → connectProvider → redirect to OAuth URL
│       └── GitHub OAuth → connectProvider → redirect to OAuth URL
│
├── Register Page
│   ├── Email/Password/Username form (server action: register)
│   └── SocialLoginButtons
│
├── Forgot Password Page
│   └── Email form (server action: forgotPassword)
│
├── Reset Password Page
│   └── New password form (server action: resetPassword)
│
└── OAuth Callback Route
    └── /api/oauth/[providerId]/callback → validates state → sets auth cookies
```

Server actions handle all form submissions. OAuth flows redirect the browser to the provider's authorization page, then the callback API route processes the return.

## Components

### SocialLoginButtons

**File:** `apps/web/src/components/auth/social-login.tsx`

| Prop             | Type                                                                                   | Description                                                                  |
| ---------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `providers`      | `OAuthProvider[]`                                                                      | Providers to show, as configured on the API                                  |
| `disabled`       | `boolean` (optional)                                                                   | Blocks the buttons (the register page sets it until the terms box is ticked) |
| `disabledReason` | `string` (optional)                                                                    | Tooltip shown while `disabled`                                               |
| `connect`        | `(provider) => Promise<{ success: boolean; url?: string; error?: string }>` (optional) | Starts the round trip, defaults to `connectProvider`                         |
| `onError`        | `(message: string) => void` (optional)                                                 | Called with the message when `connect` fails                                 |

It renders one button per provider in a two-column grid (one column for a single provider), and nothing when the list is empty:

| Button   | Provider                 | Icon                      |
| -------- | ------------------------ | ------------------------- |
| Google   | `OAuthProvider.GOOGLE`   | Google "G" multicolor SVG |
| GitHub   | `OAuthProvider.GITHUB`   | GitHub octocat SVG        |
| Facebook | `OAuthProvider.FACEBOOK` | Facebook logo SVG         |
| LinkedIn | `OAuthProvider.LINKEDIN` | LinkedIn logo SVG         |

Each button calls `connect` (by default the `connectProvider` server action) with the appropriate `OAuthProvider` enum value. The server action returns a `{ success, url }` response. If successful, the component redirects the browser to the OAuth authorization URL via `window.location.href`.

The component uses `useTransition` to manage the pending state during the server action call, disabling all buttons while a connection is in progress.

```tsx
import { SocialLoginButtons } from '@/components/auth/social-login';

// Used on both login and register pages
<div>
	<form>{/* email/password fields */}</form>
	<div className="divider">or</div>
	<SocialLoginButtons providers={availableSocialProviders} />
</div>;
```

## Implementation Details

### OAuth Flow

The complete OAuth flow works as follows:

1. **Initiation:** User clicks a social login button. `connectProvider(provider)` server action is called.
2. **Server action:** The action calls the backend API, which returns the OAuth authorization URL and a `state` value. The action stores that value in the `oauth_state` cookie for CSRF protection.
3. **Redirect:** The browser is redirected to the provider's authorization page (e.g., `accounts.google.com`).
4. **Callback:** After authorization, the provider redirects back to `/api/oauth/[providerId]/callback`.
5. **Callback route:** The API route handler validates the state cookie against the returned state parameter, then exchanges the authorization code for tokens via the backend API.
6. **Session:** On success, the callback route sets the session cookie (`everworks_auth_token`) and redirects the user to the dashboard, or to a stored destination.

### Server Actions for Auth

The auth server actions in `apps/web/src/app/actions/auth.ts` include:

| Action            | Purpose                       | Validation                                    |
| ----------------- | ----------------------------- | --------------------------------------------- |
| `login`           | Email/password authentication | Zod schema (email, password)                  |
| `register`        | New user registration         | Zod schema (username, email, password, terms) |
| `logout`          | Clear session and redirect    | None                                          |
| `connectProvider` | Initiate OAuth flow           | Provider enum                                 |
| `forgotPassword`  | Send password reset email     | Zod schema (email)                            |
| `resetPassword`   | Set new password with token   | Zod schema (token, password)                  |

All form-based actions use Zod for input validation. On validation failure, they return `{ success: false, error }` with the first validation message. On success, `login` and `register` redirect to the dashboard.

### Cookie Management

Authentication state is stored in HTTP-only cookies:

- `everworks_auth_token` - The session token, encrypted with `COOKIE_SECRET`, or `AUTH_SECRET` when that is empty. In production its name starts with `__Host-`.
- `oauth_state` - Temporary cookie for CSRF protection during OAuth flows.

The OAuth callback route sets the auth cookies with `httpOnly`, `secure` (when the public URL is HTTPS), and `sameSite: 'lax'` flags.

### Error Handling

Auth components display errors using:

- **Field-level errors** - The register and reset-password forms show their own client-side checks beneath the field.
- **Error banner** - A server action's error message appears in a red banner above the form.
- **Console errors** - OAuth connection failures are logged to the console in `SocialLoginButtons`.

### Internationalization

Auth strings live under the `auth` namespace of `next-intl` (`auth.login`, `auth.register`, `auth.forgotPassword`, `auth.resetPassword`, `auth.error` and others). Key namespaces:

- `auth.login.socialLogin.google` / `auth.login.socialLogin.github` - Social button labels
- `auth.login.form.email` / `auth.login.form.password` - Form field labels
- `auth.register.form.name` - Registration-specific fields

## Styling & Theming

The social login buttons use the `Button` component with `variant="secondary"` and `text-sm` sizing. The icon SVGs are sized at `w-4 h-4`.

The buttons are laid out in a `grid grid-cols-2 gap-3` pattern (`grid-cols-1` for a single provider), giving equal width to each provider. The Google icon uses its official brand colors directly in the SVG paths (blue `#4285F4`, green `#34A853`, yellow `#FBBC05`, red `#EA4335`). The GitHub icon uses `fill="currentColor"` to inherit the text color from the button variant.

Auth forms follow the standard form pattern with the `Input` component (default variant) for fields and `Button` for submission.

## Usage Examples

### Login Page with Social Login

```tsx
'use client';

import { SocialLoginButtons } from '@/components/auth/social-login';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { OAuthProvider } from '@/lib/api/enums';

export function LoginPage({ providers }: { providers: OAuthProvider[] }) {
	return (
		<div className="max-w-md mx-auto space-y-6">
			<h1>Sign In</h1>

			<form action={login}>
				<Input variant="form" label="Email" name="email" type="email" />
				<Input variant="form" label="Password" name="password" type="password" />
				<Button type="submit" className="w-full">
					Sign In
				</Button>
			</form>

			<div className="relative">
				<div className="absolute inset-0 flex items-center">
					<span className="w-full border-t" />
				</div>
				<div className="relative flex justify-center text-xs uppercase">
					<span className="bg-white px-2 text-text-muted">Or</span>
				</div>
			</div>

			<SocialLoginButtons providers={providers} />
		</div>
	);
}
```

## Related Components

- [Server Actions Deep Dive](./server-actions-deep-dive.md) - Detailed documentation of all auth server actions
- [Web API Routes](./web-api-routes.md) - OAuth callback routes and authorization endpoint
- [UI Component Library](./ui-component-library.md) - Button and Input components used in auth forms
- [Settings Components](./settings-components.md) - SecuritySettings for password changes post-login
