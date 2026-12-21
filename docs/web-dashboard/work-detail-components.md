---
id: work-detail-components
title: Work Detail Components
sidebar_label: Work Detail
sidebar_position: 26
---

# Work Detail Components

## Overview

The work detail components form the most complex view in the Ever Works dashboard. They display and manage all aspects of a single work: metadata, items, AI generation, scheduling, deployment, history, comparisons, plugins, members, and settings. The components live in `apps/web/src/components/works/detail/` and are organized into sub-folders by tab. A React Context (`WorkDetailContext`) provides shared work state to all child components.

## Architecture

```
WorkDetailContext (React Context Provider)
├── work: Work
├── updateWork / updateGenerateStatus
├── oauthConnection: GitProviderConnectionInfo | null
├── config: WorkConfig | null
├── repoLinks: { main, dataRepo, websiteRepo } | null
├── permissions: WorkPermissions
│
├── WorkHeader
│   ├── Work name + shared role badge
│   ├── Generation status badge
│   ├── Slug, owner, git provider link
│   ├── Creation date
│   └── Action buttons and website link
│
├── WorkTabs
│   ├── overview/     → Work overview stats and info
│   ├── activity/     → Activity feed
│   ├── items/        → Item listing, CRUD, filtering
│   ├── pull-requests/ → Open pull requests across the work's repositories
│   ├── kb/           → Memory (knowledge base)
│   ├── upstream/     → Upstream relation of an App work
│   ├── generator/    → AI generation configuration and execution
│   ├── schedule/     → Automated generation scheduling
│   ├── history/      → Generation history and logs
│   ├── comparisons/  → Item comparison management
│   ├── plugins/      → Work-level plugin configuration
│   ├── deploy/       → Website deployment settings
│   ├── members/      → Team member management (permission-gated)
│   └── settings/     → Work settings, prompts, website config
│
└── shared/           → Shared sub-components (website settings form, field cards, log viewer)
```

The work detail page can contain around 210 files (not counting tests) across all sub-folders. This document covers the three foundational components: the context provider, header, and tab navigation.

## Components

### WorkDetailContext

**File:** `apps/web/src/components/works/detail/WorkDetailContext.tsx`

This component is a React Context provider that wraps the entire work detail page. It accepts the work's core data as props and makes it available to all descendant components via two hooks:

| Hook                   | Returns            | Purpose                                         |
| ---------------------- | ------------------ | ----------------------------------------------- |
| `useWorkDetail()`      | Full context value | Access work, config, OAuth, repo links          |
| `useWorkPermissions()` | `WorkPermissions`  | Check specific permissions for the current user |

**Context value shape:**

```typescript
type WorkDetailContextType = {
	work: Work;
	updateWork: (updates: Partial<Work>) => void;
	updateGenerateStatus: (generateStatus: Work['generateStatus']) => void;
	oauthConnection: GitProviderConnectionInfo | null;
	config: WorkConfig | null;
	repoLinks: {
		main: string | null;
		dataRepo: string | null | undefined;
		websiteRepo: string | null | undefined;
	} | null;
	permissions: WorkPermissions;
};
```

**Repo links** are computed from the work's git provider and repository data. Each link is a fully qualified URL to the repository on the connected git provider. The three repo types are:

- `main` - The primary code/data repository.
- `dataRepo` - The repository containing generated work data.
- `websiteRepo` - The repository for the deployed website.

**Permissions** are resolved via a `getPermissions` utility that maps the current user's role (owner, manager, editor, viewer) to specific boolean flags.

```tsx
import { WorkDetailProvider, useWorkDetail, useWorkPermissions } from './WorkDetailContext';

// Provider wraps the entire detail page
<WorkDetailProvider work={workData} oauthConnection={oauthConn} config={dirConfig}>
	<WorkHeader work={workData} />
	<WorkTabs work={workData} />
</WorkDetailProvider>;

// Consumer hook in any child component
function SomeChildComponent() {
	const { work, repoLinks } = useWorkDetail();
	const permissions = useWorkPermissions();

	if (!permissions.canEdit) return <p>Read-only access</p>;
	return <p>{work.name}</p>;
}
```

### WorkHeader

**File:** `apps/web/src/components/works/detail/WorkHeader.tsx`

| Prop               | Type                               | Description                                    |
| ------------------ | ---------------------------------- | ---------------------------------------------- |
| `work`             | `Work`                             | The work to show                               |
| `agents`           | `Agent[]`                          | Agents on this work (pinned or assigned)       |
| `agentsTotal`      | `number`                           | Total agents on this work, may exceed the list |
| `assignedAgentIds` | `string[]`                         | Which of `agents` are assigned, not pinned     |
| `appSource`        | `AppSourceRelationSummary \| null` | An App work's relation to its repository       |

This component consumes `useWorkDetail()` and renders the work's header section with:

1. **Title row:**
    - Work name as an `h1`.
    - Shared role badge (if the work is shared with the current user, shows their role: manager, editor, viewer).
    - Generation status badge showing the current generation state. While generation is in progress, the badge pulses and its label shimmers. A work with an active schedule shows a blue badge with an animated clock instead, and a paused work also shows a "Paused" badge.

2. **Metadata row:**
    - Work kind badge (and, for an App work, its repository relation).
    - Slug displayed as a code-formatted span.
    - Owner name (for organization works).
    - Git provider link (opens the repository in a new tab) with the provider icon.
    - Creation date formatted with `toLocaleDateString`.

3. **Action buttons:** `WorkPauseControl` (editors and above), the `WorkAgentsDropdown`, and an icon link to the website (if deployed) opening in a new tab.

```tsx
<WorkHeader work={work} agents={agents} agentsTotal={agentsTotal} />
```

### WorkTabs

**File:** `apps/web/src/components/works/detail/WorkTabs.tsx`

| Prop          | Type                        | Description                                                        |
| ------------- | --------------------------- | ------------------------------------------------------------------ |
| `work`        | `Work`                      | The work whose tabs are shown                                      |
| `appRelation` | `AppRepositoryMode \| null` | An App work's repository relation (`fork`, `private-copy`, `link`) |

Renders a horizontal tab navigation bar. Each tab is a link that navigates to a different section of the work detail page. The available tabs are:

| Tab ID          | Label         | Visibility                                                                         |
| --------------- | ------------- | ---------------------------------------------------------------------------------- |
| `overview`      | Overview      | Always                                                                             |
| `activity`      | Activity      | Always                                                                             |
| `items`         | Items         | When the work kind has items (labelled Posts, Pages, Articles or Products by kind) |
| `tasks`         | Tasks         | Always                                                                             |
| `pull-requests` | Pull requests | Always                                                                             |
| `kb`            | Memory        | Always                                                                             |
| `generator`     | Worker        | `canGenerate`, and not for Repository or App works                                 |
| `upstream`      | Upstream      | App works whose repository is a `fork` or `private-copy`                           |
| `builds`        | Builds        | Work kinds with builds (App works)                                                 |
| `plugins`       | Plugins       | `canAccessSettings`                                                                |
| `deploy`        | Deploy        | `canDeploy`, when the work has a config or is an App work                          |
| `settings`      | Settings      | `canAccessSettings`                                                                |

Schedule, History and Comparisons are pages under `generator/` (`generator/schedule`, `generator/history`, `generator/comparisons`). Members is `settings/members`.

The active tab is visually indicated with a primary-colored bottom border and text. Inactive tabs use muted text with a hover effect. The tab bar scrolls horizontally on small screens.

Permission gating is handled by checking `useWorkPermissions()` - for example, the Plugins and Settings tabs are only rendered if the user has the `canAccessSettings` permission.

```tsx
<WorkTabs work={work} appRelation={appRelation} />
```

## Implementation Details

### Context Provider Pattern

The work detail context uses the standard React Context pattern with a provider component and consumer hooks. The context is created once in the work layout: the server component `app/[locale]/(dashboard)/works/[id]/layout.tsx` fetches the data and renders `WorkLayoutClient`, which renders the client provider, the header and the tabs around each tab's page:

```tsx
// Server component (works/[id]/layout.tsx), trimmed
export default async function WorkLayout({ params, children }: LayoutParams) {
	const { id } = await params;
	const { work } = await workAPI.get(id);
	const config = work.configCache ?? null;
	const oauthConnection = await gitProvidersAPI.checkConnection(work.gitProvider).catch(() => null);

	return (
		<WorkLayoutClient work={work} oauthConnection={oauthConnection} config={config}>
			{children}
		</WorkLayoutClient>
	);
}
```

### Generation Status Badge

The generation status badge in `WorkHeader` is a dynamic indicator that reflects the work's current generation state:

- **Not Started** - Slate badge.
- **Generating** - Gray badge that pulses, with a shimmering label.
- **Generated** - Emerald badge. When the run left warnings, the badge is amber and shows a warning icon.
- **Error** - Red badge.
- **Cancelled** - Orange badge.

While a generation runs, `WorkLayoutClient` polls the work status every 5 seconds and the badge updates.

### Repository Link Resolution

Repository links start from the `homepage` of the connected git provider (from its plugin manifest):

| Provider | URL Pattern                         |
| -------- | ----------------------------------- |
| GitHub   | `https://github.com/{owner}/{repo}` |

`repoLinks` is `null` when there is no git provider connection, no provider homepage or no owner. When the work records its repositories, `dataRepo` and `websiteRepo` are `undefined` for a repository that was never created.

### Tab Routing

Tabs use Next.js App Router for navigation. Each tab corresponds to a nested route segment:

```
/works/[id]
/works/[id]/items
/works/[id]/generator
...
```

Each tab's active state is derived from the current pathname (`usePathname()`) and used to highlight the active tab.

## Styling & Theming

The work detail components follow the standard design token patterns:

| Element       | Classes                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Tab bar       | `border-b border-border dark:border-border-dark`                                                                       |
| Active tab    | `border-b-2 border-primary text-primary dark:border-gray-100 dark:text-text-dark`                                      |
| Inactive tab  | `border-b-2 border-transparent text-text-secondary dark:text-text-secondary-dark/70 hover:text-text`                   |
| Status badges | Variant-specific from `getGenerationStatusConfig()`: `bg-emerald-100 text-emerald-800`, `bg-red-100 text-red-800`, ... |
| Role badges   | `bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300`                                             |

The generation status badge uses Tailwind's `animate-pulse` for the in-progress state.

## Usage Examples

### Full Work Detail Page Assembly

```tsx
import { WorkDetailProvider } from '@/components/works/detail/WorkDetailContext';
import { WorkHeader } from '@/components/works/detail/WorkHeader';
import { WorkTabs } from '@/components/works/detail/WorkTabs';

// WorkLayoutClient.tsx, trimmed: the tab's page arrives as `children`
export function WorkLayoutClient({ work, oauthConnection, config, appRelation = null, children }) {
	const [syncedWork, setSyncedWork] = useState(work);

	return (
		<WorkDetailProvider
			work={syncedWork}
			oauthConnection={oauthConnection}
			config={config}
			onWorkChange={setSyncedWork}
		>
			<div className="w-full">
				<WorkHeader work={syncedWork} />
				<WorkTabs work={syncedWork} appRelation={appRelation} />
				<div className="mt-6">{children}</div>
			</div>
		</WorkDetailProvider>
	);
}
```

### Consuming Context in a Tab Component

```tsx
'use client';

import { useWorkDetail, useWorkPermissions } from '../WorkDetailContext';

export function OverviewTab() {
	const { work, config, repoLinks } = useWorkDetail();
	const permissions = useWorkPermissions();

	return (
		<div>
			<h2>{work.name}</h2>
			{repoLinks?.main && (
				<a href={repoLinks.main} target="_blank" rel="noopener">
					View Repository
				</a>
			)}
			{permissions.canEdit && <Button>Edit Work</Button>}
		</div>
	);
}
```

## Related Components

- [Import Flow Components](./import-flow-components.md) - Import/link flow creates works that feed into this detail view
- [Settings Components](./settings-components.md) - Plugin settings shared pattern with work-level plugin config
- [UI Component Library](./ui-component-library.md) - Button, Dialog, Input, CollapsibleCard used throughout tabs
- [Server Actions Deep Dive](./server-actions-deep-dive.md) - Work CRUD, generation, and sync actions
