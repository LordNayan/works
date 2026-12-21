---
id: hooks-reference
title: Dashboard Hooks Reference
sidebar_label: Hooks Reference
sidebar_position: 5
---

# Dashboard Hooks Reference

The web dashboard provides 33 custom React hook files in `src/lib/hooks/`. All hooks are client-side (every file except `use-mounted.ts` starts with `'use client'`) and handle concerns ranging from live Conversation updates to theme persistence. This page documents the interface, internal behavior, and usage patterns of eight of them. The AI chat keeps its streaming and message state in `ChatProvider` (`src/components/ai/ChatProvider.tsx`), which calls `useChat` from `@ai-sdk/react`.

## File Overview

```
src/lib/hooks/
  use-active-scope.ts          # Active Organization from the URL path
  use-agent-inbox.ts           # Per-Agent inbox list with a shared cache and mutate()
  use-background-activity.tsx  # Sidebar indicator for a running generation (provider + hook)
  use-chat-panel.tsx           # Chat panel open/close controls and resizable width
  use-conversation-outbox.ts   # Optimistic send, failure and retry for the open Conversation
  use-conversation-stream.ts   # Live Conversation updates over EventSource, 30 s poll fallback
  use-dashboard-current-work.tsx # The Work the dashboard is showing, as a shared store
  use-feed-paging.ts           # Live Feed paging backwards through history
  use-feed-updates.ts          # Live Feed refresh subscription (10 s poll transport)
  use-handed-over-prompt.ts    # Prompt another page opened the new-Work form with
  use-inbox-stream.ts          # Agent inbox SSE stream, 30 s poll fallback
  use-keyboard-shortcuts.ts    # Global keyboard shortcut bindings
  use-kill-switch-polling.ts   # Polls the platform-wide stop flag (30 s)
  use-latest-ref.ts            # Ref that holds the latest committed value
  use-local-storage.ts         # SSR-safe localStorage synchronization
  use-media-query.ts           # CSS media query match, plus useIsDesktop
  use-mention-candidates.ts    # Mention picker candidates for the text after @
  use-merge-policy.ts          # Effective merge policy for a Work or an Agent
  use-mounted.ts               # Client-side mount detection
  use-organizations.ts         # The user's Organizations from GET /api/organizations
  use-plugin-device-auth.ts    # Plugin device sign-in status and start
  use-plugin-settings.ts       # Plugin settings form management
  use-plugin-toggle.ts         # Plugin enable/disable with optimistic UI
  use-provider-selection.ts    # AI/search/screenshot provider picker state
  use-runner-status-polling.ts # Runner status polling for the sidebar pill
  use-session-detail-polling.ts # Session detail live-follow poll (5 s)
  use-session-polling.ts       # Sessions tab poll (10 s) while a session is active
  use-shortcut.ts              # Binds one shortcut through the shared registry
  use-sidebar-persistence.ts   # Sidebar width and collapsed state persistence
  use-start-from-prompt.tsx    # Opens the chat panel and sends a prompt as its first message
  use-task-run-polling.ts      # Task board run-chip poll (10 s) while a run is active
  use-theme.ts                 # Dark/light theme management
  use-workspace-scope.ts       # Workspace of the visible tab, for URLs a browser navigates to
```

## useKeyboardShortcuts

Registers global keyboard shortcuts for the dashboard.

```typescript
interface KeyboardShortcutsOptions {
	onOpenHelp?: () => void;
	onOpenPalette?: (source: 'shortcut' | 'slash') => void;
}

function useKeyboardShortcuts(options?: KeyboardShortcutsOptions): void;
```

**Registered Shortcuts**:

| Shortcut       | Condition                                    | Action                                                                                              |
| -------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `Ctrl/Cmd + K` | Always                                       | Open the command palette (`onOpenPalette`); without one, navigate to works page with search focused |
| `/`            | Not in input field, `onOpenPalette` provided | Open the command palette                                                                            |
| `C`            | Not in input field                           | Navigate to new work page                                                                           |
| `?`            | Not in input field, `onOpenHelp` provided    | Open help drawer                                                                                    |

**Internal Behavior**:

- Registers each binding with `useShortcut` in the shared shortcut registry (`src/lib/keyboard/shortcut-registry.ts`), which keeps one `keydown` listener on `window`
- Detects input fields (`input`, `textarea`, `select`, `contentEditable`) and skips non-modifier shortcuts when focus is inside one
- Uses `next-intl` aware `useRouter` for navigation

## useLocalStorage

SSR-safe hook that synchronizes React state with `localStorage`.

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

**Hydration Strategy**:

1. Always initializes with `defaultValue` so the server render matches the first client render (no hydration mismatch)
2. Uses `useIsomorphicLayoutEffect` (runs `useLayoutEffect` on client, `useEffect` on server) to read from `localStorage` **before the browser paints**, eliminating any visible flash
3. Listens for `StorageEvent` to sync across tabs/windows

**Ref Pattern**: `serialize`, `deserialize`, and `validate` callbacks are stored in refs, updated in a layout effect whenever they change. This avoids stale closures when callers pass inline function literals, and avoids requiring them as effect dependencies.

## useMounted

Simple hook to detect when the component has mounted on the client.

```typescript
function useMounted(): boolean;
```

Built on `useSyncExternalStore`: returns `false` during SSR and hydration, and `true` on the client after that. Useful for gating client-only rendering.

## usePluginSettings

Manages the state and lifecycle of a plugin settings form, including validation, secret field handling, and save operations.

```typescript
interface UsePluginSettingsOptions {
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
}

function usePluginSettings(options: UsePluginSettingsOptions): {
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

**Key Features**:

- **Secret Splitting**: Separates settings into regular and secret buckets using `splitSettingsBySecret` from `@ever-works/plugin/api`
- **Visible Properties**: Filters schema properties based on scopes to determine which fields to render
- **Required Validation**: Uses `validateRequiredSettings` to check all required fields before saving; work scope allows inheritance from `fallbackSettings`
- **Constraint Validation**: Uses `validateSettingsConstraints` for value range and pattern checks
- **Fallback Display**: `getFieldValue` shows inherited values from `fallbackSettings` when no local value exists, but respects user modifications (even empty values)
- **Sync on Refresh**: Detects when `initialSettings` changes (e.g., after `router.refresh()`) and resets local state
- **Save Flow**: Sanitizes settings via `sanitizeSettingsForSave`, calls `onSave`, updates local state, clears modified fields, shows success indicator for 3 seconds

## usePluginToggle

Manages plugin enable/disable with optimistic UI updates and confirmation dialogs.

```typescript
interface UsePluginToggleOptions {
	pluginId: string;
	enabled: boolean;
	visibility: string;
}

function usePluginToggle(options: UsePluginToggleOptions): {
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

**Toggle Flow**:

- **Enable**: If the plugin supports work scope, shows an enable panel with an auto-enable checkbox first. On confirm, optimistically sets enabled state and calls `enablePlugin` server action via `useTransition`.
- **Disable**: Shows a cascade warning dialog first. On confirm, optimistically disables and calls `disablePlugin`.
- **Rollback**: If the server action fails, the optimistic state is reverted.

## useProviderSelection

Manages the selection state for AI provider categories (search, screenshot, AI, content extractor, pipeline).

```typescript
function useProviderSelection(initial?: Partial<ProviderSelectionState>): {
	providers: ProviderSelectionState;
	handleProviderChange: (category: SelectableProviderCategory, value: string | null) => void;
	buildSelectedProviders: (formSchema?: GeneratorFormSchema | null) => Record<string, string> | undefined;
	getUnconfiguredProviders: (formSchema: GeneratorFormSchema | null) => string[];
	syncResolvedPipeline: (formSchema: GeneratorFormSchema) => string | null;
};
```

**Provider Categories**:

| Category           | Description                                |
| ------------------ | ------------------------------------------ |
| `search`           | Web search provider (e.g., Exa, Tavily)    |
| `screenshot`       | Screenshot provider (e.g., ScreenshotOne)  |
| `ai`               | AI provider (e.g., OpenAI, Anthropic)      |
| `contentExtractor` | Content extraction provider                |
| `pipeline`         | Generation pipeline (e.g., agent-pipeline) |

The `syncResolvedPipeline` method auto-selects the backend-resolved pipeline ID when no pipeline is explicitly chosen.

## useSidebarPersistence

Persists sidebar width and collapsed state using `useLocalStorage`. No component calls it at present: the dashboard keeps the collapsed state in the `sidebar-collapsed` cookie.

```typescript
function useSidebarPersistence(): {
	sidebarWidth: number; // default: 320, range: 320-440
	sidebarCollapsed: boolean; // default: false
	handleSidebarWidthChange: (width: number) => void;
	handleSidebarCollapsedChange: (collapsed: boolean) => void;
};
```

**Storage Keys and Serialization**:

| Key                 | Default | Serialize       | Deserialize         | Validate                            |
| ------------------- | ------- | --------------- | ------------------- | ----------------------------------- |
| `sidebar-width`     | `320`   | `String`        | `parseInt(raw, 10)` | `!isNaN(v) && v >= 320 && v <= 440` |
| `sidebar-collapsed` | `false` | `v ? '1' : '0'` | `raw === '1'`       | (none)                              |

## useTheme

Manages dark/light theme with localStorage persistence and system preference detection.

```typescript
type Theme = 'light' | 'dark';

function useTheme(): {
	theme: Theme;
	isDark: boolean;
	toggleTheme: (newTheme?: Theme) => void;
	mounted: boolean;
};
```

**Initialization Order**:

1. Starts with `'light'` on the server (safe for SSR)
2. In the browser, the initial state reads the stored theme preference from `localStorage`
3. Falls back to `window.matchMedia('(prefers-color-scheme: dark)')` system preference
4. Applies theme by adding/removing the `dark` class on `document.documentElement`

**Storage**: Uses the key `theme` in `localStorage`, storing the raw string `'light'` or `'dark'`.

The `mounted` boolean allows components to avoid rendering theme-dependent UI until the actual theme is known, preventing flash of incorrect theme.
