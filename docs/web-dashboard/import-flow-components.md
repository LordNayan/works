---
id: import-flow-components
title: Import Flow Components
sidebar_label: Import Flow
sidebar_position: 27
---

# Import Flow Components

## Overview

The import flow components implement a multi-step wizard for importing works from external sources (URLs or git repositories) into Ever Works. The flow supports two modes: "import" (copy data into a new repository) and "link existing" (connect to an already-existing Ever Works repository). All components live in `apps/web/src/components/works/import/` and are exported through a barrel `index.ts`.

## Architecture

```
Import Flow (multi-step wizard)
│
├── Step 'source': ImportSourceStep
│   ├── Source method selection (URL or Repository)
│   ├── URL input
│   ├── RepositorySelector (from git provider)
│   └── Analyze button → analyzeRepository
│
├── Step 'analyzing': spinner while the analysis runs
│
├── Step 'choose_mode' (data repositories only): ImportModeSelector
│   ├── ModeOption: "Import & Copy" (creates new repos)
│   └── ModeOption: "Link Existing" (connects to existing repo) → analyzeForLinking
│
├── Step 'configure' (Import mode): ImportConfigureStep
│   ├── Detected format display
│   ├── Work name input
│   ├── SlugConflictWarning (if slug exists)
│   ├── Sync toggle (Switch component, for awesome_readme type)
│   ├── Pipeline and provider selection (for awesome_readme type)
│   ├── Organization selector
│   └── Import button → importWork
│
└── Link mode: LinkExistingConfirm (dialog over the 'choose_mode' step)
    ├── Repo status display (data, markdown, website)
    ├── Missing repo warnings
    └── Confirm link → importWork with sourceType 'link_existing'
```

The parent component, `WorkImportForm` (`apps/web/src/components/works/WorkImportForm.tsx`), orchestrates step transitions, holding the current step (`'source' | 'analyzing' | 'choose_mode' | 'configure'`) and the accumulated form state. Each step component receives its data via props and communicates back through callbacks.

## Components

### ImportSourceStep

**File:** `apps/web/src/components/works/import/ImportSourceStep.tsx`

| Prop                   | Type                                      | Description                               |
| ---------------------- | ----------------------------------------- | ----------------------------------------- |
| `sourceMethod`         | `'url' \| 'repository'`                   | Selected source method                    |
| `onSourceMethodChange` | `(method: 'url' \| 'repository') => void` | Called when the user picks a method       |
| `sourceUrl`            | `string`                                  | URL typed or taken from the selected repo |
| `onSourceUrlChange`    | `(url: string) => void`                   | Called when the URL input changes         |
| `onRepositorySelect`   | `(repo: GitRepo) => void`                 | Called when a repository is picked        |
| `onAnalyze`            | `() => void`                              | Called by the "Analyze Repository" button |
| `onCancel`             | `() => void`                              | Called by the Cancel button               |
| `gitProvider`          | `string?`                                 | Git provider used by `RepositorySelector` |
| `isPending`            | `boolean`                                 | Whether analysis is in progress           |

The first step in the import flow. It presents two source methods in a two-column layout:

1. **URL source** ("Paste URL") - A text input for pasting a repository URL. The supported formats (Data Repository, Awesome List) are listed below it.
2. **Repository source** ("My Repositories") - A `RepositorySelector` component that connects to the user's git provider (via their OAuth connection) and lets them browse and select a repository from their account.

The "Analyze Repository" button is disabled while the URL is empty. When the user clicks it, `WorkImportForm` calls the `analyzeRepository(sourceUrl, gitProvider)` server action for both methods: picking a repository fills `sourceUrl` with its URL. The results include the detected format type, repository metadata, item and category counts, and any slug conflict.

```tsx
<ImportSourceStep
	sourceMethod={sourceMethod}
	onSourceMethodChange={setSourceMethod}
	sourceUrl={sourceUrl}
	onSourceUrlChange={setSourceUrl}
	onRepositorySelect={handleRepositorySelect}
	onAnalyze={handleAnalyze}
	onCancel={() => router.back()}
	gitProvider={gitProvider}
	isPending={isPending}
/>
```

### ImportModeSelector

**File:** `apps/web/src/components/works/import/ImportModeSelector.tsx`

| Prop             | Type                                                                          | Description                          |
| ---------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| `repoInfo`       | `{ owner: string; repo: string; itemCount?: number; categoryCount?: number }` | Shown above the cards                |
| `onSelectMode`   | `(mode: ImportMode) => void`                                                  | Callback when a mode is chosen       |
| `disabled`       | `boolean?`                                                                    | Disables both cards                  |
| `hasWriteAccess` | `boolean?`                                                                    | `false` hides the Link Existing card |

Presents two mode cards side by side:

| Mode          | Value             | Description                                                                                |
| ------------- | ----------------- | ------------------------------------------------------------------------------------------ |
| Import & Copy | `'import'`        | Creates a new Ever Works repository with the imported data. The original source is copied. |
| Link Existing | `'link_existing'` | Connects to an existing Ever Works repository structure without copying data.              |

Each mode is rendered as a `ModeOption` card with an icon, title, and description. The cards are styled as selectable options with a border highlight on hover.

The mode step is only shown for a data repository (a detected `data_repo`, or a related data repository found by the analysis). The `link_existing` card is hidden when the analysis reports no write access to the data repository (`hasDataRepoWriteAccess: false`).

```typescript
type ImportMode = 'import' | 'link_existing';
```

```tsx
<ImportModeSelector
	repoInfo={{
		owner: analysisResult?.owner || '',
		repo: analysisResult?.repo || '',
		itemCount: analysisResult?.structure?.itemCount,
		categoryCount: analysisResult?.structure?.categoryCount
	}}
	onSelectMode={handleModeSelect}
	disabled={isPending}
	hasWriteAccess={analysisResult?.hasDataRepoWriteAccess}
/>
```

### ImportConfigureStep

**File:** `apps/web/src/components/works/import/ImportConfigureStep.tsx`

| Prop                                                         | Type                                                                                      | Description                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------- |
| `analysisResult`                                             | `AnalyzeRepositoryResponseDto \| null`                                                    | Results from the analysis step                |
| `sourceUrl`                                                  | `string`                                                                                  | Source URL, used in the attribution note      |
| `workName`, `onWorkNameChange`                               | `string`, `(name: string) => void`                                                        | Work name input                               |
| `manualSourceType`, `onManualSourceTypeChange`               | `'data_repo' \| 'awesome_readme' \| null`, setter                                         | Manual format when detection failed           |
| `sync`, `onSyncChange`                                       | `boolean`, setter                                                                         | Sync toggle                                   |
| `restoreWorksConfig`, `onRestoreWorksConfigChange`           | `boolean`, setter                                                                         | Restore `.works/works.yml` settings           |
| `awesomeReadmeImportMode`, `onAwesomeReadmeImportModeChange` | `'clone' \| 'reuse_source'`, setter                                                       | Clone the list or reuse the source repository |
| `gitProvider`                                                | `string?`                                                                                 | Git provider for the organization selector    |
| `owner`, `onOwnerChange`                                     | `string`, `(value: string, isOrganization: boolean) => void`                              | Destination account                           |
| `isPending`                                                  | `boolean`                                                                                 | Whether import is in progress                 |
| `onBack`                                                     | `() => void`                                                                              | Back button                                   |
| `onImport`                                                   | `(providers?: Record<string, string>, enrichmentConfig?: ImportEnrichmentConfig) => void` | Callback when import is confirmed             |

The configuration step for the "import" mode. It renders multiple sections:

1. **Detected type display** - Shows the auto-detected format (`data_repo`, `awesome_readme` or `works_config`) as a badge with a preview of items, categories, schedule and providers. If detection failed, a manual format selector is shown as a fallback.

2. **Work name** - An `Input` field for naming the new work. Pre-filled from the analysis result.

3. **Slug conflict warning** - If the analysis reports a slug conflict with an existing repository, a `SlugConflictWarning` component is rendered with a suggested alternative.

4. **Research options** - Only shown for `awesome_readme` type imports: clone the list or reuse the source repository, and an expansion factor (1.5, 2, 2.5 recommended, 3 or 5).

5. **Sync toggle** - Only shown for `awesome_readme` type imports. A `Switch` component to enable/disable automatic syncing with the source repository.

6. **Works config restore** - When the source has a `.works/works.yml` and the detected type is not `works_config`, a `Switch` to restore its settings.

7. **Pipeline and provider selection** - Only shown for `awesome_readme` type imports. A `ProviderSelectionSection` limited to the `agent-pipeline` and `claude-code` pipelines.

8. **Organization selector** - An `OrganizationSelector` for the destination account (personal or organization).

9. **Attribution note** - Informational text about source attribution.

10. **Back and Import buttons** - "Import Work" calls `onImport`, and `WorkImportForm` then calls the `importWork` server action with the configured options.

```tsx
<ImportConfigureStep
	analysisResult={analysisResult}
	sourceUrl={sourceUrl}
	workName={workName}
	onWorkNameChange={setWorkName}
	// ...sync, restore, format, owner props
	isPending={isPending}
	onBack={handleBack}
	onImport={handleImport}
/>
```

### SlugConflictWarning

**File:** `apps/web/src/components/works/import/SlugConflictWarning.tsx`

| Prop                 | Type                              | Description                                                    |
| -------------------- | --------------------------------- | -------------------------------------------------------------- |
| `conflictingRepos`   | `string[]`                        | List of conflicting repository names/slugs                     |
| `suggestedSlug`      | `string`                          | Automatically generated alternative slug                       |
| `onAcceptSuggestion` | `(suggestedName: string) => void` | Called with a name built from the suggested slug (`My Work 2`) |

An amber-colored warning banner displayed when the desired work slug already exists. It shows:

- A warning icon with explanatory text.
- The list of conflicting repository names.
- A clickable button ("Use "{slug}" instead") to apply the suggested alternative slug.

```tsx
<SlugConflictWarning
	conflictingRepos={['my-work', 'my-work-data']}
	suggestedSlug="my-work-2"
	onAcceptSuggestion={(name) => onWorkNameChange(name)}
/>
```

### LinkExistingConfirm

**File:** `apps/web/src/components/works/import/LinkExistingConfirm.tsx`

| Prop           | Type                               | Description                                                      |
| -------------- | ---------------------------------- | ---------------------------------------------------------------- |
| `open`         | `boolean`                          | Whether the dialog is open                                       |
| `onOpenChange` | `(open: boolean) => void`          | Opens or closes the dialog (Cancel closes it)                    |
| `repoStatus`   | `{ data; markdown; website }`      | `RelatedRepoStatus` of each repository, from `analyzeForLinking` |
| `onConfirm`    | `(createMissing: boolean) => void` | Callback when link is confirmed                                  |
| `isLoading`    | `boolean?`                         | Whether linking is in progress                                   |

A confirmation dialog for the "link existing" mode. It displays the status of each repository type:

| Repository    | Status Indicators                                |
| ------------- | ------------------------------------------------ |
| Data repo     | Found (green check) or Not found (amber warning) |
| Markdown repo | Found (green check) or Not found (amber warning) |
| Website repo  | Found (green check) or Not found (amber warning) |

If the markdown or website repository is missing, the dialog offers two options:

1. **Continue without** - Links only the found repositories (`onConfirm(false)`).
2. **Create missing** - Creates the missing repositories as part of the link operation (`onConfirm(true)`).

When all are found, a single "Link repositories" button calls `onConfirm(false)`.

```tsx
<LinkExistingConfirm
	open={showLinkConfirm}
	onOpenChange={setShowLinkConfirm}
	repoStatus={linkAnalysis.relatedRepos}
	onConfirm={handleLinkConfirm}
	isLoading={isPending}
/>
```

## Implementation Details

### Analysis Flow

The analysis step calls server actions that hit the backend API:

1. **`analyzeRepository(url, gitProvider)`** - For both source methods. The backend reads the repository files through the git provider, detects the format, counts items, checks slug conflicts, and returns metadata.
2. **`analyzeForLinking(url, gitProvider)`** - When the user picks Link Existing. Checks the repo's Ever Works structure (data repo, markdown repo, website repo) and write access.

The analysis result (`AnalyzeRepositoryResponseDto`) contains:

```typescript
interface AnalyzeRepositoryResponseDto {
	sourceUrl: string; // Source repository URL
	owner: string;
	repo: string;
	detectedType: ImportSourceType | null; // 'data_repo', 'awesome_readme', 'works_config', ...
	structure?: { hasReadme: boolean; itemCount?: number; categoryCount?: number /* ... */ };
	worksConfig?: WorksConfigSnapshot; // From .works/works.yml
	relatedDataRepo?: { name: string; owner: string }; // Shows the mode step
	baseSlug?: string;
	slugConflict?: { hasConflict: boolean; conflictingRepos: string[]; suggestedSlug: string };
	hasDataRepoWriteAccess?: boolean; // false hides link_existing
	error?: string;
	// ...isPublic, requiresAuth
}
```

### Import vs Link

The two modes result in different server action calls:

- **Import** calls `importWork` which clones the source, parses the content, creates a new Ever Works work structure, and optionally sets up sync.
- **Link** calls `importWork` with `sourceType: 'link_existing'` and `createMissingRepos`, connecting the work to already-existing repos without copying data.

### Slug Generation

Work slugs are auto-generated from the work name using a kebab-case transformation. If a conflict is detected (the slug or its variants like `slug-data` or `slug-website` already exist), the `SlugConflictWarning` is displayed and a numeric suffix is suggested (e.g., `my-work-2`, up to `-10`, then a timestamp suffix).

## Styling & Theming

| Element             | Classes                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| Step container      | `space-y-6` with card-like sections                                                   |
| Source method cards | `p-5 rounded-xl border border-card-border cursor-pointer hover:border-button-primary` |
| Active source card  | `border-button-primary shadow-sm`                                                     |
| Mode option cards   | `border rounded-lg p-6` with `hover:border-primary/50` and selection states           |
| Selected mode       | `border-primary bg-primary/5`                                                         |
| Warning banner      | `bg-amber-50 border border-amber-200 rounded-lg p-4` with amber text                  |
| Status indicators   | Green check (`text-green-500`) or amber warning (`text-amber-500`)                    |

The import flow uses generous spacing (`space-y-6`, `gap-4`) for readability and clear visual separation between configuration sections.

## Usage Examples

### Complete Import Flow Page

The real page is `WorkImportForm` (`apps/web/src/components/works/WorkImportForm.tsx`). Trimmed:

```tsx
'use client';

import { useState, useTransition } from 'react';
import {
	ImportSourceStep,
	ImportModeSelector,
	ImportConfigureStep,
	LinkExistingConfirm
} from '@/components/works/import';

type ImportStep = 'source' | 'analyzing' | 'choose_mode' | 'configure';

export function WorkImportForm({ gitProvider, deployProvider }: WorkImportFormProps) {
	const [step, setStep] = useState<ImportStep>('source');
	const [isPending, startTransition] = useTransition();
	// ...source, analysis, name, sync, owner and link state

	return (
		<div className="space-y-6">
			{step === 'source' && <ImportSourceStep onAnalyze={handleAnalyze} /* ... */ />}
			{step === 'choose_mode' && (
				<div className="space-y-6">
					<ImportModeSelector onSelectMode={handleModeSelect} /* ... */ />
					{linkAnalysis && (
						<LinkExistingConfirm
							open={showLinkConfirm}
							onOpenChange={setShowLinkConfirm}
							repoStatus={linkAnalysis.relatedRepos}
							onConfirm={handleLinkConfirm}
							isLoading={isPending}
						/>
					)}
				</div>
			)}
			{step === 'configure' && <ImportConfigureStep onImport={handleImport} /* ... */ />}
		</div>
	);
}
```

## Related Components

- [Work Detail Components](./work-detail-components.md) - The detail view that displays after import completes
- [Server Actions Deep Dive](./server-actions-deep-dive.md) - analyzeRepository, analyzeForLinking, importWork actions
- [Settings Components](./settings-components.md) - GitProviderConnections needed for repository-based imports
- [UI Component Library](./ui-component-library.md) - Input, Button, Dialog, Switch used throughout the flow
