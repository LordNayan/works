---
id: history-ui
title: Generation History
sidebar_label: History UI
sidebar_position: 18
---

# Generation History

The History UI displays a chronological record of all AI-powered work generation runs, including status, duration, item counts, token usage, and links to Trigger.dev run logs. It supports paginated loading for works with extensive generation histories.

## Component Hierarchy

```
WorkHistoryPage (server component)
  |
  +-- WorkHistoryPageClient
        |
        +-- Page header (title + subtitle)
        |
        +-- Activity filter (Select)
        |
        +-- HistoryEmptyState (if no entries)
        |
        +-- HistoryTable
        |     +-- Table header row
        |     +-- Table body rows (per entry)
        |           +-- Status badge (color-coded)
        |           +-- Trigger.dev run link
        |           +-- ShowDateTime component
        |           +-- Duration (formatted)
        |           +-- New / Updated / Total item counts
        |           +-- Token usage (formatted)
        |           +-- HistoryExpandedDetail (step logs, changes, warnings)
        |
        +-- Page controls (previous / next, if total > limit)
```

## Key Components

### WorkHistoryPageClient

**File**: `apps/web/src/components/works/detail/history/WorkHistoryPageClient.tsx`

The client-side container that manages paginated history loading.

```typescript
interface WorkHistoryPageClientProps {
	workId: string;
	initialHistory: WorkGenerationHistoryResponse | null;
}

interface WorkGenerationHistoryResponse {
	history: WorkGenerationHistoryEntry[];
	total: number;
	limit: number;
	offset: number;
}
```

**State Management**:

| State            | Type                                | Purpose                                                                   |
| ---------------- | ----------------------------------- | ------------------------------------------------------------------------- |
| `entries`        | `WorkGenerationHistoryEntry[]`      | Entries of the current page                                               |
| `total`          | `number`                            | Total count from server                                                   |
| `limit`          | `number`                            | Page size (default: 10)                                                   |
| `currentPage`    | `number`                            | Current page, starting at 1                                               |
| `activityFilter` | `HistoryActivityFilter`             | `all`, `generation`, `items`, `comparisons`, `taxonomy` or `community_pr` |
| `pageCache`      | `Record<string, CachedHistoryPage>` | Pages already loaded, keyed `filter:page`                                 |
| `isPending`      | `boolean`                           | Loading state via `useTransition`                                         |

**Pagination Flow**:

1. Initial data is provided by the server component via `initialHistory` prop
2. `totalPages` is computed as `Math.ceil(total / limit)`, and the page controls show when `total > limit`
3. Clicking previous or next calls `fetchWorkGenerationHistory(workId, { limit, offset: (page - 1) * limit, activityType })`
4. The returned entries replace the current page and are stored in `pageCache`
5. Changing the activity filter loads page 1 of that filter; a page already in `pageCache` is shown without a request

### HistoryTable

**File**: `apps/web/src/components/works/detail/history/HistoryTable.tsx`

A data table displaying generation run details with formatted metrics.

```typescript
interface HistoryTableProps {
	entries: WorkGenerationHistoryEntry[];
	locale: string;
}
```

**Table Columns**:

| Column        | Field                       | Formatting                           |
| ------------- | --------------------------- | ------------------------------------ |
| Run           | `status`, `triggerRunId`    | Color-coded badge + Trigger.dev link |
| Started At    | `startedAt` or `createdAt`  | `ShowDateTime` component             |
| Duration      | `durationInSeconds`         | `formatDuration()` (h/m/s)           |
| New Items     | `newItemsCount`             | Raw number                           |
| Updated Items | `updatedItemsCount`         | Raw number                           |
| Total Items   | `totalItemsCount`           | Raw number                           |
| Tokens        | `metrics.total_tokens_used` | `formatTokens()` (K/M suffix)        |

**Status Color Mapping**:

| Status                      | Badge Colors                           |
| --------------------------- | -------------------------------------- |
| `generating`                | Blue background, blue text             |
| `generated`                 | Emerald/green background, emerald text |
| `generated` with `warnings` | Amber background, amber text           |
| `error`                     | Red background, red text               |
| `cancelled`                 | Gray background, gray text             |

**Formatting Utilities**:

```typescript
// Duration: seconds -> human-readable
formatDuration(3661); // "1h 1m"
formatDuration(125); // "2m 5s"
formatDuration(45); // "45s"
formatDuration(0); // "\u2014" (em dash)

// Tokens: number -> compact notation
formatTokens(1500000); // "1.5M"
formatTokens(45000); // "45.0K"
formatTokens(500); // "500"

// Cost: number -> USD format (currently hidden in UI)
formatCost(0.0234); // "$0.0234"
```

### HistoryEmptyState

**File**: `apps/web/src/components/works/detail/history/HistoryEmptyState.tsx`

A centered empty state with a dashed border, title, and description text. Shown when no generation history exists for the work.

### WorkGenerationHistoryEntry

The data model for each history row:

```typescript
interface WorkGenerationHistoryEntry {
	id: string;
	status: 'generating' | 'generated' | 'error' | 'cancelled';
	startedAt?: string; // ISO datetime
	createdAt: string; // ISO datetime
	durationInSeconds?: number;
	newItemsCount: number;
	updatedItemsCount: number;
	totalItemsCount: number;
	triggerRunId?: string; // Links to Trigger.dev dashboard
	metrics?: {
		total_tokens_used?: number;
		total_cost?: number; // USD, currently hidden in UI
	};
	activityType: WorkHistoryActivityType; // 'generation', 'item_added', 'tag_change', ...
	changelog?: WorkChangelog | null; // summary and added / updated / removed entries
	logs?: GenerationStepLog[] | null; // step logs, shown in the expanded row
	warnings?: string[] | null;
	errorMessage?: string | null;
	triggeredBy?: 'user' | 'schedule' | 'api' | null; // badge for 'schedule' and 'api'
}
```

## Trigger.dev Integration

When a `triggerRunId` is present on a history entry and matches `^[a-zA-Z0-9_-]{1,128}$`, the table renders a clickable link to the Trigger.dev run dashboard:

```
https://cloud.trigger.dev/runs/{triggerRunId}
```

This provides deep observability into the generation pipeline:

- Step-by-step task execution timeline
- Structured log output from `TriggerLogger`
- Error details and stack traces for failed runs
- Duration breakdown by orchestration step

## State Management Pattern

```
Server Component (fetches initial history)
  |
  +-- WorkHistoryPageClient
        |-- entries: WorkGenerationHistoryEntry[]  (current page)
        |-- total: number                                (from server response)
        |-- currentPage: number                          (tracks the page shown)
        |-- pageCache: Record<string, CachedHistoryPage> (pages already loaded)
        |-- isPending: boolean                           (useTransition loading)
        |
        +-- HistoryTable (receives entries, keeps which rows are expanded)
        +-- HistoryEmptyState (stateless, conditional render)
```

The component shows one page at a time: the entries of a new page replace the previous ones, and each loaded page is kept in `pageCache` under its filter and page number. Going back to a page already loaded avoids refetching it.

## Related API Endpoints

| Action                    | Server Action Function                                                | HTTP Method              |
| ------------------------- | --------------------------------------------------------------------- | ------------------------ |
| Fetch history (paginated) | `fetchWorkGenerationHistory(workId, { limit, offset, activityType })` | GET `/works/:id/history` |

## Internationalization

All strings use `next-intl` with the namespace `dashboard.workDetail.history` (the "generated with warnings" label comes from `dashboard.workDetail.status`):

- `title`, `subtitle` -- page header
- `table.run`, `table.startedAt`, `table.duration`, `table.newItems`, `table.updatedItems`, `table.totalItems`, `table.tokens` -- column headers
- `status.generating`, `status.generated`, `status.error`, `status.cancelled` -- status labels
- `filters.*` -- activity filter options
- `pagination.showing` -- "Showing {from}-{to} of {total}" beside the page controls
- `activity.*`, `trigger.*`, `generationInfo.*`, `detail.*` -- activity labels, trigger badges, the run info popover and the expanded row
- `error` -- error toast message
- `empty.title`, `empty.description` -- empty state text

## Cross-References

- [Performance Monitoring](../devops/performance-monitoring.md) -- generation metrics in PostHog dashboards
- [Logging & Aggregation](../devops/logging-aggregation.md) -- TriggerLogger for task-level logs
- [Schedule UI](./schedule-ui.md) -- scheduled runs appear as history entries
- [Items Management UI](./items-ui.md) -- items created/updated during generation
