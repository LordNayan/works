---
id: settings-components
title: Settings Components
sidebar_label: Settings Components
sidebar_position: 24
---

# Settings Components

## Overview

The settings components provide the user account management interface in the Ever Works dashboard. They cover profile editing, security/password management, API key lifecycle, git provider connections, plugin configuration, and account deletion. All components live in `apps/web/src/components/settings/` and are client components. Most use `useTransition` for server action calls and `sonner` for toast feedback.

## Architecture

```
Settings layout (SettingsLayoutClient, app/[locale]/(dashboard)/settings/settings-layout-client.tsx)
├── Navigation sidebar, in groups
│   ├── Account: Profile, Preferences, Notifications, App Launcher, Security, API Keys, Data
│   ├── Organization: Organization, Billing, Usage & Credits
│   ├── Ever Works: Work Agent, Repositories, GitHub App, Fleet, Job Runtime,
│   │   Environments, Connections, Agent Plugins, Digest, Ever Platform
│   ├── Integrations: Channels, Email Addresses, Webhooks, Ever Gauzy
│   ├── Plugins: one link per plugin category (/settings/plugins/[category])
│   └── Danger Zone
│
├── ProfileSettings (/settings)
│   ├── Username edit
│   ├── Email display (read-only)
│   └── Email verification banner
│
├── SecuritySettings (/settings/security)
│   └── Password change form
│
├── ApiKeysSettings (/settings/api-keys)
│   ├── Keys table
│   ├── Create dialog
│   └── Revoke confirmation dialog
│
├── PluginSettingsInline (/settings/plugins/[category])
│   ├── CollapsibleCard with plugin metadata
│   ├── PluginOAuthConnection
│   └── Dynamic settings form (usePluginSettings)
│
└── DangerZone (/settings/danger)
    ├── Export data (disabled)
    └── Delete account with confirmation
```

App Launcher, Fleet and Ever Platform are hidden when that feature is off for the deployment.

## Components

### ProfileSettings

**File:** `apps/web/src/components/settings/ProfileSettings.tsx`

| Prop       | Type                                                                                                                                                                     | Description                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `user`     | `{ id: string; username: string; email: string; emailVerified?: boolean; committerName?: string \| null; committerEmail?: string \| null; emailBudgetAlerts?: boolean }` | Current user profile data                      |
| `timezone` | `string \| null` (optional)                                                                                                                                              | Profile time zone, `null` when never set (UTC) |

Renders these sections:

1. **Username field** - An editable `Input` with a save button. Calls the `updateProfile` server action on save. The client only checks that it is not empty; the server action requires at least 3 characters.
2. **Email section** - Displays the email as read-only text. If `emailVerified` is `false`, shows a warning banner with a "Resend" button that calls `resendVerificationEmail`.
3. **Git Committer, Budget alert emails and Time zone** - The first two save with the profile; the time zone control saves on its own.

```tsx
<ProfileSettings
	user={{
		id: 'user-1',
		username: 'janedoe',
		email: 'jane@example.com',
		emailVerified: true
	}}
/>
```

### SecuritySettings

**File:** `apps/web/src/components/settings/SecuritySettings.tsx`

| Prop     | Type                                              | Description                                          |
| -------- | ------------------------------------------------- | ---------------------------------------------------- |
| `user`   | `{ id: string; username: string; email: string }` | Current user                                         |
| `everId` | `ConnectedIdentitiesCardProps` (optional)         | Data for the Connected identities card, when present |

Renders a password change form with three fields:

- **Current password** - Required.
- **New password** - Minimum 8 characters, validated client-side.
- **Confirm password** - Must match new password.

One "Show passwords" checkbox shows or hides all three fields. The form calls the `updatePassword` server action. Validation errors are shown as toast notifications.

```tsx
<SecuritySettings user={user} />
```

### ApiKeysSettings

**File:** `apps/web/src/components/settings/ApiKeysSettings.tsx`

| Prop          | Type               | Description               |
| ------------- | ------------------ | ------------------------- |
| `initialKeys` | `ApiKeyListItem[]` | List of existing API keys |

Lists, creates and revokes API keys:

**Keys table** displays columns: Name, Key (prefix only, e.g., `ew_live_1a2b...`), Created date, Last Used date, Expires date, and a revoke (trash) action button. Columns are hidden in narrow layouts with container queries (`hidden @sm/main:table-cell` / `hidden @lg/main:table-cell`).

**Create dialog** contains:

- A name input (max 100 characters).
- An expiration dropdown with options: Never, 30 days, 90 days, 1 year.
- On successful creation, transitions to a "key created" view showing the full key with a copy button and a warning that the key will not be shown again.

**Revoke dialog** is a confirmation dialog showing the key name and a danger-styled confirm button.

Server actions used: `createApiKey`, `revokeApiKey`.

The expiration options are defined as a constant:

```typescript
const EXPIRATION_OPTIONS = [
	{ value: '', label: 'Never' },
	{ value: '30', label: '30 days' },
	{ value: '90', label: '90 days' },
	{ value: '365', label: '1 year' }
] as const;
```

```tsx
<ApiKeysSettings initialKeys={existingKeys} />
```

### GitProviderConnections

**File:** `apps/web/src/components/settings/GitProviderConnections.tsx`

| Prop         | Type                                                                | Description                                                      |
| ------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `user`       | `{ id: string; email: string; username?: string; avatar?: string }` | Current user (its avatar is the fallback for connected accounts) |
| `providers`  | `ProviderWithConnection[]`                                          | Each provider with its connection info and organizations         |
| `returnPath` | `string` (optional)                                                 | OAuth return path, defaults to the current page                  |

Renders a card for each provider in `providers`, with branding for GitHub, GitLab and Bitbucket. Each card shows:

- The provider's brand icon and name with brand-colored accent.
- Connection status: connected (green) with the username, email and organizations, or disconnected (muted).
- Action buttons: "Connect {provider}" when disconnected, "Reconnect" and "Disconnect" when connected.

Brand colors: GitHub `#24292e` (white in dark mode), GitLab `#FC6D26`, Bitbucket `#0052CC` (`#4C9AFF` in dark mode).

Server actions used: `connectOAuthProvider` (returns an OAuth URL for redirect), `disconnectOAuthProvider`.

No settings page renders this component at present, and the settings navigation has no Git Providers tab.

```tsx
<GitProviderConnections user={user} providers={providers} />
```

### PluginSettingsInline

**File:** `apps/web/src/components/settings/PluginSettingsInline.tsx`

| Prop               | Type                                        | Description                                                                        |
| ------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `plugin`           | `UserPlugin`                                | Plugin metadata and its current settings (id, name, version, capabilities, schema) |
| `oauthConnection`  | `OAuthConnectionInfo \| null` (optional)    | OAuth connection for this plugin if applicable                                     |
| `deviceAuthStatus` | `PluginDeviceAuthStatus \| null` (optional) | Device sign-in status for a `device-auth` plugin                                   |
| `defaultExpanded`  | `boolean` (optional)                        | Opens the card on first render, defaults to `false`                                |

Wraps each plugin in a `CollapsibleCard` showing:

- **Header:** Plugin icon (or fallback), name, version badge, capability badges (e.g., "chat", "embeddings", "image-generation").
- **OAuth section:** If the plugin has OAuth capabilities, renders `PluginOAuthConnection`.
- **Settings form:** Dynamic form fields generated from the plugin's JSON Schema settings definition using the `usePluginSettings` hook. Supports text inputs, number inputs, selects, toggles, and secret fields (shown as password inputs with `x-secret` schema extension).

The `usePluginSettings` hook handles validation, change tracking, and sanitization before calling the `updatePluginSettings` server action.

```tsx
<PluginSettingsInline plugin={openaiPlugin} oauthConnection={null} />
```

### PluginOAuthConnection

**File:** `apps/web/src/components/settings/PluginOAuthConnection.tsx`

| Prop              | Type                                                       | Description                                     |
| ----------------- | ---------------------------------------------------------- | ----------------------------------------------- |
| `pluginId`        | `string`                                                   | The plugin's unique identifier                  |
| `pluginName`      | `string`                                                   | Name used in the texts and confirmation         |
| `connection`      | `OAuthConnectionInfo \| GitProviderConnectionInfo \| null` | Current connection state                        |
| `returnPath`      | `string` (optional)                                        | OAuth return path, defaults to current page     |
| `allowDisconnect` | `boolean` (optional)                                       | Shows the Disconnect button, defaults to `true` |

Displays the OAuth connection status for a plugin with two possible states:

1. **Not connected** - Shows a "Connect" button.
2. **Connected** - Shows a green status indicator with the username and email, and "Reconnect" / "Disconnect" buttons. "Disconnect" is hidden when `allowDisconnect` is false or the connection came from social sign-in.

Server actions used: `connectOAuthProvider`, `disconnectOAuthProvider`.

### SettingsNavItem

**File:** `apps/web/src/components/settings/SettingsNavItem.tsx`

| Prop          | Type                                    | Description                                         |
| ------------- | --------------------------------------- | --------------------------------------------------- |
| `label`       | `string`                                | Display text for the nav item                       |
| `icon`        | `ComponentType<{ className?: string }>` | Icon component to show before the label             |
| `href`        | `string` (optional)                     | Link destination (renders as a locale-aware `Link`) |
| `isActive`    | `boolean` (optional)                    | Whether this item is currently active               |
| `isExpanded`  | `boolean` (optional)                    | Whether the child items are shown                   |
| `hasChildren` | `boolean` (optional)                    | Renders the item as an expandable section           |
| `onToggle`    | `() => void` (optional)                 | Click handler for the toggle button                 |
| `children`    | `ReactNode` (optional)                  | Child nav items                                     |
| `indicator`   | `ReactNode` (optional)                  | Right-side slot (e.g., badge, count)                |

A flexible navigation item component that supports:

- **Simple links** - When `href` is provided, renders as a `Link`.
- **Expandable sections** - When `hasChildren` is true, renders a button that calls `onToggle`, shows the children while `isExpanded` is true, and swaps a right chevron for a down chevron.
- **Active state** - Highlighted with the `bg-surface-secondary` background when `isActive`.
- **Indicator slot** - Arbitrary content on the right side (useful for count badges).

The settings sidebar does not use this component: `SettingsLayoutClient` renders its own links.

```tsx
<SettingsNavItem label="Plugins" icon={Puzzle} hasChildren isExpanded={open} onToggle={() => setOpen(!open)}>
	<SettingsNavItem label="AI Providers" icon={Brain} href="/settings/plugins/ai-provider" />
	<SettingsNavItem label="Search" icon={Search} href="/settings/plugins/search" />
</SettingsNavItem>
```

### DangerZone

**File:** `apps/web/src/components/settings/DangerZone.tsx`

| Prop   | Type                            | Description                                           |
| ------ | ------------------------------- | ----------------------------------------------------- |
| `user` | `{ id: string; email: string }` | The user; its email is used for deletion confirmation |

Renders two sections:

1. **Export Data** - A button (currently disabled) for future data export functionality.
2. **Delete Account** - A danger-styled button that opens an inline confirmation panel. The user must type their email address to confirm deletion. The typed email is compared case-insensitively to `user.email`. On confirmation, calls the `deleteMyAccount` server action, then a full page load opens the login page with `?accountDeleted=1`.

```tsx
<DangerZone user={{ id: 'user-1', email: 'jane@example.com' }} />
```

## Implementation Details

### Server Action Pattern

Most settings components follow the same pattern for server action calls:

1. `useTransition` wraps the async server action call so React can show pending UI.
2. On success, local state is updated (e.g., the new key is added to the list) and a toast notification is shown.
3. On failure, an error toast is shown and local state is left unchanged.

### Plugin Settings Form Generation

The settings form is generated from a plugin's JSON Schema: `usePluginSettings` returns the visible properties and `PluginSettingsField` renders each one.

1. The schema's `properties` object defines each field.
2. `x-widget` extensions select a special widget (for example `textarea` or `model-select`); otherwise the field's type and `enum` decide the input.
3. `x-secret` marks fields that should be masked.
4. `x-envVar` indicates the field can be set via environment variable.
5. Required fields are determined from the schema's `required` array.

On save, settings are sanitized before being sent to the server: values that still hold the secret mask are dropped, `undefined` becomes `null`, and at work scope an empty string becomes `null`.

### Email Verification Flow

In `ProfileSettings`, if the email is not verified:

1. A warning banner ("Email not verified") is displayed.
2. Clicking "Resend" calls `resendVerificationEmail`.
3. The verification link in the email hits `/api/auth/verify-email` which confirms the email on the backend.

## Styling & Theming

Settings components use consistent patterns:

| Pattern                | Classes                                                   |
| ---------------------- | --------------------------------------------------------- |
| Section heading        | `text-xl font-semibold text-text dark:text-text-dark`     |
| Section description    | `text-text-muted dark:text-text-muted-dark text-sm`       |
| Card/section container | `border border-border dark:border-border-dark rounded-lg` |
| Table header           | `bg-surface-secondary dark:bg-surface-secondary-dark`     |
| Danger elements        | `text-danger`, `border-danger/25`, `variant="danger"`     |
| Success indicator      | `text-success` with green dot                             |

The `DangerZone` delete section uses `border-danger/25` (`border-danger/20` in dark mode) for its container border and a `text-danger` title, making it visually distinct as a destructive action area.

## Usage Examples

### Complete Settings Page

```tsx
import { ProfileSettings } from '@/components/settings/ProfileSettings';
import { SecuritySettings } from '@/components/settings/SecuritySettings';
import { ApiKeysSettings } from '@/components/settings/ApiKeysSettings';
import { GitProviderConnections } from '@/components/settings/GitProviderConnections';
import { DangerZone } from '@/components/settings/DangerZone';

export function SettingsPage({ user, apiKeys, providers }) {
	return (
		<div className="max-w-3xl mx-auto space-y-12">
			<ProfileSettings user={user} />
			<SecuritySettings user={user} />
			<ApiKeysSettings initialKeys={apiKeys} />
			<GitProviderConnections user={user} providers={providers} />
			<DangerZone user={user} />
		</div>
	);
}
```

## Related Components

- [UI Component Library](./ui-component-library.md) - Button, Input, Dialog, CollapsibleCard used throughout
- [Web Hooks Reference](./web-hooks-reference.md) - usePluginSettings, usePluginToggle hooks
- [Server Actions Deep Dive](./server-actions-deep-dive.md) - All settings-related server actions
- [Auth Components](./auth-components.md) - OAuth flow shared with git provider connections
