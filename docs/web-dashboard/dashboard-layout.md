---
id: dashboard-layout
title: Dashboard Layout
sidebar_label: Dashboard Layout
sidebar_position: 21
---

# Dashboard Layout

## Overview

The dashboard layout is the primary shell for the authenticated user experience in Ever Works. It consists of a top header bar, a collapsible sidebar, a resizable AI chat panel (Ever SI, `apps/web/src/components/ai/ChatPanel.tsx`), and a main content area. The other layout components live in `apps/web/src/components/dashboard/` and are built as client components (`'use client'`) since they manage interactive state such as sidebar toggling, notifications polling, and theme switching.

## Architecture

```
DashboardLayout
├── DashboardHeader
│   ├── Menu toggle button (while the sidebar is closed)
│   ├── WorkSwitcher
│   ├── WhatsNewButton
│   ├── NotificationDropdown
│   ├── ThemeToggle
│   └── HelpCircle button → triggers HelpDrawer
├── DashboardSidebar
│   ├── WorkspaceSwitcher and collapse button
│   ├── Search field (opens the command palette) and create menu
│   ├── Navigation links (Dashboard, Inbox, Missions, Goals, Ideas, Works, Tasks, Teams, Fleet when enabled, Memory, Templates, Plugins, Activity, Settings)
│   ├── Ever SI row (below lg) that toggles the chat panel
│   └── User menu
├── ChatPanel (Ever SI: ChatInterface, drag-to-resize edge)
├── HelpDrawer (slide-over)
└── StatsOverview (on dashboard home)
```

The sidebar's collapsed state is kept in the `sidebar-collapsed` cookie and the chat panel's open state in the `chat-panel-open` cookie, so the server renders the layout as it was left. The chat panel's width is kept in `localStorage` by the `useChatPanelWidth` hook.

## Components

### DashboardHeader

**File:** `apps/web/src/components/dashboard/DashboardHeader.tsx`

| Prop                 | Type                                          | Description                                                               |
| -------------------- | --------------------------------------------- | ------------------------------------------------------------------------- |
| `user`               | `AuthUser`                                    | Authenticated user object (the header does not read it)                   |
| `onMenuClick`        | `() => void`                                  | Callback to toggle the mobile sidebar                                     |
| `isSidebarOpen`      | `SidebarOpenState` (optional, default `true`) | Whether the sidebar is currently open (`boolean \| null`)                 |
| `onHelpClick`        | `() => void` (optional)                       | Callback to open the help drawer                                          |
| `onboardingBadge`    | object (optional)                             | Onboarding step badge: `currentStep`, `totalSteps`, `onOpen`, `onDismiss` |
| `whatsNew`           | object (optional)                             | What's new control: `unreadCount`, `onOpen`, `isOpen`                     |
| `appLauncherEnabled` | `boolean` (optional, default `false`)         | Shows the App Launcher button when the person put it in the top bar       |

The header renders a top bar containing:

- A menu button, shown while the sidebar is closed, that calls `onMenuClick`.
- `WorkSwitcher` and, when set, the onboarding badge.
- A search icon that opens the command palette, shown only while the sidebar is a drawer or hidden.
- `WhatsNewButton` when `whatsNew` is set.
- `NotificationDropdown` for real-time notification access.
- A theme toggle button that cycles between light and dark mode using the `useTheme` hook.
- A help button (HelpCircle icon) that triggers `onHelpClick` to open the `HelpDrawer`.
- The App Launcher button, when `appLauncherEnabled` is true and the person chose the top bar for it.

```tsx
<DashboardHeader
	user={currentUser}
	onMenuClick={() => setMobileOpen(!mobileOpen)}
	onHelpClick={() => setHelpOpen(true)}
/>
```

### DashboardSidebar

**File:** `apps/web/src/components/dashboard/DashboardSidebar.tsx`

| Prop                                | Type                                      | Description                                                                   |
| ----------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------- |
| `user`                              | `AuthUser`                                | Authenticated user object                                                     |
| `isOpen`                            | `SidebarOpenState` (`boolean \| null`)    | Whether the sidebar is visible (`null` until the person opens or closes it)   |
| `onToggle`                          | `() => void`                              | Callback to toggle sidebar visibility                                         |
| `isCollapsed`                       | `boolean` (optional)                      | Whether the sidebar is in collapsed mode                                      |
| `onCollapsedChange`                 | `(collapsed: boolean) => void` (optional) | Callback when collapse state changes                                          |
| `onOpenHelp` / `onOpenHelpTab`      | callbacks (optional)                      | Open the help drawer, or open it on one tab                                   |
| `chatOpen`                          | `boolean` (optional)                      | Whether the Ever SI chat panel is open                                        |
| `onOpenChat` / `onOpenChatFromEdge` | callbacks (optional)                      | Toggle Ever SI from the drawer row, or open it from the sidebar's edge button |
| `onInteraction`                     | `() => void` (optional)                   | Called when a link or control in the sidebar is used                          |
| `temporaryAccount`                  | `boolean` (optional)                      | A temporary account is asked to save itself before signing out                |
| `appLauncherEnabled`                | `boolean` (optional)                      | The Ever mark at the top opens the App Launcher                               |

The sidebar holds the workspace switcher, a search field that opens the command palette, the create menu, and the navigation links (Dashboard, Inbox, Missions, Goals, Ideas, Works, Tasks, Teams, Fleet when enabled, Memory, Templates, Plugins, Activity, Settings) with icons from `lucide-react`. Below the `lg` breakpoint an "Ever SI" row after Dashboard toggles the chat panel; from `lg` up a robot button on the sidebar's edge opens it.

The AI chat, `ChatPanel` (`components/ai/ChatPanel.tsx`), is docked between the sidebar and the page. Its edge handle resizes it between 320 px and 640 px, never more than half the window.

**Collapse behavior:** A collapse button shrinks the sidebar from 240 px (`w-60`) to a 64 px (`w-16`) icon-only rail. When collapsed, navigation shows only icons wrapped in a `ConditionalTooltip` helper that renders a `Tooltip` only in collapsed mode.

**Mobile behavior:** Below the `lg` breakpoint the sidebar renders as a drawer over the page with a backdrop. The `onToggle` callback controls this.

```tsx
<DashboardSidebar
	user={currentUser}
	isOpen={sidebarOpen}
	onToggle={() => setSidebarOpen(!sidebarOpen)}
	isCollapsed={sidebarCollapsed}
	onCollapsedChange={handleSidebarCollapsedChange}
/>
```

### HelpDrawer

**File:** `apps/web/src/components/dashboard/HelpDrawer.tsx`

| Prop            | Type                        | Description                                                |
| --------------- | --------------------------- | ---------------------------------------------------------- |
| `open`          | `boolean`                   | Whether the drawer is visible                              |
| `onClose`       | `() => void`                | Callback to close the drawer                               |
| `onboarding`    | object (optional)           | Onboarding progress: `currentStep`, `totalSteps`, `onOpen` |
| `initialTab`    | `HelpDrawerTab` (optional)  | Tab to show when the drawer opens                          |
| `initialTarget` | `string \| null` (optional) | Manual article to open at; wins over `initialTab`          |

A slide-over panel built on HeadlessUI `Dialog` and `Transition`. It slides in from the right edge and has five tabs:

1. **Manual** - The in-product help articles (`HelpCenterPanel`).
2. **Tips** - Contextual guidance for using the platform.
3. **Shortcuts** - Displays shortcuts in `<kbd>` elements (Ctrl+K and / for search and commands, arrow keys and Tab inside the results, C for new work, ? for help).
4. **FAQ** - Common questions with steps and a docs link.
5. **Resources** - External links to the docs site, the GitHub repository, issues and community discussions.

```tsx
<HelpDrawer open={helpOpen} onClose={() => setHelpOpen(false)} />
```

### NotificationDropdown

**File:** `apps/web/src/components/dashboard/NotificationDropdown.tsx`

This component takes only an optional `className`. It manages its own state internally and provides:

- A bell icon button with an unread count badge.
- A dropdown panel listing recent notifications.
- **Polling:** Fetches unread count every 30 seconds via `setInterval`.
- **Actions:** Mark individual notifications as read, mark all as read, dismiss individual notifications.
- Server actions used: `getNotifications`, `getUnreadNotificationCount`, `markNotificationAsRead`, `markAllNotificationsAsRead`, `dismissNotification`.

Each notification displays an icon based on its type, a title, a message body, and a relative time string.

### StatsOverview

**File:** `apps/web/src/components/dashboard/StatsOverview.tsx`

| Prop                                                             | Type                                          | Description                                       |
| ---------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------- |
| `totalWorks`                                                     | `number` (optional)                           | Number of works to display                        |
| `totalItems`, `activeWebsites`, `totalMissions`, `totalIdeas`    | `number` (optional)                           | Counts for the matching tiles                     |
| `monthSpendCents`, `monthSpendCurrency`                          | `number`, `string` (optional, currency `usd`) | Current-month account spend                       |
| `agentsTotal`, `agentsActive`, `tasksInProgress`, `tasksBlocked` | `number` (optional)                           | Agent and task counts                             |
| `teamsTotal`                                                     | `number` (optional)                           | Teams count; the Teams tile is omitted when unset |

Renders a grid of stat tiles: Total Missions, Total Ideas, Total Works, Total Items, Active Websites, Month Spend, Agents, Tasks in flight, and Teams when `teamsTotal` is set. Each tile has a `lucide-react` icon, its value, a colored dot and its title; every count defaults to 0. Most tiles link to their page (Month Spend links to `/settings/work-agent#account-budgets`).

```tsx
<StatsOverview totalWorks={12} />
```

### RecentActivity

**File:** `apps/web/src/components/dashboard/RecentActivity.tsx`

This component takes no props. It renders a feed of recent activity events with:

- Color-coded icons per event type (`work_created`, `item_added`, `website_deployed`, `api_key_created`).
- Event title and description text.
- Relative time formatting (e.g., "2 hours ago").

The activity data is currently static/mock. Each event type maps to a specific inline SVG icon and color, defined in the same file. No page renders this component.

## Implementation Details

### Sidebar Persistence

`DashboardLayoutClient` (`app/[locale]/(dashboard)/layout-client.tsx`) writes the collapsed state to the `sidebar-collapsed` cookie as `'1'` or `'0'`, and the server layout reads it back as `initialSidebarCollapsed`. The sidebar has a fixed width, so nothing else is stored for it. The `useSidebarPersistence` hook (see [Web Hooks Reference](./web-hooks-reference.md)) still exists, but the layout does not use it.

### Drag-to-Resize

The sidebar cannot be resized. The chat panel implements drag-to-resize via pointer events (`startDrag` in `layout-client.tsx`):

1. `pointerdown` on the panel's edge handle (`ChatPanelEdgeControls`) captures the pointer.
2. `pointermove` sets the width from the pointer position, clamped by `clampChatPanelWidth` to at least 320 px and at most 640 px or half the window.
3. `pointerup` removes the listeners. `useChatPanelWidth` saves the width to `localStorage`.

### Notification Polling

`NotificationDropdown` sets up a 30-second polling interval on mount:

```tsx
useEffect(() => {
	fetchUnreadCount();
	const interval = setInterval(fetchUnreadCount, 30000);
	return () => clearInterval(interval);
}, []);
```

Notifications are loaded lazily each time the dropdown opens.

### Internationalization

All user-facing strings use `useTranslations` from `next-intl`. Translation keys are namespaced under `dashboard.*` (e.g., `dashboard.sidebar.menu`, `dashboard.header.notifications`).

## Styling & Theming

All components use Tailwind CSS 4 with the project's custom design tokens:

| Token Pattern                                        | Purpose                     |
| ---------------------------------------------------- | --------------------------- |
| `bg-surface` / `bg-surface-dark`                     | Primary background surfaces |
| `bg-surface-secondary` / `bg-surface-secondary-dark` | Secondary/muted backgrounds |
| `text-text` / `text-text-dark`                       | Primary text color          |
| `text-text-muted` / `text-text-muted-dark`           | Secondary/muted text        |
| `border-border` / `border-border-dark`               | Border colors               |
| `text-primary` / `bg-primary`                        | Brand/accent color          |

Dark mode is handled via the `dark:` variant prefix. The `cn()` utility from `@/lib/utils` (wrapping `clsx` + `tailwind-merge`) is used throughout for conditional class composition.

The sidebar uses `transition-[left,margin,width] duration-300` for smooth width changes and collapse animations. The help drawer uses HeadlessUI `Transition` with translate-x transforms for its slide-in effect.

## Usage Examples

### Full Dashboard Layout Assembly

```tsx
'use client';

import { useState } from 'react';
import { DashboardHeader } from '@/components/dashboard/DashboardHeader';
import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar';
import { HelpDrawer } from '@/components/dashboard/HelpDrawer';
import { useSidebarPersistence } from '@/lib/hooks/use-sidebar-persistence';

export function DashboardLayout({ user, children }) {
	const [mobileOpen, setMobileOpen] = useState(false);
	const [helpOpen, setHelpOpen] = useState(false);
	const { sidebarCollapsed, handleSidebarCollapsedChange } = useSidebarPersistence();

	return (
		<div className="min-h-screen bg-surface dark:bg-surface-dark">
			<DashboardHeader
				user={user}
				onMenuClick={() => setMobileOpen(!mobileOpen)}
				onHelpClick={() => setHelpOpen(true)}
			/>
			<DashboardSidebar
				user={user}
				isOpen={mobileOpen}
				onToggle={() => setMobileOpen(false)}
				isCollapsed={sidebarCollapsed}
				onCollapsedChange={handleSidebarCollapsedChange}
			/>
			<main className="transition-all duration-300">{children}</main>
			<HelpDrawer open={helpOpen} onClose={() => setHelpOpen(false)} />
		</div>
	);
}
```

## Related Components

- [AI Components Deep Dive](./ai-components-deep-dive.md) - ChatInterface and ChatProvider used within the chat panel
- [Web Hooks Reference](./web-hooks-reference.md) - useSidebarPersistence, useTheme, useKeyboardShortcuts
- [UI Component Library](./ui-component-library.md) - Button, Tooltip, and other shared UI primitives
- [Settings Components](./settings-components.md) - Settings pages accessible from sidebar navigation
