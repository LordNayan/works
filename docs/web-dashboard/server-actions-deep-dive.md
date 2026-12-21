---
id: server-actions-deep-dive
title: Server Actions Deep Dive
sidebar_label: Server Actions
sidebar_position: 29
---

# Server Actions Deep Dive

## Overview

Server actions are the primary data mutation layer in the Ever Works web application. They run server-side via Next.js's `'use server'` directive and are called directly from client components using `useTransition` or form actions. Most server actions live in `apps/web/src/app/actions/` (a few sit next to their feature, such as `components/goals/actions.ts`) and proxy requests to the NestJS backend API. They handle authentication token management, input validation (via Zod), error normalization, and cookie/redirect operations.

## Architecture

```
apps/web/src/app/actions/
├── auth.ts                    # Authentication actions
├── api-keys.ts                # API key management
├── email-verification.ts      # Email verification (currently empty)
├── notifications.ts           # Notification management
├── plugins.ts                 # Plugin management
├── settings.ts                # User settings
├── validation.ts              # Shared validation rules
│
└── dashboard/
    ├── index.ts               # Barrel re-exports
    ├── works.ts         # Work CRUD + advanced operations
    ├── generator.ts           # AI generation actions
    ├── generator-form.ts      # Generator form schema
    ├── items.ts               # Item CRUD
    ├── comparisons.ts         # Comparison management
    ├── deploy.ts              # Deployment actions
    ├── work-schedule.ts  # Schedule management
    ├── members.ts             # Work member management
    ├── navigation.ts          # Redirect helpers
    ├── oauth.ts               # OAuth connection management
    ├── organizations.ts       # Git provider organizations
    └── taxonomy.ts            # Category/tag/collection management
```

Most actions follow a consistent pattern: validate input, call the backend API, handle errors, and return a typed result object.

## Components

### Auth Actions

**File:** `apps/web/src/app/actions/auth.ts`

| Action            | Parameters                          | Returns                                                     | Description                                         |
| ----------------- | ----------------------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| `login`           | `identifier, password, redirectUrl` | Redirect or `{ success: false, error }`                     | Email/password login with Zod validation            |
| `register`        | `username, email, password, terms`  | Redirect or `{ success: false, error }`                     | New user registration                               |
| `logout`          | None                                | Redirect                                                    | Clears the session cookie and redirects to `/login` |
| `connectProvider` | `providerId: OAuthProvider`         | `{ success, url?, error? }`                                 | Initiates OAuth flow, returns authorization URL     |
| `forgotPassword`  | `email`                             | `{ success, message?, error? }`                             | Sends password reset email                          |
| `resetPassword`   | `token, newPassword`                | Redirect or `{ success: false, error, reason, linkIsDead }` | Sets new password using reset token                 |

**Login flow:**

1. Parse input with a Zod schema (`loginSchema`).
2. On validation failure, return the first validation error message.
3. Call `authAPI.login({ email, password })`.
4. On success, set the session cookie (`setAuthCookies`).
5. Redirect to `redirectUrl` when it is a safe target, otherwise to the user's default workspace (`/` or `/org/<slug>/dashboard`).

**Register flow:**

1. Parse input with `registerSchema` (username at least 3 chars after trimming, email, password 8+ chars, at least one accepted terms document).
2. Call `authAPI.register(...)`.
3. On success, set the session cookie and redirect to `/?newUser=true` (or the stored redirect target).

**OAuth flow (connectProvider):**

1. Call backend to generate OAuth authorization URL with state parameter.
2. Set `oauth_state` cookie for CSRF protection.
3. Return the URL for the client to redirect to.

```tsx
// Client component usage
'use client';
import { login } from '@/app/actions/auth';

function LoginForm() {
	const [error, setError] = useState(null);

	async function handleSubmit(formData: FormData) {
		const result = await login(String(formData.get('email')), String(formData.get('password')), null);
		if (result && !result.success) setError(result.error);
		// On success, login redirects automatically
	}

	return <form action={handleSubmit}>{/* fields */}</form>;
}
```

### Work Actions

**File:** `apps/web/src/app/actions/dashboard/works.ts`

This is the largest action file, covering all work operations:

| Action                       | Description                                                       |
| ---------------------------- | ----------------------------------------------------------------- |
| `createWork`                 | Create a new work with name, type, and optional repository config |
| `createWorkWithAI`           | Create a work with AI-assisted content generation                 |
| `updateWork`                 | Update work metadata (name, description, etc.)                    |
| `deleteWork`                 | Delete a work and its associated repositories                     |
| `getWorks`                   | Fetch all works for the current user                              |
| `syncWorkData`               | Trigger a sync with the source repository                         |
| `analyzeRepository`          | Analyze a URL to detect format and content structure              |
| `analyzeForLinking`          | Check if a repository has existing Ever Works structure           |
| `importWork`                 | Import a work from an external source                             |
| `getUserRepositories`        | List repositories from the user's git provider                    |
| `updateWorkSchedule`         | Configure automated generation schedule                           |
| `getRepositoryVisibility`    | Check if a repository is public or private                        |
| `toggleRepositoryVisibility` | Toggle repository public/private state                            |
| `getAdvancedPrompts`         | Fetch custom AI prompts for a work                                |
| `updateAdvancedPrompts`      | Update custom AI prompts                                          |
| `getWebsiteSettings`         | Fetch website settings (header, homepage, footer, menus)          |
| `updateWebsiteSettings`      | Update website settings (header, homepage, footer, menus)         |
| `updateCommunityPrSettings`  | Update community PR settings for a work                           |
| `fetchWorkGenerationHistory` | Get the generation history log                                    |

**Example: createWorkWithAI**

```typescript
'use server';

export async function createWorkWithAI(request: AIWorkOptions) {
	const user = await getAuthFromCookie();
	if (!user) {
		redirect(ROUTES.AUTH_LOGIN);
	}

	// Validate prompt, name, slug, gitProvider and workKind with Zod, then build workData
	const { work } = await workAPI.create(workValidation.data);

	await itemsGeneratorAPI.generate(work.id, {
		name: validation.data.name,
		prompt: generationPrompt,
		providers: request.providers || undefined
	});

	return { success: true, work, message: t('aiGenerationStarted'), isGenerating: true };
}
```

### Generator Actions

**File:** `apps/web/src/app/actions/dashboard/generator.ts`

| Action               | Description                                                 |
| -------------------- | ----------------------------------------------------------- |
| `generateItems`      | Start AI generation for a work with sanitized plugin config |
| `updateItems`        | Start an update generation run for existing items           |
| `regenerateMarkdown` | Regenerate markdown output from existing items              |

**generateItems** is notable for its `sanitizePluginConfig` step: it trims URL arrays, sanitizes other string arrays, and strips control characters from string values and nested objects in the plugin configuration before sending it to the API.

```tsx
// Client component usage
startTransition(async () => {
	const result = await generateItems(work.id, {
		name: work.name,
		prompt,
		providers: selectedProviders
	});

	if (result.success) {
		toast.success('Generation started');
	} else {
		toast.error(result.error);
	}
});
```

### Notification Actions

**File:** `apps/web/src/app/actions/notifications.ts`

| Action                       | Description                            |
| ---------------------------- | -------------------------------------- |
| `getNotifications`           | Fetch paginated notifications          |
| `getUnreadNotificationCount` | Get the number of unread notifications |
| `markNotificationAsRead`     | Mark a single notification as read     |
| `markAllNotificationsAsRead` | Mark all notifications as read         |
| `dismissNotification`        | Remove a notification                  |

These actions are consumed by `NotificationDropdown` in the dashboard header.

### Plugin Actions

**File:** `apps/web/src/app/actions/plugins.ts`

| Action                 | Description                        |
| ---------------------- | ---------------------------------- |
| `updatePluginSettings` | Save plugin configuration settings |
| `enablePlugin`         | Enable a plugin                    |
| `disablePlugin`        | Disable a plugin                   |

### OAuth Actions

**File:** `apps/web/src/app/actions/dashboard/oauth.ts`

| Action                    | Description                                            |
| ------------------------- | ------------------------------------------------------ |
| `connectOAuthProvider`    | Initiate OAuth connection for a git provider or plugin |
| `disconnectOAuthProvider` | Remove an OAuth connection                             |

Used by both `GitProviderConnections` and `PluginOAuthConnection` settings components.

### Settings Actions

**File:** `apps/web/src/app/actions/settings.ts`

| Action           | Description                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `updateProfile`  | Update username                                                                                |
| `updatePassword` | Change password                                                                                |
| `deleteAccount`  | Deprecated, returns an error. The Danger Zone calls `deleteMyAccount` in `account-deletion.ts` |

### API Key Actions

**File:** `apps/web/src/app/actions/api-keys.ts`

| Action         | Description                                            |
| -------------- | ------------------------------------------------------ |
| `createApiKey` | Create a new API key with name and optional expiration |
| `revokeApiKey` | Revoke an existing API key                             |

## Implementation Details

### Common Pattern

Most server actions follow this structure:

```typescript
'use server';

import { getAuthFromCookie } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';

export async function someAction(params: SomeInput) {
	// 1. Authenticate
	const user = await getAuthFromCookie();
	if (!user) {
		redirect(ROUTES.AUTH_LOGIN);
	}

	// 2. Validate (optional, for form inputs)
	const parsed = SomeSchema.safeParse(params);
	if (!parsed.success) {
		return { success: false, error: parsed.error.issues[0].message };
	}

	// 3. Call backend API (serverFetch adds the session token)
	try {
		const result = await backendAPI.someMethod(parsed.data);

		// 4. Revalidate cached data
		revalidatePath('/dashboard');

		return { success: true, data: result };
	} catch (error) {
		return { success: false, error: 'Operation failed' };
	}
}
```

### Authentication

Every action that requires authentication calls `getAuthFromCookie()` to get the current user. It reads the session token from the cookie and asks the NestJS backend API who it belongs to.

### Input Validation with Zod

Form-based actions use Zod schemas for validation:

```typescript
const loginSchema = z.object({
	email: z.string().min(1, t('email.required')),
	password: z.string().min(1, t('password.required'))
});

const registerSchema = z.object({
	username: z.string().trim().min(VALIDATION_RULES.USERNAME_MIN_LENGTH),
	email: z.string().email(t('email.invalid')),
	password: z.string().min(PASSWORD_RULES.MIN_LENGTH, t('password.minLength', { length: 8 })),
	terms: z.array(termsClaimSchema).min(1, t('terms.required'))
});
```

On a validation failure the action returns the first issue's message as `error`, which the client component displays.

### Error Normalization

Backend API errors are caught and normalized into a consistent `{ success: false, error: string }` shape. This prevents backend implementation details from leaking to the client.

### Cache Revalidation

After successful mutations, actions call `revalidatePath()` to invalidate Next.js's data cache for the affected pages. This ensures that server components re-fetch fresh data on the next render.

### Cookie Management

Auth actions (`login`, `register`, `logout`) manage the HTTP-only session cookie through `lib/auth/cookies.ts`:

- `setAuthCookies(access_token)` stores the encrypted token in `everworks_auth_token` (`__Host-everworks_auth_token` on HTTPS)
- `removeAuthAccessCookies()` on logout

### Redirect Handling

Actions that change authentication state use `redirect()` from `@/i18n/navigation`:

- `login` redirects to the safe `redirectUrl` or the default workspace, and `register` to `/?newUser=true`, on success.
- `logout` redirects to `/login`.
- `deleteAccount` is deprecated and returns an error. Its successor `deleteMyAccount` removes the session cookie and returns a result without redirecting.

## Styling & Theming

Server actions have no visual component. They are consumed by client components that handle all styling. The consistent return type pattern (`{ success, data?, error? }`) enables client components to show toast notifications and inline errors using the project's standard patterns.

## Usage Examples

### Form Submit with Validation Errors

```tsx
'use client';

import { useState, useTransition } from 'react';
import { register } from '@/app/actions/auth';

export function RegisterForm({ terms }) {
	const [error, setError] = useState<string | null>(null);
	const [isPending, startTransition] = useTransition();

	const handleSubmit = (name: string, email: string, password: string) => {
		startTransition(async () => {
			const response = await register(name, email, password, terms);
			if (response && !response.success) setError(response.error);
			// On success, register redirects automatically
		});
	};

	return (
		<form>
			{/* Full name, Email address and Password fields call handleSubmit */}
			{error && <p className="text-danger">{error}</p>}
			<Button type="submit" loading={isPending}>
				Create account
			</Button>
		</form>
	);
}
```

### Transition-based Action Call

```tsx
'use client';

import { useTransition } from 'react';
import { deleteWork } from '@/app/actions/dashboard/works';
import { toast } from 'sonner';

export function DeleteWorkButton({ workId }) {
	const [isPending, startTransition] = useTransition();

	const handleDelete = () => {
		startTransition(async () => {
			const result = await deleteWork(workId);
			if (result.success) {
				toast.success('Work deleted');
			} else {
				toast.error(result.error || 'Failed to delete');
			}
		});
	};

	return (
		<Button variant="danger" onClick={handleDelete} loading={isPending}>
			Delete Work
		</Button>
	);
}
```

## Related Components

- [Auth Components](./auth-components.md) - Consumes auth actions (login, register, connectProvider)
- [Settings Components](./settings-components.md) - Consumes settings, plugin, API key, and OAuth actions
- [Work Detail Components](./work-detail-components.md) - Consumes work and generator actions
- [Import Flow Components](./import-flow-components.md) - Consumes analyzeRepository, importWork actions
- [Web API Routes](./web-api-routes.md) - API routes that complement server actions for streaming and OAuth callbacks
