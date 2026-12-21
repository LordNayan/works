---
id: subscriptions
title: Subscriptions & Billing API
sidebar_label: Subscriptions
sidebar_position: 7
---

# Subscriptions & Billing API

The subscriptions module manages plan tiers, cadence allowances, usage-based billing, and plan assignment for users. It is split across two layers: the **API controller** (`apps/api/src/subscriptions/`) exposes REST endpoints, while the **agent package** (`packages/agent/src/subscriptions/`) contains core business logic, plan seeding, and the billing provider abstraction.

## Architecture Overview

```
apps/api/src/subscriptions/
  subscriptions.controller.ts   # REST endpoints (GET/POST /api/subscriptions/plan, GET /api/subscriptions/plans)
  subscriptions.module.ts       # NestJS module wiring

packages/agent/src/subscriptions/
  subscription.service.ts       # Plan resolution, cadence allowances, plan assignment
  usage-ledger.service.ts       # Pay-per-use tracking and billing provider integration
  billing/
    billing.provider.ts         # Abstract billing provider + ManualBillingProvider
  subscriptions.module.ts       # Agent-level module
  index.ts                      # Public barrel exports
```

## Subscription Plans

Plans are seeded automatically on module initialization via `SubscriptionService.onModuleInit()`. Six plans are defined: three cloud tiers and three self-hosted editions:

| Plan                  | Code                    | Max Works | Allowed Cadences                       | Monthly Price | Overage/Run |
| --------------------- | ----------------------- | --------- | -------------------------------------- | ------------- | ----------- |
| **Free**              | `free`                  | 1         | All seven cadences \*                  | $0            | $10         |
| **Pro**               | `standard`              | 5         | Monthly, Weekly, Daily, Every 12 hours | $49           | $8          |
| **Unlimited**         | `premium`               | 15        | All seven cadences                     | $499          | $0          |
| **Community Edition** | `selfhosted_community`  | Unlimited | All seven cadences                     | $0            | $0          |
| **Pro Edition**       | `selfhosted_pro`        | 5         | Monthly, Weekly, Daily, Every 12 hours | $49           | $8          |
| **Unlimited Edition** | `selfhosted_enterprise` | 15        | All seven cadences                     | $499          | $0          |

The seven cadences are monthly, weekly, daily, every 12 hours, every 8 hours, every 3 hours and hourly. The self-hosted
editions are licences for the buyer's own deployment: `POST /api/subscriptions/plan` refuses them, and
`GET /api/subscriptions/plans` lists them apart, under `licences`.

> \* Currently all cadences are enabled for the Free plan during the early-access period.
>
> Prices as of the 2026-10-05 repricing (annual: $408 / $4,188). Cloud paid plans start with a
> 90-day free trial (first subscription only); self-hosted editions are charged at purchase.

Each plan is stored as a `SubscriptionPlan` entity with fields: `code`, `displayName`, `hosting` (`cloud` or `selfhosted`), `maxWorks`, `allowedCadences`, `monthlyPrice`, `annualPrice`, `lifetimePrice`, `seatsIncluded`, `seatMonthlyPrice`, `monthlyCredits`, `overagePricePerRun`, `currency`, and `active`.

## REST Endpoints

All endpoints require [authentication](./authentication.md).

### GET `/api/subscriptions/plan`

Retrieve the current user's subscription plan and cadence allowances.

**Response (subscriptions enabled):**

```json
{
	"status": "success",
	"enabled": true,
	"plan": {
		"code": "free",
		"name": "Free",
		"allowedCadences": [
			{ "cadence": "monthly", "allowed": true, "payPerUse": false },
			{ "cadence": "weekly", "allowed": true, "payPerUse": false },
			{ "cadence": "daily", "allowed": true, "payPerUse": false },
			{ "cadence": "every_12_hours", "allowed": true, "payPerUse": false },
			{ "cadence": "every_8_hours", "allowed": true, "payPerUse": false },
			{ "cadence": "every_3_hours", "allowed": true, "payPerUse": false },
			{ "cadence": "hourly", "allowed": true, "payPerUse": false }
		]
	}
}
```

`allowedCadences` always lists all seven cadences. A cadence the plan does not include has `allowed: false`,
`payPerUse: true` and a `reason` that names the plan to upgrade to.

**Response (subscriptions disabled):**

```json
{
	"status": "success",
	"enabled": false,
	"plan": { "code": "free", "name": "Free" }
}
```

### GET `/api/subscriptions/plans`

List the active plans for the plan switcher. It also answers when subscriptions are disabled.

**Response:**

```json
{
  "status": "success",
  "enabled": true,
  "currentPlanCode": "free",
  "plans": [...],
  "licences": [...]
}
```

`plans` holds the cloud plans and `licences` the self-hosted editions. Each entry has `code`, `name`, `hosting`,
`maxWorks`, `allowedCadences`, `monthlyPrice`, `annualPrice` (the yearly total), `lifetimePrice`, `seatsIncluded`,
`seatMonthlyPrice`, `monthlyCredits`, `overagePricePerRun`, `currency`, `isCurrent` and `dailyFreeCredits`. A licence
entry also has `owned`, and its `isCurrent` is always `false`. When subscriptions are disabled, `currentPlanCode` is
`free`.

### POST `/api/subscriptions/plan`

Self-service plan change for the user. Only a free plan can be set this way; a paid plan is activated through billing.

**Request body:**

```json
{
	"planCode": "free"
}
```

Valid values for `planCode`: `free`, `standard`, `premium`, `selfhosted_community`, `selfhosted_pro`,
`selfhosted_enterprise` (validated via `SubscriptionPlanCode` enum).

**Response:**

```json
{
  "status": "success",
  "enabled": true,
  "plan": {
    "code": "free",
    "name": "Free",
    "allowedCadences": [...]
  }
}
```

Returns `400 Bad Request` if subscriptions are disabled.

| Status | When                                                                                      |
| ------ | ----------------------------------------------------------------------------------------- |
| `403`  | The plan is paid (`monthlyPrice` above 0), or it is a self-hosted edition                 |
| `404`  | No plan with that code exists                                                             |
| `409`  | The user still has an active paid subscription with the payment provider: cancel it first |

## SubscriptionService

The core service in `packages/agent/src/subscriptions/subscription.service.ts` provides:

| Method                         | Description                                                            |
| ------------------------------ | ---------------------------------------------------------------------- |
| `isEnabled()`                  | Checks the global `config.subscriptions.isEnabled()` flag              |
| `resolvePlanForUser(user)`     | Returns the active plan: subscription > user default > global default  |
| `getCadenceAllowances(user)`   | Returns all cadences with `allowed`, `payPerUse`, and upgrade `reason` |
| `assignPlanToUser(user, code)` | Sets the user's `defaultPlanId` to the matching plan                   |
| `summarizePlan(user)`          | Combines plan + allowances + enabled flag into one response            |
| `requiresUsageBilling()`       | Determines if a cadence/plan combo requires pay-per-use billing        |
| `getDefaultCadence(plan)`      | Returns the highest-frequency cadence allowed by the plan              |
| `seedPlans()`                  | Upserts all plan definitions on startup                                |

### Plan Resolution Order

1. Active `UserSubscription` (if one exists and its plan is not a self-hosted edition)
2. User's `defaultPlan` field
3. Global default from `config.subscriptions.getDefaultPlanCode()` (a self-hosted edition is refused there)
4. Fallback to `FREE`

When subscriptions are disabled, steps 1 and 2 are skipped.

## Usage Ledger Service

`UsageLedgerService` records pay-per-use charges when a work generation runs on a cadence not included in the user's plan.

```typescript
await usageLedgerService.recordUsage({
	userId: 'user-123',
	workId: 'dir-456',
	schedule: workSchedule,
	triggerType: UsageLedgerTriggerType.SCHEDULED,
	billingMode: WorkScheduleBillingMode.USAGE,
	generationHistoryId: 'gen-789'
});
```

The service:

1. Checks if subscriptions are enabled and billing mode is `USAGE`
2. Reads the per-use price from `config.subscriptions.getPayPerUsePriceCents()`
3. Records an entry in the `UsageLedgerRepository`
4. Calls `billingProvider.recordUsageCharge(entry)` for external gateway forwarding

## Billing Provider

The `BillingProvider` is an abstract class. Its two methods used by the usage ledger are:

| Method                     | Description                                                       |
| -------------------------- | ----------------------------------------------------------------- |
| `getDefaultCurrency()`     | Returns the default currency string (e.g., `"usd"`)               |
| `recordUsageCharge(entry)` | Optional hook for forwarding charges to Stripe or another gateway |

The class also carries the checkout, payment-method, subscription, metering and webhook methods of the payment provider.

The module binds `StripeBillingProvider` when `STRIPE_SECRET_KEY` is set, and `ManualBillingProvider` otherwise. `ManualBillingProvider` reads the currency from `config.billing.getDefaultCurrency()`, does not forward charges externally, and every method that moves money throws `BillingProviderNotConfiguredError`. Neither provider overrides `recordUsageCharge()`.

## Configuration

The subscriptions system reads from the application config:

| Config Key                                      | Description                               |
| ----------------------------------------------- | ----------------------------------------- |
| `config.subscriptions.isEnabled()`              | Master toggle for the subscription system |
| `config.subscriptions.getDefaultPlanCode()`     | Default plan code for new users           |
| `config.subscriptions.getPayPerUsePriceCents()` | Cost per overage run in cents             |
| `config.billing.getDefaultCurrency()`           | Currency for all billing operations       |

## Module Registration

The API module imports `AgentSubscriptionsModule` and `AuthModule`:

```typescript
@Global()
@Module({
	imports: [AuthModule, AgentSubscriptionsModule],
	controllers: [SubscriptionsController, CreditsController, CostsController]
	// providers and exports: token bindings for run costs, the credits precheck, plan run limits and seats
})
export class SubscriptionsModule {}
```

The agent-level `SubscriptionsModule` provides `SubscriptionService`, `UsageLedgerService`, and `BillingProvider` to any consumer.
