---
id: overview
title: Web Dashboard Overview
sidebar_label: Overview
sidebar_position: 1
---

# Web Dashboard Overview

The Ever Works web dashboard is a Next.js 16 application that serves as the primary user interface for managing works, plugins, and account settings. It uses the App Router with React 19, Tailwind CSS 4, and `next-intl` for internationalization.

## Application Structure

The dashboard source lives in `apps/web/src/` with the following top-level layout:

```
apps/web/src/
  app/            # Next.js App Router pages
  components/     # React components organized by feature area
  content/        # Help centre manual (help/manual.json)
  i18n/           # Internationalization configuration (next-intl)
  lib/            # API utilities, hooks, constants, auth helpers
  proxy.ts        # Middleware: locale detection, auth gating, routing
  instrumentation.ts # Boot hook: fails startup when the cookie secret is missing or short
  global.ts       # Global type augmentations
```

## Page Routes

Pages are located under `app/[locale]/` and are organized into two route groups:

### Authentication Pages (`(auth)`)

| Route                             | Purpose                                                  |
| --------------------------------- | -------------------------------------------------------- |
| `/login`                          | User login                                               |
| `/register`                       | User registration                                        |
| `/forgot-password`                | Password reset request                                   |
| `/reset-password`                 | Password reset form                                      |
| `/auth/error`                     | Authentication error display                             |
| `/login/magic-link`               | Magic-link sign-in landing                               |
| `/resend-verification`            | Resend the verification email                            |
| `/auth/ever-id/create-account`    | Create an account after a first Ever ID sign-in          |
| `/auth/ever-id/account-exists`    | An account already uses the Ever ID email: sign in to it |
| `/delete-account`                 | Request account deletion by email link                   |
| `/delete-account/confirm`         | Confirm account deletion from the email link             |
| `/ever-connect/provision`         | Create your company from a request sent by Ever          |
| `/ever-connect/provision/confirm` | Confirm the company (requires sign-in)                   |

### Dashboard Pages (`(dashboard)`)

| Route                                      | Purpose                                                  |
| ------------------------------------------ | -------------------------------------------------------- |
| `/`                                        | Home dashboard with stats overview                       |
| `/works`                                   | List of user works                                       |
| `/works/new`                               | Create a new work (AI, manual or import)                 |
| `/works/new/campaign`                      | Start a campaign (campaign Work, goal, agents and tasks) |
| `/works/[id]`                              | Work overview                                            |
| `/works/[id]/activity`                     | Work activity feed                                       |
| `/works/[id]/items`                        | Browse and manage items                                  |
| `/works/[id]/tasks`                        | Tasks for this work                                      |
| `/works/[id]/pull-requests`                | Open pull requests across the work's repositories        |
| `/works/[id]/kb`                           | Knowledge Base workbench                                 |
| `/works/[id]/kb/[...path]`                 | One Knowledge Base document                              |
| `/works/[id]/kb/embed/[...path]`           | Embedded view of one Knowledge Base document             |
| `/works/[id]/kb/review`                    | Knowledge Base review queue                              |
| `/works/[id]/agents/new`                   | New agent for this work                                  |
| `/works/[id]/generator`                    | Run AI generation                                        |
| `/works/[id]/generator/schedule`           | Configure automated schedules                            |
| `/works/[id]/upstream`                     | Upstream sync (App Works with a fork or private copy)    |
| `/works/[id]/builds`                       | Container image builds (App Works)                       |
| `/works/[id]/deploy`                       | Deploy the work website                                  |
| `/works/[id]/members`                      | Redirects to `/works/[id]/settings/members`              |
| `/works/[id]/settings`                     | Work settings                                            |
| `/works/[id]/settings/members`             | Manage team members                                      |
| `/works/[id]/settings/budgets-usage`       | Work budgets and usage                                   |
| `/works/[id]/settings/app-spec`            | App spec (App Works)                                     |
| `/works/[id]/plugins`                      | Per-work plugin configuration                            |
| `/works/[id]/generator/comparisons`        | Item comparison pages                                    |
| `/works/[id]/generator/comparisons/[slug]` | One comparison                                           |
| `/works/[id]/generator/history`            | Generation run history                                   |
| `/plugins`                                 | Global plugin marketplace                                |
| `/plugins/[pluginId]`                      | Plugin detail and configuration                          |
| `/settings`                                | Profile settings                                         |
| `/settings/preferences`                    | Theme, App Launcher position and language                |
| `/settings/organization`                   | The Organization's shared context                        |
| `/settings/security`                       | Security and password                                    |
| `/settings/security/connect-ever-id`       | Confirm connecting Ever ID to this account               |
| `/settings/api-keys`                       | API keys for external access                             |
| `/settings/data`                           | Export and import account data                           |
| `/settings/github-app`                     | GitHub App installations                                 |
| `/settings/work-agent`                     | Work Agent settings                                      |
| `/settings/fleet`                          | Machines enrolled to run work                            |
| `/settings/job-runtime`                    | Job runtime provider                                     |
| `/settings/environments`                   | Runtime environments for agents                          |
| `/settings/billing`                        | Plan, credits, payment method and invoices               |
| `/settings/billing/payment-method`         | Payment method                                           |
| `/settings/usage`                          | Usage & Credits                                          |
| `/settings/digest`                         | Scheduled activity briefings                             |
| `/settings/notifications`                  | Notification preferences                                 |
| `/settings/app-launcher`                   | App Launcher apps                                        |
| `/settings/integrations/channels`          | Notification channels                                    |
| `/settings/integrations/emails`            | Email addresses                                          |
| `/settings/integrations/webhooks`          | Outbound webhooks and their deliveries                   |
| `/settings/integrations/ever-gauzy`        | Ever Gauzy connection                                    |
| `/settings/connections`                    | External MCP servers for agents                          |
| `/settings/repositories`                   | Repository registry for agents                           |
| `/settings/agent-plugins`                  | Agent Plugins packages                                   |
| `/settings/ever-platform`                  | Ever Platform connection and licence                     |
| `/settings/admin/ever-id`                  | Ever ID administration (platform administrators only)    |
| `/settings/danger`                         | Danger zone (account deletion)                           |
| `/settings/plugins`                        | Redirects to `/settings/plugins/ai-provider`             |
| `/settings/plugins/[category]`             | Plugin settings by category                              |

## Middleware and Proxy

The file `proxy.ts` (exported as the default middleware) handles these responsibilities:

1. **Locale detection** -- delegates to `next-intl/middleware`. With `localePrefix: 'never'` the locale lives in the `NEXT_LOCALE` cookie, and a legacy `/<locale>/...` URL is redirected to the unprefixed path.
2. **Public route allowlisting** -- authentication pages and static assets pass through without auth checks.
3. **Authentication gating** -- all dashboard routes check for a valid auth cookie. Unauthenticated users are redirected to `/login`; only a Blueprint hand-off to `/new` or `/works/new` adds a `redirect_uri` search parameter so sign-in returns to it.
4. **Workspace scope** -- strips an `/org/<slug>` prefix for the internal route match, and sends a signed-in visit to `/` or `/dashboard` from outside the app into the workspace the person last picked.
5. **Security headers** -- sets the Content-Security-Policy and the other baseline security headers on every response.

The middleware matcher excludes API routes, static files (except `.md` Knowledge Base document routes), and Next.js internals:

```
matcher: '/((?!api|trpc|_next|_vercel|.*\\.(?!md$)[^/]*$).*)'
```

## Connecting to the API

The dashboard communicates with the NestJS backend via server-side API calls. The API URL is resolved from the `API_URL` environment variable (defaults to `http://localhost:3100`) and automatically appends `/api` if not already present.

API client utilities live in `lib/api/` and use cookies-based authentication. The auth cookie is encrypted using `COOKIE_SECRET` and carries the session token issued by the backend.

## Internationalization

The dashboard supports 21 locales out of the box: English, Arabic, Bulgarian, German, Spanish, French, Hebrew, Hindi, Indonesian, Italian, Japanese, Korean, Dutch, Polish, Portuguese, Russian, Thai, Turkish, Ukrainian, Vietnamese, and Chinese.

Locale routing is configured in `i18n/routing.ts` using `next-intl`'s `defineRouting` helper. The default locale is controlled by `NEXT_PUBLIC_DEFAULT_LOCALE` (defaults to `en`). Translation files are stored in the `messages/` directory.

## Key Technologies

| Technology     | Purpose                                         |
| -------------- | ----------------------------------------------- |
| Next.js 16     | Framework (App Router, React Server Components) |
| React 19       | UI library                                      |
| Tailwind CSS 4 | Utility-first styling                           |
| next-intl      | Internationalization and locale routing         |
| path-to-regexp | Route matching in middleware                    |
| shadcn/ui      | Base component primitives                       |

## Development

Start the web dashboard in development mode:

```bash
pnpm dev:web    # Runs on http://localhost:3000
```

The dashboard expects the API to be running on port 3100. Start both simultaneously with:

```bash
pnpm dev:apps   # Starts the API, web dashboard, MCP server and hosting operator in parallel
```

## Build Output

The Next.js build output mode is configurable via `NEXT_BUILD_OUTPUT`:

- **Default** -- standard Next.js output with server-side rendering
- **`standalone`** -- self-contained Node.js server for Docker deployments
- **`export`** -- static HTML export (no SSR)
