---
id: schedule-ui
title: Scheduling Interface
sidebar_label: Schedule UI
sidebar_position: 20
---

# Scheduling Interface

The Schedule UI enables users to configure automated, recurring work generation runs. It provides controls for enabling/disabling automation, selecting cadence, managing billing modes, configuring failure thresholds, and triggering immediate runs.

## Component Hierarchy

```
WorkSchedulePage (server component)
  |
  +-- WorkScheduleHeader
  |     +-- Page title
  |     +-- Subtitle with work name
  |
  +-- WorkScheduleCard
        |
        +-- ScheduleStateCard (load error, no schedule, or schedule not available)
        |     +-- Repeat icon
        |     +-- Empty state title + description
        |     +-- Refresh button
        |
        +-- ScheduleForm (if schedule exists)
              +-- Header (title + subtitle + start/stop automation icon button)
              +-- Summary chips (status, next run, last run, failures)
              +-- ActiveProvidersBar (active AI/pipeline providers)
              +-- Form fields (2-column grid):
              |     +-- Cadence selector (hourly to monthly, 7 options)
              |     +-- Max failures input (1-10)
              |     +-- Pipeline override selector (optional)
              |     +-- Billing mode selector (subscription/usage, if subscriptions are enabled)
              |     +-- Create Pull Request toggle
              +-- Action buttons: Save changes, Start/Stop Automation, Run now
```

## Key Components

### WorkScheduleHeader

**File**: `apps/web/src/components/works/detail/schedule/WorkScheduleHeader.tsx`

A simple header card displaying the page title and a subtitle personalized with the work name.

### WorkScheduleCard

**File**: `apps/web/src/components/works/detail/schedule/WorkScheduleCard.tsx`

The main schedule management component. If the schedule failed to load or no schedule exists, it shows an empty state with a refresh button. It shows the same state when nothing is saved yet and the feature is off (`featureEnabled`) or the work cannot enable it (`canEnable`), with `blockingReason` as the text. Otherwise, it renders the full `ScheduleForm`, read-only when `featureEnabled` is false.

```typescript
type WorkScheduleCardProps = {
	schedule: WorkScheduleDto | null;
	errorMessage?: string | null;
	pipelineProviders?: ProviderOption[];
	activeProviders?: ResolvedProvider[];
};
```

### ScheduleForm

The core form component (internal to `WorkScheduleCard`) that manages all schedule configuration.

**Data Model**:

```typescript
interface WorkScheduleDto {
	status: WorkScheduleStatus; // DISABLED | ACTIVE | PAUSED | CANCELED
	featureEnabled: boolean;
	canEnable: boolean;
	blockingCode?: string; // e.g. 'INITIAL_WORK_SETUP_REQUIRED'
	blockingReason?: string;
	cadence: WorkScheduleCadence | null; // HOURLY | EVERY_3_HOURS | EVERY_8_HOURS | EVERY_12_HOURS | DAILY | WEEKLY | MONTHLY
	billingMode: WorkScheduleBillingMode; // SUBSCRIPTION | USAGE
	nextRunAt: string | null; // ISO datetime
	lastRunAt: string | null; // ISO datetime
	lastRunStatus: GenerateStatusType | null;
	failureCount: number;
	maxFailureBeforePause: number; // default: 3
	alwaysCreatePullRequest: boolean;
	providerOverrides?: ProvidersDto | null; // pipeline, ai, search, ...
	allowedCadences: { cadence: WorkScheduleCadence; allowed: boolean; reason?: string; payPerUse?: boolean }[];
	subscriptionsEnabled: boolean;
	planCode?: string; // e.g. 'free', 'standard', 'premium'
}
```

## Form Fields

### Summary Chips

Four read-only summary cards displayed at the top of the form:

| Chip     | Value Source                                     |
| -------- | ------------------------------------------------ |
| Status   | `schedule.status` mapped to localized label      |
| Next Run | `schedule.nextRunAt` rendered via `ShowDateTime` |
| Last Run | `schedule.lastRunAt` rendered via `ShowDateTime` |
| Failures | `failureCount / maxFailureBeforePause` ratio     |

### Automation Toggle

A "Start Automation" / "Stop Automation" button, plus an icon button in the form header, that enables or disables the schedule. It saves at once: starting sends `enable: true` with `runImmediately: true` and opens the generator page with `?starting=1`. When enabled, the schedule will execute at the configured cadence.

### Cadence Selector

A `Select` dropdown with seven options. The next run time is computed by `calculateNextRun` in `WorkScheduleService`, counting from a saved change or a finished run:

| Cadence          | Next Run                                 | Description    |
| ---------------- | ---------------------------------------- | -------------- |
| `HOURLY`         | Start of the next hour                   | Every hour     |
| `EVERY_3_HOURS`  | 3 hours later, at the start of the hour  | Every 3 hours  |
| `EVERY_8_HOURS`  | 8 hours later, at the start of the hour  | Every 8 hours  |
| `EVERY_12_HOURS` | 12 hours later, at the start of the hour | Every 12 hours |
| `DAILY`          | 1 day later                              | Every day      |
| `WEEKLY`         | 7 days later                             | Every week     |
| `MONTHLY`        | 1 month later                            | Every month    |

When subscriptions are enabled, cadence options are restricted by the user's plan. Disallowed cadences are rendered as disabled options. A `HelperPill` displays whether the selected cadence is allowed on the current plan or requires usage-based billing.

### Billing Mode (Subscription-Only)

Visible only when `subscriptionsEnabled` is `true`:

| Mode           | Description                                          |
| -------------- | ---------------------------------------------------- |
| `SUBSCRIPTION` | Runs are included in the subscription plan allowance |
| `USAGE`        | Runs are billed per execution (pay-as-you-go)        |

If the selected cadence is not allowed on the current plan, the billing mode must be set to `USAGE`.

### Max Failures Before Pause

A numeric `Input` field (range: 1-10) controlling how many consecutive failures are tolerated before the schedule is automatically paused. Displays as `{failureCount}/{maxFailureBeforePause}` in the summary.

### Pipeline Override

Visible when there is more than one pipeline provider. Allows overriding the default pipeline for scheduled runs:

```typescript
interface ProviderOption {
	id: string;
	name: string;
	configured: boolean;
}
```

Unconfigured providers are shown but disabled in the dropdown. The "Use last run settings" option sends no override, so scheduled runs use the same pipeline as the last manual generation.

### Create Pull Request Toggle

A `Switch` controlling whether scheduled generation runs create a git pull request for review rather than committing directly.

## Action Buttons

| Button                  | Action                                        | Disabled When                                                                 |
| ----------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| Run now                 | `runWorkSchedule(workId)`                     | Loading, read-only, schedule status is not ACTIVE, or a generation is running |
| Save changes            | `updateWorkSchedule(workId, formData)`        | Loading or read-only                                                          |
| Start / Stop Automation | `updateWorkSchedule(workId, { enable, ... })` | Loading or read-only                                                          |

Run now and a started automation open the generator page with `?starting=1`. Saving and the automation toggle share the `isSaving` transition; Run now uses `isRunning`.

## State Management

```
WorkScheduleCard
  |
  +-- ScheduleForm
        |-- form.enable: boolean
        |-- form.cadence: WorkScheduleCadence
        |-- form.billingMode: WorkScheduleBillingMode
        |-- form.maxFailureBeforePause: number
        |-- form.alwaysCreatePullRequest: boolean
        |-- form.pipelineOverride: string | undefined
        |-- dirty: boolean
        |-- isSaving: boolean (useTransition)
        |-- isRunning: boolean (useTransition)
```

`ScheduleForm` builds the initial form state from the `schedule` prop. The inner `ScheduleFormContent` is keyed by the schedule's saved values, so it remounts with fresh state whenever they change.

## Background Task Integration

The schedule dispatcher runs as a Trigger.dev cron task defined in `packages/tasks/src/tasks/trigger/work-schedule-dispatcher.task.ts`:

```typescript
const interval = Math.min(60, Math.max(1, config.subscriptions.getDispatchIntervalMinutes()));
const cronExpression = `*/${interval} * * * *`;

export const workScheduleDispatcherTask = schedules.task({
	id: 'work-schedule-dispatcher',
	cron: cronExpression, // configurable interval, 1 to 60 minutes
	run: async () => {
		const appContext = await NestFactory.createApplicationContext(TriggerInternalModule);
		const dispatcher = appContext.get(WorkScheduleDispatcherService);
		const summary = await dispatcher.dispatchDue();
		return { intervalMinutes: interval, ...summary };
	}
});
```

This cron task checks for due schedules and dispatches generation tasks at the configured interval.

## Related API Endpoints

| Action          | Server Action Function                              | HTTP Method |
| --------------- | --------------------------------------------------- | ----------- |
| Update schedule | `updateWorkSchedule(workId, formData)`              | PUT         |
| Run immediately | `runWorkSchedule(workId)`                           | POST        |
| Cancel schedule | `cancelWorkSchedule(workId)` (no button in this UI) | DELETE      |

## Internationalization

All strings use `next-intl` under these namespaces:

- `dashboard.workDetail.schedule.page` -- page header title and subtitle
- `dashboard.workDetail.schedule.card` -- form labels, summaries, actions, cadence labels, billing labels, error messages, success messages
- `dashboard.workDetail.schedule.card.cadence.*` -- cadence option labels (hourly, every_3_hours, every_8_hours, every_12_hours, daily, weekly, monthly)
- `dashboard.workDetail.schedule.card.plans.*` -- plan names (free/standard/premium/unmetered)

## Cross-References

- [Generation History](./history-ui.md) -- scheduled runs appear in history with status tracking
- [Logging & Aggregation](../devops/logging-aggregation.md) -- TriggerLogger captures dispatcher logs
- [Performance Monitoring](../devops/performance-monitoring.md) -- schedule dispatch metrics
- [Items Management UI](./items-ui.md) -- generation creates/updates items
- [Deployment UI](./deployment-ui.md) -- deploy after automated generation
