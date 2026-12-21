---
id: navigation-routing
title: Navigation & Routing
sidebar_label: Navigation & Routing
sidebar_position: 13
---

# Navigation & Routing

The web dashboard uses the Next.js 16 App Router with `next-intl` for locale-aware routing. All pages are nested under a `[locale]` dynamic segment and organized into two route groups: `(auth)` for public authentication pages and `(dashboard)` for protected pages requiring authentication.

## Route Layout Hierarchy

```
src/app/[locale]/
  layout.tsx                      # Root layout (theme script, toaster, i18n provider)
  (auth)/                         # Public route group (no auth required)
    login/page.tsx
    register/page.tsx
    forgot-password/page.tsx
    reset-password/page.tsx
    auth/error/page.tsx
  (dashboard)/                    # Protected route group (auth required)
    layout.tsx                    # Dashboard layout (auth check + sidebar/header shell)
    layout-client.tsx             # Client layout (sidebar, header, footer, help drawer)
    (home)/page.tsx               # Dashboard home
    works/...               # Work management pages
    plugins/...                   # Plugin management pages
    settings/...                  # User settings pages
```

## Root Layout

**File**: `src/app/[locale]/layout.tsx`

The root layout wraps every page in the application. It performs locale validation and sets up global providers and UI elements.

**Responsibilities**:

| Concern | Implementation |
| ----------------- | ------------------------------------------------------------------------------ | ----------- |
| Locale validation | `hasLocale(routing.locales, locale)` -- calls `notFound()` for invalid locales |
| Fonts | None loaded: `globals.css` sets system font stacks in `--font-sans` and `--font-mono` |
| Theme | Injects `themeInitScript` in `<head>` to prevent flash of wrong theme |
| i18n | Wraps children in `NextIntlClientProvider` |
| Toasts | Global `Toaster` from `sonner` positioned top-right with theme-aware styling |
| Page loader | `TopLoader` component for route transition indicators |
| Metadata | Template-based titles: `%s                                                     | {APP_NAME}` |

**Theme Init Script**: The `themeInitScript` runs before React hydrates, reading the theme from `localStorage` and applying the `dark` class to `<html>` immediately to prevent a flash of light theme.

## i18n Configuration

### Routing

**File**: `src/i18n/routing.ts`

```typescript
export const routing = defineRouting({
	locales: LOCALES, // 21 supported locales
	defaultLocale: DEFAULT_LOCALE, // 'en' (configurable via env)
	localePrefix: 'never' // the locale lives in the NEXT_LOCALE cookie, not the URL
});
```

### Navigation Exports

**File**: `src/i18n/navigation.ts`

Exports locale-aware navigation utilities built with `createNavigation(routing)` from `next-intl/navigation` (`src/i18n/navigation-base.ts`). `Link`, `usePathname` and `useRouter` come through the client wrapper `src/i18n/navigation-client.tsx`:

```typescript
export { Link, usePathname, useRouter } from '@/i18n/navigation-client';
export const { redirect, getPathname } = navigationBase;
```

All internal navigation uses these exports instead of the raw `next/link` or `next/navigation` equivalents. With `localePrefix: 'never'`, URLs carry no locale segment (`/works`): the middleware rewrites them to `/<locale>/works` internally, and a legacy `/en/works` link is redirected to `/works`.

### Message Loading

**File**: `src/i18n/request.ts`

Uses `getRequestConfig` to load translation messages with fallback:

1. Loads the requested locale's messages from `messages/{locale}.json`
2. Loads the English messages as a fallback base
3. Deep-merges them so missing translations fall back to English

Custom formats are defined for date/time, numbers, and lists.

## Supported Locales

The application supports 21 locales defined in `src/lib/constants.ts`:

```
en, ar, bg, de, es, fr, he, hi, id, it, ja, ko, nl, pl, pt, ru, th, tr, uk, vi, zh
```

The default locale is configurable via `NEXT_PUBLIC_DEFAULT_LOCALE` environment variable (defaults to `en`).

## Authentication Flow

### Auth Check

**File**: `src/lib/auth/middleware.ts`

The `getAuthFromRequest()` function reads the session token from the cookie:

```typescript
export async function getAuthFromRequest(): Promise<{
	isAuthenticated: boolean;
	user?: JwtPayload;
	isExpired: boolean;
	token?: string;
	isOpaqueToken: boolean;
}>;
```

The token is opaque (`isOpaqueToken` is `true`): it holds no name and no expiry date, and only the API can tell whose it is. `user` is filled only for a cookie of an earlier version that still holds a JWT.

### Dashboard Auth Guard

**File**: `src/app/[locale]/(dashboard)/layout.tsx`

The dashboard layout performs a server-side auth check:

```typescript
const user = await getAuthFromCookie();
if (!user) {
	// Defense in depth: the middleware should have already redirected
	const locale = await getLocale();
	redirect({ href: ROUTES.AUTH_LOGIN, locale });
	return null;
}
```

`getAuthFromCookie()` (from `src/lib/auth/index.ts`) calls `getAuthFromRequest()`, asks the API for the profile of that session, and returns `null` if the user is not authenticated or if the session has ended.

### Login Page Auth Check

The login page's server component checks for existing authentication and redirects to the dashboard if the user is already logged in, preventing authenticated users from seeing the login form.

## Route Constants

**File**: `src/lib/constants.ts`

All routes are centralized in the `ROUTES` constant object.

**Dashboard Routes**:

| Constant                            | Path                    |
| ----------------------------------- | ----------------------- |
| `DASHBOARD`                         | `/`                     |
| `DASHBOARD_WORKS`                   | `/works`                |
| `DASHBOARD_WORKS_NEW`               | `/works/new`            |
| `DASHBOARD_WORK(id)`                | `/works/{id}`           |
| `DASHBOARD_WORK_ITEMS(id)`          | `/works/{id}/items`     |
| `DASHBOARD_WORK_GENERATOR(id)`      | `/works/{id}/generator` |
| `DASHBOARD_WORK_SETTINGS(id)`       | `/works/{id}/settings`  |
| `DASHBOARD_PLUGINS`                 | `/plugins`              |
| `DASHBOARD_PLUGIN_DETAIL(pluginId)` | `/plugins/{pluginId}`   |
| `DASHBOARD_SETTINGS`                | `/settings`             |

**Auth Routes**:

| Constant               | Path               |
| ---------------------- | ------------------ |
| `AUTH_LOGIN`           | `/login`           |
| `AUTH_REGISTER`        | `/register`        |
| `AUTH_FORGOT_PASSWORD` | `/forgot-password` |
| `AUTH_RESET_PASSWORD`  | `/reset-password`  |
| `AUTH_ERROR`           | `/auth/error`      |

**API Routes**:

| Constant                  | Path                              |
| ------------------------- | --------------------------------- |
| `API_AUTH_VERIFY_EMAIL`   | `/api/auth/verify-email`          |
| `API_AUTH_RESET_PASSWORD` | `/api/auth/reset-password`        |
| `API_CHAT`                | `/api/chat`                       |
| `API_OAUTH_CALLBACK`      | `/api/oauth/:providerId/callback` |

**Public Routes**: The `PUBLIC_ROUTES` array defines paths that do not require authentication: the sign-in, registration, error, email confirmation, password, magic-link and resend-verification pages, the Ever ID confirmation pages, organization invitations, email address verification, account deletion, onboarding and the Ever Connect provision page, plus `/about`, `/contact`, `/privacy`, `/terms`, and `/help`.

## Dashboard Client Layout

**File**: `src/app/[locale]/(dashboard)/layout-client.tsx`

The client-side dashboard shell that wraps all protected pages.

**Components Rendered**:

| Component          | Description                                                      |
| ------------------ | ---------------------------------------------------------------- |
| `DashboardSidebar` | Collapsible sidebar with navigation and user menu                |
| `ChatPanel`        | Ever SI AI chat panel, docked beside the page and resizable      |
| `DashboardHeader`  | Top header with notification dropdown, theme toggle, help button |
| `Footer`           | Page footer                                                      |
| `HelpDrawer`       | Slide-out help panel                                             |
| `WhatsNewPanel`    | Product changelog panel                                          |
| `CommandPalette`   | Search and command palette                                       |
| `DashboardToasts`  | Toast notification handler (wrapped in `Suspense`)               |

**Sidebar Persistence**: Keeps the sidebar's collapsed state across sessions in the `sidebar-collapsed` cookie. The chat panel's width (320 to 640 px, never more than half the window) is kept in `localStorage` by `useChatPanelWidth`.

**Keyboard Shortcuts**: Registered via `useKeyboardShortcuts` hook:

| Shortcut       | Action                                         |
| -------------- | ---------------------------------------------- |
| `Ctrl/Cmd + K` | Open the command palette                       |
| `/`            | Open the command palette (outside text fields) |
| `C`            | Navigate to new work page                      |
| `?`            | Open help drawer                               |

## Dashboard Sidebar

**File**: `src/components/dashboard/DashboardSidebar.tsx`

The sidebar provides the primary navigation. The AI chat (Ever SI) is the separate `ChatPanel`: below the `lg` breakpoint an "Ever SI" row after Dashboard toggles it, and from `lg` up a button on the sidebar's edge opens it.

**Navigation Items**:

| Icon             | Label                                           | Route        |
| ---------------- | ----------------------------------------------- | ------------ |
| `Home`           | Dashboard                                       | `/`          |
| `Inbox`          | Inbox                                           | `/inbox`     |
| `Target`         | Missions                                        | `/missions`  |
| `Gauge`          | Goals                                           | `/goals`     |
| `Lightbulb`      | Ideas                                           | `/ideas`     |
| `FolderClosed`   | Works                                           | `/works`     |
| `ListChecks`     | Tasks                                           | `/tasks`     |
| `HumanAgentIcon` | Teams (also lit on `/agents` and `/skills`)     | `/teams`     |
| `Server`         | Fleet (only when the Fleet hub is enabled)      | `/fleet`     |
| `Brain`          | Memory (also lit on `/meetings`)                | `/memory`    |
| `LayoutTemplate` | Templates                                       | `/templates` |
| `Plug`           | Plugins                                         | `/plugins`   |
| `Activity`       | Activity (also lit on `/runs` and `/schedules`) | `/activity`  |
| `Settings`       | Settings                                        | `/settings`  |

**Fixed width**: The sidebar is 240px wide (`w-60`) and has no resize handle. The resizable surface is the chat panel (320 to 640 px, never more than half the window).

**Collapsible**: Can be collapsed to a 64px icon-only rail. When collapsed, navigation items show tooltips on hover via `ConditionalTooltip`.

## Dashboard Header

**File**: `src/components/dashboard/DashboardHeader.tsx`

The top navigation bar provides quick-access controls.

**Elements**:

| Element               | Description                                                                   |
| --------------------- | ----------------------------------------------------------------------------- |
| Menu button           | Shown while the sidebar is closed                                             |
| Work switcher         | `WorkSwitcher`                                                                |
| Search icon           | Opens the command palette; shown only while the sidebar is a drawer or hidden |
| What's new            | `WhatsNewButton` with unread count                                            |
| Notification dropdown | `NotificationDropdown` with unread count badge                                |
| Theme toggle          | `ThemeToggle` component (inline variant)                                      |
| Help button           | Opens the help drawer                                                         |
| App Launcher          | `AppLauncherButton`, only when enabled and placed in the top bar              |

## Server-Side Navigation Helpers

**File**: `src/app/actions/dashboard/navigation.ts`

Six server action redirect helpers that use locale-aware navigation:

| Function                  | Redirects To              |
| ------------------------- | ------------------------- |
| `redirectToWorks`         | `/works`                  |
| `redirectToNewWork`       | `/works/new`              |
| `redirectToDashboard`     | `/`                       |
| `redirectToSettings`      | `/settings`               |
| `redirectToAnalytics`     | `/analytics`              |
| `redirectToNotifications` | `/settings/notifications` |

Each function calls `getLocale()` to determine the current locale and uses `redirect({ locale, href })` from `@/i18n/navigation`.

## Redirect Handling

**File**: `src/lib/auth/redirect.ts`

After authentication, the system checks for a stored redirect URL:

1. Reads the `redirect_url` cookie (`__Host-redirect_url` on HTTPS) via `getRedirectCookie()`
2. Validates the URL with `isValidRedirectUrl()`, then accepts only a relative path or a host in `ALLOWED_REDIRECT_URLS`
3. If valid, appends the session token to the URL for cross-domain auth
4. Clears the redirect cookie after use

The `ALLOWED_REDIRECT_URLS` environment variable defines which hostnames are permitted for redirects (defaults to `localhost,127.0.0.1`).

## URL Utilities

**File**: `src/lib/constants.ts`

| Function                         | Description                                         |
| -------------------------------- | --------------------------------------------------- |
| `routeWithParams(route, params)` | Replaces `:paramName` placeholders in route strings |
| `withAppUrl(route)`              | Prepends the `WEB_URL` base to create a full URL    |
