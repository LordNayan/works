---
id: web-hooks-reference
title: Web Hooks Reference
sidebar_label: Hooks Reference
sidebar_position: 28
---

# Web Hooks Reference

## Overview

The Ever Works web application uses a collection of custom React hooks to encapsulate reusable stateful logic. The shared hooks live in `apps/web/src/lib/hooks/` and follow the `use-*.ts` (or `use-*.tsx`) naming convention; other hooks sit next to the feature that uses them (for example `apps/web/src/components/command-palette/hooks/`). They are client-only (`'use client'` in every file except `use-mounted.ts`) since they depend on browser APIs (localStorage, fetch, DOM events) and React state. The AI chat keeps its streaming and message state in `ChatProvider` (`apps/web/src/components/ai/ChatProvider.tsx`), which calls `useChat` from `@ai-sdk/react`.

## Architecture

```
apps/web/src/lib/hooks/
├── use-sidebar-persistence.ts # Sidebar width/collapsed localStorage persistence
├── use-keyboard-shortcuts.ts  # Global keyboard shortcuts
├── use-plugin-settings.ts     # Plugin settings form management
├── use-provider-selection.ts  # AI/search/screenshot provider selection
├── use-theme.ts               # Dark/light theme with system preference
├── use-plugin-toggle.ts       # Plugin enable/disable with optimistic updates
├── use-local-storage.ts       # Generic localStorage hook (SSR-safe)
├── use-mounted.ts             # Mounted state for hydration safety
├── use-active-scope.ts        # Active Organization from the URL path
├── use-agent-inbox.ts         # Per-Agent inbox list with a shared cache and mutate()
├── use-background-activity.tsx # Sidebar indicator for a running generation (provider + hook)
├── use-chat-panel.tsx         # Chat panel open/close controls and resizable width
├── use-conversation-outbox.ts # Optimistic send, failure and retry for the open Conversation
├── use-conversation-stream.ts # Live Conversation updates over EventSource, 30 s poll fallback
├── use-dashboard-current-work.tsx # The Work the dashboard is showing, as a shared store
├── use-feed-paging.ts         # Live Feed paging backwards through history
├── use-feed-updates.ts        # Live Feed refresh subscription (10 s poll transport)
├── use-handed-over-prompt.ts  # Prompt another page opened the new-Work form with
├── use-inbox-stream.ts        # Agent inbox SSE stream, 30 s poll fallback
├── use-kill-switch-polling.ts # Polls the platform-wide stop flag (30 s)
├── use-latest-ref.ts          # Ref that holds the latest committed value
├── use-media-query.ts         # CSS media query match, plus useIsDesktop
├── use-mention-candidates.ts  # Mention picker candidates for the text after @
├── use-merge-policy.ts        # Effective merge policy for a Work or an Agent
├── use-organizations.ts       # The user's Organizations from GET /api/organizations
├── use-plugin-device-auth.ts  # Plugin device sign-in status and start
├── use-runner-status-polling.ts # Runner status polling for the sidebar pill
├── use-session-detail-polling.ts # Session detail live-follow poll (5 s)
├── use-session-polling.ts     # Sessions tab poll (10 s) while a session is active
├── use-shortcut.ts            # Binds one shortcut through the shared registry
├── use-start-from-prompt.tsx  # Opens the chat panel and sends a prompt as its first message
├── use-task-run-polling.ts    # Task board run-chip poll (10 s) while a run is active
└── use-workspace-scope.ts     # Workspace of the visible tab, for URLs a browser navigates to
```

## Components

### useSidebarPersistence

**File:** `apps/web/src/lib/hooks/use-sidebar-persistence.ts`

No component calls this hook at present: the dashboard keeps the sidebar's collapsed state in the `sidebar-collapsed` cookie and the sidebar has a fixed width.

**Signature:**

```typescript
function useSidebarPersistence(): {
	sidebarWidth: number;
	sidebarCollapsed: boolean;
	handleSidebarWidthChange: (width: number) => void;
	handleSidebarCollapsedChange: (collapsed: boolean) => void;
};
```

**Constants:**

```typescript
const SIDEBAR_WIDTH_DEFAULT = 320;
const SIDEBAR_WIDTH_MIN = 320; // exported
const SIDEBAR_WIDTH_MAX = 440; // exported
```

| Return Value                   | Type                           | Description                        |
| ------------------------------ | ------------------------------ | ---------------------------------- |
| `sidebarWidth`                 | `number`                       | Current sidebar width in pixels    |
| `sidebarCollapsed`             | `boolean`                      | Whether the sidebar is collapsed   |
| `handleSidebarWidthChange`     | `(width: number) => void`      | Update and persist width           |
| `handleSidebarCollapsedChange` | `(collapsed: boolean) => void` | Update and persist collapsed state |

Wraps `useLocalStorage` with custom serializers:

- **Width** is stored as a string key `sidebar-width`, parsed as `parseInt(raw, 10)`, and validated against `SIDEBAR_WIDTH_MIN` and `SIDEBAR_WIDTH_MAX`. Invalid values fall back to the default (320).
- **Collapsed** is stored as key `sidebar-collapsed` with values `'1'` (true) or `'0'` (false).

Both setters are wrapped in `useCallback` for stable references.

```tsx
const { sidebarWidth, sidebarCollapsed, handleSidebarWidthChange, handleSidebarCollapsedChange } =
	useSidebarPersistence();
```

### useKeyboardShortcuts

**File:** `apps/web/src/lib/hooks/use-keyboard-shortcuts.ts`

**Signature:**

```typescript
function useKeyboardShortcuts(options?: {
	onOpenHelp?: () => void;
	onOpenPalette?: (source: 'shortcut' | 'slash') => void;
}): void;
```

Registers its bindings on mount through `useShortcut` and the shared shortcut registry (`apps/web/src/lib/keyboard/shortcut-registry.ts`), which keeps one `keydown` listener on `window`. The registered shortcuts are:

| Shortcut              | Action                                                                               |
| --------------------- | ------------------------------------------------------------------------------------ |
| `Ctrl+K` (or `Cmd+K`) | Open the command palette (calls `onOpenPalette`); without one, open the Works search |
| `/`                   | Open the command palette (only when no input is focused and `onOpenPalette` is set)  |
| `C`                   | Create new work (only when no input is focused)                                      |
| `?`                   | Open help drawer (calls `onOpenHelp`)                                                |

The registry checks the key event's target to avoid triggering shortcuts while the user is typing in an input, textarea, select, or contenteditable element. Bindings are unregistered on unmount.

```tsx
useKeyboardShortcuts({
	onOpenHelp: () => setHelpDrawerOpen(true)
});
```

### usePluginSettings

**File:** `apps/web/src/lib/hooks/use-plugin-settings.ts`

**Signature:**

```typescript
function usePluginSettings(options: {
	schema: PluginSettingsSchema | undefined;
	initialSettings: Record<string, unknown>;
	scopes: SettingScopeApi[];
	onSave: (data: { settings?: Record<string, unknown>; secretSettings?: Record<string, unknown> }) => Promise<void | {
		validationError?: string;
		validationSuccess?: string;
		validationDetails?: Record<string, unknown>;
	}>;
	fallbackSettings?: Record<string, unknown>;
	scope: 'user' | 'work';
}): {
	settings: Record<string, unknown>;
	secretSettings: Record<string, unknown>;
	hasChanges: boolean;
	isSaving: boolean;
	saveSuccess: boolean;
	validationError: string | null;
	visibleProperties: Record<string, PluginSettingsSchemaProperty>;
	hasSettings: boolean;
	saveMessage: string | null;
	validationDetails: Record<string, unknown> | null;
	handleFieldChange: (key: string, value: unknown, isSecret: boolean) => void;
	handleSave: () => Promise<void>;
	getFieldValue: (key: string, propSchema: PluginSettingsSchemaProperty) => unknown;
};
```

| Return Value        | Type                                                                 | Description                                                |
| ------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| `settings`          | `Record<string, unknown>`                                            | Current settings values                                    |
| `secretSettings`    | `Record<string, unknown>`                                            | Current secret values                                      |
| `hasChanges`        | `boolean`                                                            | Whether settings have been modified                        |
| `isSaving`          | `boolean`                                                            | Whether a save operation is in progress                    |
| `saveSuccess`       | `boolean`                                                            | True for 3 seconds after a save without a validation error |
| `validationError`   | `string \| null`                                                     | Required-field, constraint or save error message           |
| `visibleProperties` | `Record<string, PluginSettingsSchemaProperty>`                       | Schema properties shown for the given `scopes`             |
| `hasSettings`       | `boolean`                                                            | Whether any property is visible                            |
| `saveMessage`       | `string \| null`                                                     | `validationSuccess` text from the last save                |
| `validationDetails` | `Record<string, unknown> \| null`                                    | Plugin details from the last validation                    |
| `handleFieldChange` | `(key: string, value: unknown, isSecret: boolean) => void`           | Update a single field                                      |
| `handleSave`        | `() => Promise<void>`                                                | Validate and save settings                                 |
| `getFieldValue`     | `(key: string, propSchema: PluginSettingsSchemaProperty) => unknown` | Value to display, with fallback and schema default         |

This hook manages a dynamic form generated from a JSON Schema. It:

1. Initializes field values from `initialSettings`, split into regular and secret values. `fallbackSettings` are display-only: `getFieldValue` shows them for empty, unmodified fields.
2. Tracks changes to mark the form as changed (`hasChanges`).
3. Validates fields against the schema (required fields, pattern matching, etc.).
4. On save, sends only the modified fields, sanitized by `sanitizeSettingsForSave` (masked secret placeholders dropped, `undefined` sent as `null`, and `''` sent as `null` at work scope), and calls `onSave`.
5. Supports scoped settings where fields belong to specific setting scopes (`global`, `tenant`, `user`, `work`).

```tsx
const { settings, validationError, hasChanges, handleFieldChange, handleSave } = usePluginSettings({
	schema: plugin.settingsSchema,
	initialSettings: plugin.settings || {},
	scopes: ['global', 'user'],
	scope: 'user',
	onSave: async (data) => {
		await updatePluginSettings(plugin.pluginId, data);
	}
});
```

### useProviderSelection

**File:** `apps/web/src/lib/hooks/use-provider-selection.ts`

**Signature:**

```typescript
function useProviderSelection(initial?: Partial<ProviderSelectionState>): {
	providers: ProviderSelectionState;
	handleProviderChange: (category: SelectableProviderCategory, value: string | null) => void;
	buildSelectedProviders: (formSchema?: GeneratorFormSchema | null) => Record<string, string> | undefined;
	getUnconfiguredProviders: (formSchema: GeneratorFormSchema | null) => string[];
	syncResolvedPipeline: (formSchema: GeneratorFormSchema) => string | null;
};
```

| Return Value               | Type                                                                                | Description                                |
| -------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------ |
| `providers`                | `ProviderSelectionState`                                                            | Current provider selections                |
| `handleProviderChange`     | `(category: SelectableProviderCategory, value: string \| null) => void`             | Update a provider selection                |
| `buildSelectedProviders`   | `(formSchema?: GeneratorFormSchema \| null) => Record<string, string> \| undefined` | Build the final provider config object     |
| `getUnconfiguredProviders` | `(formSchema: GeneratorFormSchema \| null) => string[]`                             | List providers that need configuration     |
| `syncResolvedPipeline`     | `(formSchema: GeneratorFormSchema) => string \| null`                               | Sync state with a server-resolved pipeline |

Manages the state for selecting AI providers, search providers, and screenshot providers. Used by `WorkAICreator`, the generator configuration form (`GeneratorForm`) and `ImportConfigureStep`. The `buildSelectedProviders` method assembles the final object sent to the backend when starting a generation or chat session.

### useTheme

**File:** `apps/web/src/lib/hooks/use-theme.ts`

**Signature:**

```typescript
function useTheme(): {
	theme: 'light' | 'dark';
	isDark: boolean;
	toggleTheme: (newTheme?: 'light' | 'dark') => void;
	mounted: boolean;
};
```

| Return Value  | Type                                     | Description                                        |
| ------------- | ---------------------------------------- | -------------------------------------------------- |
| `theme`       | `'light' \| 'dark'`                      | Current theme                                      |
| `isDark`      | `boolean`                                | Convenience boolean for dark mode checks           |
| `toggleTheme` | `(newTheme?: 'light' \| 'dark') => void` | Switch between light and dark, or to `newTheme`    |
| `mounted`     | `boolean`                                | Whether the component has mounted (for SSR safety) |

Manages the theme state with three layers:

1. **localStorage** - Persists the user's explicit choice under a `theme` key.
2. **System preference** - Respects `prefers-color-scheme: dark` media query if no explicit choice is stored.
3. **DOM class** - Toggles the `dark` class on the `<html>` element to activate Tailwind's dark mode variants.

The `mounted` flag prevents hydration mismatches by defaulting to a safe value during SSR and updating after mount.

```tsx
const { isDark, toggleTheme, mounted } = useTheme();

if (!mounted) return null; // Prevent hydration flash

return <button onClick={() => toggleTheme()}>{isDark ? <Sun /> : <Moon />}</button>;
```

### usePluginToggle

**File:** `apps/web/src/lib/hooks/use-plugin-toggle.ts`

**Signature:**

```typescript
function usePluginToggle(options: { pluginId: string; enabled: boolean; visibility: string }): {
	isPending: boolean;
	optimisticEnabled: boolean;
	showDisableWarning: boolean;
	showEnablePanel: boolean;
	autoEnableForDirs: boolean;
	setAutoEnableForDirs: (value: boolean) => void;
	handleToggle: () => void;
	handleCancelEnable: () => void;
	handleCancelDisable: () => void;
};
```

| Return Value           | Type                       | Description                                                                       |
| ---------------------- | -------------------------- | --------------------------------------------------------------------------------- |
| `isPending`            | `boolean`                  | Whether a toggle operation is in progress                                         |
| `optimisticEnabled`    | `boolean`                  | Current enabled state (optimistic)                                                |
| `showDisableWarning`   | `boolean`                  | Whether to show the disable warning                                               |
| `showEnablePanel`      | `boolean`                  | Whether to show the enable confirmation panel                                     |
| `autoEnableForDirs`    | `boolean`                  | Auto-enable the plugin for all the user's works (default `true`)                  |
| `setAutoEnableForDirs` | `(value: boolean) => void` | Set the auto-enable choice                                                        |
| `handleToggle`         | `() => void`               | Toggle the plugin on/off (may open the enable panel or the disable warning first) |
| `handleCancelEnable`   | `() => void`               | Close the enable panel                                                            |
| `handleCancelDisable`  | `() => void`               | Close the disable warning                                                         |

Implements optimistic UI updates for plugin enable/disable:

1. When the toggle goes through (after the disable warning, or after the enable panel for a plugin that supports work scope), the local state updates immediately.
2. The server action is called in the background.
3. If the server action fails, the local state is rolled back.
4. A warning is shown when disabling a plugin that may affect active works.

## Implementation Details

### SSR Safety

All hooks that access browser APIs (localStorage, window, document) handle SSR safely:

- `useLocalStorage` returns the default value during SSR and hydrates from localStorage after mount.
- `useTheme` uses a `mounted` flag to prevent rendering theme-dependent UI before hydration.
- `useKeyboardShortcuts` only attaches event listeners in a `useEffect` (which does not run during SSR).

### The useLocalStorage Foundation

`useSidebarPersistence` builds on `useLocalStorage`:

```typescript
function useLocalStorage<T>(
	key: string,
	defaultValue: T,
	options?: {
		serialize?: (value: T) => string;
		deserialize?: (raw: string) => T;
		validate?: (value: T) => boolean;
	}
): [T, (value: T) => void];
```

This hook reads from and writes to `localStorage` with custom serialization/deserialization and optional validation. Invalid values (or missing keys) fall back to `defaultValue`.

## Styling & Theming

Hooks themselves do not contain styling, but they enable styling behaviors:

- `useTheme` controls the `dark` class on `<html>`, enabling all `dark:` Tailwind variants project-wide.

## Usage Examples

### Custom Component with Multiple Hooks

```tsx
'use client';

import { useTheme } from '@/lib/hooks/use-theme';
import { useKeyboardShortcuts } from '@/lib/hooks/use-keyboard-shortcuts';
import { useSidebarPersistence } from '@/lib/hooks/use-sidebar-persistence';

export function AppShell({ children }) {
	const { isDark, toggleTheme, mounted } = useTheme();
	const { sidebarWidth, sidebarCollapsed } = useSidebarPersistence();

	useKeyboardShortcuts({
		onOpenHelp: () => setHelpOpen(true)
	});

	if (!mounted) return null;

	return (
		<div className={isDark ? 'dark' : ''}>
			<aside style={{ width: sidebarCollapsed ? 64 : sidebarWidth }}>{/* sidebar content */}</aside>
			<main>{children}</main>
		</div>
	);
}
```

## Related Components

- [Dashboard Layout](./dashboard-layout.md) - Consumes useTheme, useKeyboardShortcuts
- [AI Components Deep Dive](./ai-components-deep-dive.md) - `ChatProvider` and `useChat` from `@ai-sdk/react`
- [Settings Components](./settings-components.md) - Consumes usePluginSettings, usePluginToggle
- [UI Component Library](./ui-component-library.md) - Hooks provide state that drives UI component rendering
