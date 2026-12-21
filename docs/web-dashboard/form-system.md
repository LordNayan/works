---
id: form-system
title: 'Form System'
sidebar_label: 'Form System'
sidebar_position: 14
---

# Form System

The Ever Works dashboard uses two complementary form systems for rendering dynamic, schema-driven forms: **DynamicPluginFields** for pipeline plugin forms and **PluginSettingsFormFields** for plugin configuration. Both are client components that render fields from declarative schemas, supporting conditional visibility, field grouping, and validation.

## Form System Overview

```mermaid
graph TD
    subgraph Pipeline["Pipeline Plugin Forms"]
        A[FormFieldDefinition] --> B[DynamicPluginFields]
        C[FormFieldGroup] --> B
    end

    subgraph Settings["Plugin Settings Forms"]
        D[JsonSchema / settingsSchema] --> E[PluginSettingsFormFields]
        E --> F[PluginSettingsField]
    end

    B --> G[Rendered Form UI]
    F --> G
```

| Form System            | Source Component               | Schema Source                                      | Used By                                          |
| ---------------------- | ------------------------------ | -------------------------------------------------- | ------------------------------------------------ |
| Dynamic Plugin Fields  | `DynamicPluginFields.tsx`      | `FormFieldDefinition[]` from `IFormSchemaProvider` | Generator form (per-work pipeline config)        |
| Plugin Settings Fields | `PluginSettingsFormFields.tsx` | `JsonSchema` from plugin `settingsSchema`          | Plugin settings page, work plugin settings modal |

## DynamicPluginFields

**Source:** `apps/web/src/components/works/detail/generator/DynamicPluginFields.tsx`

This component renders form fields defined by plugins that implement `IFormSchemaProvider` (pipeline plugins, and the Apify data-source plugin). Plugins declare their fields using `FormFieldDefinition` objects, and this component turns them into interactive form controls.

### Props

```typescript
interface DynamicPluginFieldsProps {
	fields: FormFieldDefinition[];
	groups?: FormFieldGroup[];
	values: Record<string, unknown>;
	onChange: (values: Record<string, unknown>) => void;
}
```

### Supported Field Types

| Type       | Renders                                          | Value Type                |
| ---------- | ------------------------------------------------ | ------------------------- |
| `text`     | Text input                                       | `string`                  |
| `url`      | URL input                                        | `string`                  |
| `password` | Password input (masked)                          | `string`                  |
| `number`   | Number input with min/max                        | `number`                  |
| `textarea` | Multi-line text area (4 rows)                    | `string`                  |
| `boolean`  | Toggle switch                                    | `boolean`                 |
| `select`   | Dropdown select                                  | `string`                  |
| `json`     | JSON text area (4 rows), must parse to an object | `Record<string, unknown>` |
| `tags`     | Tag input (Enter/comma to add)                   | `string[]`                |

### Field Grouping

Fields can be organized into collapsible groups using `FormFieldGroup`:

```typescript
interface FormFieldGroup {
	name: string; // Group identifier (matches field.group)
	title: string; // Display title
	description?: string;
	collapsible?: boolean;
	collapsed?: boolean; // Initial collapsed state
	order?: number; // Sort order (lower = first)
}
```

Groups are sorted by `order` and rendered as card-style sections. Collapsible groups show a chevron toggle. Fields without a `group` property are rendered first, before any grouped fields.

```mermaid
flowchart TB
    subgraph FormLayout["Form Layout"]
        U["Ungrouped fields (rendered first)"]
        G1["Group A (order: 10)"]
        G2["Group B (order: 100, collapsed)"]
    end

    U --> G1 --> G2
```

### Conditional Visibility (showIf)

Fields can be conditionally shown based on other field values using the `showIf` property:

```typescript
interface FormFieldCondition {
	field: string; // Name of the field to check
	operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'not_contains';
	value: unknown; // Expected value
}
```

Supported operators (`DynamicPluginFields` also accepts `ne` and `in`, which the type does not list):

| Operator       | Description             | Example                                                     |
| -------------- | ----------------------- | ----------------------------------------------------------- |
| `eq`           | Equal                   | `{ field: 'mode', operator: 'eq', value: 'advanced' }`      |
| `neq` / `ne`   | Not equal               | `{ field: 'enabled', operator: 'neq', value: false }`       |
| `gt`           | Greater than            | `{ field: 'count', operator: 'gt', value: 5 }`              |
| `gte`          | Greater than or equal   | `{ field: 'count', operator: 'gte', value: 10 }`            |
| `lt`           | Less than               | `{ field: 'count', operator: 'lt', value: 100 }`            |
| `lte`          | Less than or equal      | `{ field: 'count', operator: 'lte', value: 50 }`            |
| `contains`     | String contains         | `{ field: 'url', operator: 'contains', value: 'github' }`   |
| `not_contains` | String does not contain | `{ field: 'url', operator: 'not_contains', value: 'test' }` |
| `in`           | Value is in array       | `{ field: 'type', operator: 'in', value: ['a', 'b'] }`      |

When `showIf` is an array, all conditions must be true (AND logic).

### Tags Field

The `tags` type renders a specialized input for string arrays:

- Press **Enter** or **comma** to add a tag.
- Click the **X** button on a tag to remove it.
- Tags are deduplicated (no duplicates allowed).
- Tags auto-add on blur (when the input loses focus).

### Deduplication

Fields are deduplicated by name (first occurrence wins) using a `useMemo` filter. This prevents duplicate fields when multiple plugins contribute fields with the same name.

## PluginSettingsFormFields

**Source:** `apps/web/src/components/plugins/PluginSettingsFormFields.tsx`

This component renders plugin configuration forms from the plugin's `settingsSchema` (JSON Schema). It is used by both the user-level plugin settings page and the work-level plugin settings modal.

### Props

```typescript
interface PluginSettingsFormFieldsProps {
	visibleProperties: Record<string, PluginSettingsSchemaProperty>;
	getFieldValue: (key: string, propSchema: PluginSettingsSchemaProperty) => unknown;
	handleFieldChange: (key: string, value: unknown, isSecret: boolean) => void;
	settingsSchema?: PluginSettingsSchema;
	pluginId: string;
	validationError: string | null;
	renderFieldExtra?: (key: string, propSchema: PluginSettingsSchemaProperty) => ReactNode;
}
```

### Conditional Visibility

Plugin settings also support `showIf` conditions, but with a simpler equality check:

```typescript
if (propSchema.showIf) {
	const depValue = getFieldValue(propSchema.showIf.field, depSchema);
	if (depValue !== propSchema.showIf.value) return null;
}
```

### Validation Error Display

When validation fails, an error banner is displayed below the fields with an `AlertCircle` icon. If the error mentions "User-level required settings," a link to the plugin settings page is included.

## PluginSettingsField

**Source:** `apps/web/src/components/plugins/form/PluginSettingsField.tsx`

This is the individual field renderer for plugin settings. It reads the JSON Schema property definition and renders the appropriate input control.

### Supported Schema Types

| Schema Type / Extension                  | Renders                                  | Notes                                                                          |
| ---------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| `object`                                 | `PluginSettingsObjectField`              | Nested object with sub-fields                                                  |
| `array`                                  | `PluginSettingsArrayField`               | Array of items                                                                 |
| `boolean`                                | Toggle switch                            | Uses checkbox with custom styling                                              |
| `enum` (any type)                        | Dropdown select                          | Options from `schema.enum`                                                     |
| `number` / `integer`                     | Number input                             | Respects `minimum`, `maximum`; `step` is `1` for `integer`, `any` for `number` |
| `string` with `x-widget: model-select`   | `PluginModelSelect`                      | Model dropdown populated from provider                                         |
| `string` with `x-widget: textarea`       | Text area                                | 8 rows, monospace                                                              |
| `x-widget: github-owner` / `github-repo` | `GithubOwnerWidget` / `GithubRepoWidget` | GitHub owner and repository pickers; can set sibling fields                    |
| `x-widget: k8s-cluster-source`           | `K8sClusterSourceSelect`                 | Options filtered by the server for the user's role                             |
| `x-widget: cluster-ingress-class`        | Dropdown select                          | IngressClasses from the last validation; text input before that                |
| `x-widget: github-packages-oauth`        | `GithubPackagesOAuthButton`              | Button shown above the field's input                                           |
| `string` (default)                       | Text input                               | With secret masking support                                                    |
| `null`                                   | Disabled display                         | Shows "No value set"                                                           |

### Secret Field Handling

Fields marked with `x-secret: true` in the schema render as password inputs with a show/hide toggle:

```mermaid
flowchart LR
    A["x-secret: true"] --> B["type='password' input"]
    B --> C{User clicks eye icon}
    C -->|Show| D["type='text' input"]
    C -->|Hide| B
```

The toggle uses the `Eye` and `EyeOff` icons from Lucide React.

## Schema Extensions Reference

Plugin settings forms use custom JSON Schema extensions (prefixed with `x-`) to control rendering:

| Extension          | Applies To      | Description                                                                                                                                            |
| ------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `x-secret`         | Settings fields | Renders as masked password input with toggle                                                                                                           |
| `x-widget`         | Settings fields | Custom widget type (`model-select`, `textarea`, `github-owner`, `github-repo`, `k8s-cluster-source`, `cluster-ingress-class`, `github-packages-oauth`) |
| `x-scope`          | Settings fields | Setting scope: `global` (default), `tenant`, `user` or `work`                                                                                          |
| `x-hidden`         | Settings fields | Hides the field from the UI                                                                                                                            |
| `x-envVar`         | Settings fields | Maps the setting to an environment variable fallback                                                                                                   |
| `x-adminOnly`      | Settings fields | Admin-only field, not visible to regular users                                                                                                         |
| `x-showIf`         | Settings fields | Shows the field only when another field has the given value                                                                                            |
| `x-requiredGroups` | Settings schema | Groups of fields where at least one must be set                                                                                                        |

## Form Data Flow

```mermaid
sequenceDiagram
    participant User
    participant FormComponent
    participant ParentPage
    participant API

    User->>FormComponent: Changes field value
    FormComponent->>FormComponent: evaluateCondition (showIf)
    FormComponent->>ParentPage: onChange(updatedValues)
    ParentPage->>ParentPage: Validate form
    User->>ParentPage: Clicks Save / Submit
    ParentPage->>API: POST / PUT with form data
```

Both form systems follow the controlled component pattern -- the parent page owns the form state and passes it down as `values` (or through `getFieldValue`). Field changes bubble up through the `onChange` callback (`handleFieldChange` in the settings form).

## Example: Plugin Providing Form Fields

Here is how the Apify plugin defines form fields that `DynamicPluginFields` renders:

```typescript
// In the plugin (IFormSchemaProvider)
getFormFields(): FormFieldDefinition[] {
    return [
        {
            name: 'apify_datasetId',
            type: 'text',
            label: 'Dataset ID',
            description: 'The Apify dataset ID to import items from',
            placeholder: 'e.g., 5uxB4x3zYjV5S7nFd',
            group: 'apify'
        },
        {
            name: 'apify_filterByRelevance',
            type: 'boolean',
            label: 'Filter by Relevance',
            description: 'Only import items relevant to the work prompt',
            defaultValue: true,
            group: 'apify'
        }
    ];
}
```

The `group: 'apify'` value associates each field with the "Apify" group section defined in `getFormGroups()`.
