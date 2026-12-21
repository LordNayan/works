---
id: work-pages
title: Work Management Pages
sidebar_label: Work Pages
sidebar_position: 9
---

# Work Management Pages

Works are the core domain object in Ever Works. The web dashboard provides a comprehensive set of pages for creating, viewing, editing, and managing works. All work pages live under the `(dashboard)/works/` route group and require authentication.

## Route Structure

```
/[locale]/(dashboard)/works/
  page.tsx                          # Work list page
  works-client.tsx            # Client component for the list
  new/
    page.tsx                        # New work creation page
    campaign/page.tsx               # Start a campaign
  [id]/
    layout.tsx                      # Work detail layout (shared across sub-pages)
    page.tsx                        # Work overview/detail page
    activity/page.tsx               # Work activity feed
    agents/new/page.tsx             # New agent for this work
    builds/page.tsx                 # Builds (App Works)
    deploy/page.tsx                 # Deployment management
    generator/
      layout.tsx                    # Worker sub-tabs
      page.tsx                      # Item generation interface
      comparisons/
        page.tsx                    # Comparisons list
        [slug]/page.tsx             # Single comparison detail
      history/page.tsx              # Generation history log
      schedule/page.tsx             # Auto-generation schedule
    items/page.tsx                  # Item list management
    kb/                             # Knowledge Base workbench, documents, embed and review queue
    members/page.tsx                # Redirects to settings/members
    plugins/page.tsx                # Work plugin configuration
    pull-requests/page.tsx          # Open pull requests
    settings/
      page.tsx                      # Work settings
      members/page.tsx              # Team member management
      budgets-usage/page.tsx        # Budgets and usage
      app-spec/page.tsx             # App spec (App Works)
    tasks/page.tsx                  # Tasks for this work
    upstream/page.tsx               # Upstream sync (App Works)
```

## Work List Page

**Route**: `/works`

The list page displays all works owned by or shared with the current user.

**Server Component** (`page.tsx`):

- Fetches works via the `getWorks` server action
- Passes data to `WorksClient` component

**Client Component** (`works-client.tsx`):

- Search input with debounced filtering
- Card/kanban view toggle (pagination in card view only)
- Work cards showing name, description, item count, status
- A create composer at the top of the page; the empty state's button opens `/new`
- `/works?focus=search` focuses the search input (`Ctrl/Cmd+K` opens the command palette, which falls back to this URL)

## New Work Page

**Route**: `/works/new`

The page opens one of its flows from `?mode=ai|manual|import`, a `?prompt=` or a `?proposal=`. Without any of them it redirects to `/new`.

| Flow               | Description                                                                           |
| ------------------ | ------------------------------------------------------------------------------------- |
| **Create with AI** | User provides a name and prompt; AI generates work details and starts item generation |
| **Manual Create**  | Same form as Create with AI (`WorkAICreator`); only the entry point differs           |
| **Import**         | User provides a repository URL or selects from existing repos to import               |

Repository and App Works replace the AI form with their own forms (`RepositoryWorkForm`, `AppWorkForm`). Without managed git storage, creating a work needs a connected git provider: the error toast leaves the form filled and the Connect control sits on the same page.

**AI Creation Flow**:

1. User enters a work name and natural language prompt
2. Selects AI provider and optional providers (search, screenshot, content extractor, pipeline)
3. Calls `createWorkWithAI` server action
4. Returns immediately with `isGenerating: true` -- generation continues in background
5. Redirects to the new work's overview page (`/works/[id]`)

**Import Flow**:

1. User pastes a repository URL or browses their repositories via `getUserRepositories`
2. System analyzes the repository via `analyzeRepository` or `analyzeForLinking`
3. Supports three import source types: `data_repo`, `awesome_readme`, `link_existing`
4. Calls `importWork` server action with provider and organization settings

## Work Detail Layout

**Route**: `/works/[id]`
**File**: `[id]/layout.tsx`

The detail layout wraps all sub-pages with shared navigation:

- Fetches work data server-side
- Provides sub-navigation tabs for all work sections
- Passes the work context to child pages

**Sub-Navigation Tabs**:

| Tab           | Route                       | Description                                                                        |
| ------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| Overview      | `/works/[id]`               | Work stats and generation status                                                   |
| Activity      | `/works/[id]/activity`      | Work activity feed                                                                 |
| Items         | `/works/[id]/items`         | Manage work items (label follows the work kind; hidden when the kind has no items) |
| Tasks         | `/works/[id]/tasks`         | Tasks for this work                                                                |
| Pull requests | `/works/[id]/pull-requests` | Open pull requests across the work's repositories                                  |
| Memory        | `/works/[id]/kb`            | Knowledge Base                                                                     |
| Worker        | `/works/[id]/generator`     | Run item generation; sub-tabs Work, Schedule, History, Comparisons                 |
| Upstream      | `/works/[id]/upstream`      | Upstream sync (App Works with a fork or private copy)                              |
| Builds        | `/works/[id]/builds`        | Builds (kinds with the `builds` capability)                                        |
| Plugins       | `/works/[id]/plugins`       | Work-level plugin config                                                           |
| Deploy        | `/works/[id]/deploy`        | Website deployment                                                                 |
| Settings      | `/works/[id]/settings`      | Work configuration; sub-tabs General, Members, Budgets, App spec                   |

Tabs show only when the work kind and the user's role allow them. Members lives under Settings (`/works/[id]/settings/members`); Schedule, History and Comparisons live under Worker (`/works/[id]/generator/schedule`, `/generator/history`, `/generator/comparisons`).

## Work Overview Page

**Route**: `/works/[id]`

Displays a summary dashboard for the work:

- Work name, description, and creation date
- Item and category counts
- Generation status card
- Generation actions in the status card (start, stop, retry, regenerate, view items)
- Git provider connection status

## Items Page

**Route**: `/works/[id]/items`

Manages the work's item collection:

- Virtualized item grid or list with search and category filtering
- Add Item modal with AI-powered extraction from URL (`extractItemDetails`)
- Edit item metadata in a dialog
- Delete items with optional PR creation
- Screenshot capture for items via `captureScreenshot`
- Categories, Tags and Collections tabs (taxonomy CRUD actions)

**Server Actions Used**: `addItem`, `removeItem`, `updateItem`, `extractItemDetails`, `captureScreenshot`, `checkScreenshotAvailability`

## Generator Page

**Route**: `/works/[id]/generator`

The generation interface for creating or updating work items. See the [Generation Workflow UI](./generation-ui.md) page for detailed documentation.

## Comparisons Page

**Route**: `/works/[id]/generator/comparisons`

Manages AI-generated comparison articles between work items:

- List view of existing comparisons
- Generate next comparison automatically (`generateNextComparison`)
- Generate manual comparison by selecting two items (`generateManualComparison`)
- AI configuration panel for comparison provider and model selection
- The comparison custom prompt is edited in Settings, under Advanced prompts (`saveComparisonCustomPrompt`)
- Delete comparisons

**Server Actions Used**: `listComparisons`, `getRemainingComparisonCount`, `generateNextComparison`, `generateManualComparison`, `deleteComparison`, `getComparisonAiConfig`, `saveComparisonAiConfig`

## History Page

**Route**: `/works/[id]/generator/history`

Displays generation run history with:

- Table of generation runs with status indicators
- Run details: trigger, item counts, duration, tokens, cost
- Pagination via `fetchWorkGenerationHistory`

## Members Page

**Route**: `/works/[id]/settings/members` (`/works/[id]/members` redirects here)

Team management interface:

| Action                 | Server Action      | Role Required  |
| ---------------------- | ------------------ | -------------- |
| Invite member by email | `inviteMember`     | OWNER, MANAGER |
| Change member role     | `updateMemberRole` | OWNER, MANAGER |
| Remove member          | `removeMember`     | OWNER, MANAGER |

**Assignable Roles**: MANAGER, EDITOR, VIEWER (OWNER is implicit and cannot be assigned).

## Plugins Page

**Route**: `/works/[id]/plugins`

Work-level plugin configuration:

- Lists plugins enabled for the work
- Enable/disable plugins for this work
- Configure work-specific plugin settings
- Set active capabilities for multi-capability plugins

**Server Actions Used**: `enableWorkPlugin`, `disableWorkPlugin`, `updateWorkPluginSettings`, `setActiveCapability`

## Schedule Page

**Route**: `/works/[id]/generator/schedule`

Auto-generation scheduling interface:

- Enable/disable scheduled generation
- Configure cadence (hourly, every 3, 8 or 12 hours, daily, weekly, monthly)
- Set billing mode and failure thresholds
- Pipeline override for scheduled runs
- Run now button

**Server Actions Used**: `updateWorkSchedule`, `runWorkSchedule`

## Deploy Page

**Route**: `/works/[id]/deploy`

Website deployment management:

- Deploy to connected hosting provider (e.g., Vercel)
- Team/scope selection for deployment
- Deployment status and URL display
- Website repository update trigger
- Template auto-update and beta channel settings
- Lookup existing deployments

**Server Actions Used**: `deploy`, `updateWebsiteRepository`, `getDeploymentTeams`, `lookupExistingDeployment`, `updateWebsiteTemplateSettings`

## Settings Page

**Route**: `/works/[id]/settings`

Work configuration:

- Edit name and description (`updateWork`)
- Organization and owner settings
- README header/footer configuration
- Website settings (header, homepage, footer, custom menus)
- Advanced prompts for 7 generation stages
- Repository visibility toggles (public/private)
- Community PR settings
- Delete work (with confirmation)

**Server Actions Used**: `updateWork`, `deleteWork`, `getAdvancedPrompts`, `updateAdvancedPrompts`, `getWebsiteSettings`, `updateWebsiteSettings`, `updateCommunityPrSettings`, `getRepositoryVisibility`, `toggleRepositoryVisibility`
