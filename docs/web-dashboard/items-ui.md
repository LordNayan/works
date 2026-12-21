---
id: items-ui
title: Items Management
sidebar_label: Items UI
sidebar_position: 19
---

# Items Management

The Items UI is the primary content management interface for work entries. It provides a tabbed layout with five views -- Browse Items, Categories, Tags, Collections, and Source Health -- along with search, filtering, virtualized rendering for large lists, and full CRUD operations.

## Component Hierarchy

```
ItemsPageClient
  |
  +-- ItemsProvider (context)
  |
  +-- Page header (title + export, import and "Add Item" buttons)
  |
  +-- Tab navigation (items | categories | tags | collections | sourceHealth)
  |
  +-- Tab: Items
  |     +-- ItemsListSkeleton (while items load)
  |     +-- ItemsEmptyState (if the work has no items)
  |     +-- ItemsList
  |           +-- Search input + Category filter + View toggle (grid/list)
  |           +-- Items count display
  |           +-- VirtualizedItemsList
  |           |     +-- ItemCard (memoized, per item)
  |           +-- "No match" message (if no matches)
  |
  +-- Tab: Categories
  |     +-- CategoriesTab
  |           +-- Search + "Add Category" button
  |           +-- Categories table (name, description, items count, priority, actions)
  |           +-- CategoryModal (create/edit form)
  |
  +-- Tab: Tags
  |     +-- TagsTab
  |           +-- Search + "Add Tag" button
  |           +-- Tags table (name, items count, actions)
  |           +-- TagModal (create/edit form)
  |
  +-- Tab: Collections
  |     +-- CollectionsTab
  |           +-- Search + "Add Collection" button
  |           +-- Collections table (name, description, items count, priority, actions)
  |           +-- CollectionModal (create/edit form)
  |
  +-- Tab: Source Health
  |     +-- SourceValidationSettingsCard
  |
  +-- AddItemModal
        +-- AddItemForm
              +-- Source URL + Retrieve button
              +-- Name, Description fields
              +-- CategoriesField
              +-- TagsField
              +-- Slug, Brand, Brand Logo URL fields
              +-- MarkdownBodyField
              +-- ImagesField + Screenshot capture
              +-- Featured checkbox, Update with PR checkbox
```

## ItemsContext

**File**: `apps/web/src/components/works/detail/items/ItemsContext.tsx`

A React context that shares common state across all items components:

```typescript
interface ItemsContextType {
	workId: string;
	canEdit: boolean;
	workWebsite?: string;
	screenshotAvailable: boolean;
	screenshotProviders: ProviderOption[];
	activeScreenshotProvider?: ProviderOption | null;
}
```

`screenshotAvailable` is determined by calling `checkScreenshotAvailability(workId)` on mount when the user can edit -- this checks whether a screenshot plugin (e.g., ScreenshotOne) is configured.

## Key Components

### ItemsPageClient

**File**: `apps/web/src/components/works/detail/items/ItemsPageClient.tsx`

The top-level client component managing tab state and coordinating all sub-views.

```typescript
interface ItemsPageClientProps {
	workId: string;
	sourceValidationSettings?: SourceValidationSettingsDto | null;
}
```

Items, categories, tags and collections load on mount through the `loadItemsForList(workId)` server action.

**Tab Types**: `'items' | 'categories' | 'tags' | 'collections' | 'sourceHealth'`

Each tab is rendered with an icon from `lucide-react`:

- Items: `Package`
- Categories: `FolderTree`
- Tags: `Tags`
- Collections: `Bookmark`
- Source Health: `ShieldCheck`

### ItemsList (Virtualized)

**File**: `apps/web/src/components/works/detail/items/ItemsList.tsx`

The main items browsing view with search, filtering, and virtualized rendering using `@tanstack/react-virtual`.

```typescript
interface ItemsListProps {
	items: ItemData[];
	addItemRef?: React.RefObject<((item: ItemData) => void) | null>;
}
```

**Features**:

- **Search**: Filters by item name and description
- **Category filter**: Dropdown populated from unique item categories
- **View modes**: Grid (responsive 1-3 columns) or List view
- **Virtualization**: Uses `useVirtualizer` with scroll-margin awareness for the main content area
- **Sorting**: Items sorted by featured status (first), then by `order` field, then alphabetically

**Virtualization Config**:

| Parameter  | Grid Mode                               | List Mode        |
| ---------- | --------------------------------------- | ---------------- |
| Row height | ~200px + 16px gap                       | ~80px + 16px gap |
| Overscan   | 5 rows                                  | 5 rows           |
| Columns    | 1 (under 480px), 2 (480px+), 3 (768px+) | 1                |

**Responsive column detection** uses a `useColumnCount` hook that watches the width of the `main-content` container with a `ResizeObserver`.

### AddItemForm

**File**: `apps/web/src/components/works/detail/items/AddItemForm.tsx`

A comprehensive form for creating new work items with AI-powered extraction.

```typescript
interface ItemFormData {
	name: string;
	description: string;
	source_url: string;
	categories: string[];
	tags: string[];
	featured: boolean;
	pay_and_publish_now: boolean;
	slug: string;
	brand: string;
	brand_logo_url: string;
	images: string[];
	markdown: string;
}
```

**AI Extraction**: Entering a URL and clicking "Retrieve" calls `extractItemDetails(url, categories)` which uses AI to populate name, description, tags, categories, brand, and images from the web page.

**Screenshot Capture**: If a screenshot plugin is configured, the "Capture Screenshot" button opens `ScreenshotProviderDialog` to pick a provider, then calls `captureScreenshot(url, { workId, providerOverride })` to generate an image of the source URL and add it to the images list.

### CategoriesTab

**File**: `apps/web/src/components/works/detail/items/CategoriesTab.tsx`

Manages work categories with a searchable table and CRUD modal.

```typescript
interface CategoriesTabProps {
	workId: string;
	initialCategories: Category[];
	items: ItemData[]; // used to compute item counts per category
	canEdit: boolean;
}
```

**Table Columns**: Name (with icon), Description, Items Count, Priority, Actions (edit/delete)

**Constraints**: Categories with assigned items cannot be deleted -- an error toast is shown.

### TagsTab

**File**: `apps/web/src/components/works/detail/items/TagsTab.tsx`

Manages work tags with a searchable table and CRUD modal.

```typescript
interface TagsTabProps {
	workId: string;
	initialTags: Tag[];
	items: ItemData[];
	canEdit: boolean;
}
```

**Table Columns**: Name (pill badge), Items Count, Actions (edit/delete)

### CollectionsTab

**File**: `apps/web/src/components/works/detail/items/CollectionsTab.tsx`

Manages work collections with a searchable table and CRUD modal.

```typescript
interface CollectionsTabProps {
	workId: string;
	initialCollections: Collection[];
	items: ItemData[];
	canEdit: boolean;
}
```

**Table Columns**: Name (with icon), Description, Items Count, Priority, Actions (edit/delete)

## State Management Patterns

```
ItemsPageClient
  |-- activeTab: TabType                    // which tab is shown
  |-- isAddModalOpen: boolean               // add item modal
  |-- screenshotAvailable: boolean          // from plugin check
  |
  +-- ItemsList
  |     |-- items: ItemData[]               // local, supports add/delete/update
  |     |-- searchQuery: string
  |     |-- selectedCategory: string | null
  |     |-- viewMode: 'grid' | 'list'
  |
  +-- CategoriesTab
  |     |-- categories: Category[]          // local CRUD state
  |     |-- searchQuery: string
  |     |-- isModalOpen: boolean
  |     |-- editingCategory: Category | null
  |
  +-- TagsTab / CollectionsTab              // same pattern as CategoriesTab
```

All taxonomy operations (create, update, delete) are performed via server actions and the local state is updated after each successful call.

## Related API Endpoints

| Action                        | Server Action Function                         | HTTP Method |
| ----------------------------- | ---------------------------------------------- | ----------- |
| Extract item details          | `extractItemDetails(url, categories)`          | POST        |
| Capture screenshot            | `captureScreenshot(url, options)`              | POST        |
| Check screenshot availability | `checkScreenshotAvailability(workId)`          | GET         |
| Create category               | `createCategory(workId, data)`                 | POST        |
| Update category               | `updateCategory(workId, categoryId, data)`     | PUT         |
| Delete category               | `deleteCategory(workId, categoryId)`           | DELETE      |
| Create tag                    | `createTag(workId, data)`                      | POST        |
| Update tag                    | `updateTag(workId, tagId, data)`               | PUT         |
| Delete tag                    | `deleteTag(workId, tagId)`                     | DELETE      |
| Create collection             | `createCollection(workId, data)`               | POST        |
| Update collection             | `updateCollection(workId, collectionId, data)` | PUT         |
| Delete collection             | `deleteCollection(workId, collectionId)`       | DELETE      |

## Internationalization

All strings use `next-intl` under these namespaces:

- `dashboard.workDetail.items` -- page-level labels, tab names, search, counts
- `dashboard.workDetail.items.addModal` -- add item form labels and messages
- `dashboard.workDetail.items.taxonomy` -- categories, tags, collections CRUD

## Cross-References

- [Deployment UI](./deployment-ui.md) -- deploy after managing items
- [Generation History](./history-ui.md) -- items created/updated counts per generation
- [Members UI](./members-ui.md) -- editor role required to manage items
- [Schedule UI](./schedule-ui.md) -- automated generation creates/updates items
