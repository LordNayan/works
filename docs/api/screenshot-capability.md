---
id: screenshot-capability
title: Screenshot Capability
sidebar_label: Screenshot Capability
sidebar_position: 15
---

# Screenshot Capability

The Screenshot capability provides webpage screenshot capture through the plugin system. It exposes REST API endpoints for capturing screenshots of any URL, with support for multiple screenshot providers (ScreenshotOne, Urlbox, etc.).

Source: `apps/api/src/plugins-capabilities/screenshot/`

## Architecture

```
ScreenshotModule
  ├── ScreenshotController       -- REST API endpoints
  ├── ScreenshotImageController  -- Public signed image endpoint
  ├── ScreenshotFacadeService    -- Plugin resolution (from @ever-works/agent)
  ├── WorkOwnershipService       -- Work access check (from WorkModule)
  └── AuthModule                 -- authentication
```

The controller delegates all screenshot operations to the `ScreenshotFacadeService` from the agent package, which resolves the active screenshot plugin and routes requests accordingly.

## Module Definition

```typescript
@Module({
	imports: [FacadesModule, WorkModule, AuthModule],
	controllers: [ScreenshotController, ScreenshotImageController]
})
export class ScreenshotModule {}
```

The module imports `FacadesModule` to access the `ScreenshotFacadeService`, `WorkModule` for the work access check, and `AuthModule` for authentication. No additional providers are needed since the facade handles plugin resolution.

## API Endpoints

All endpoints are under the `/api/screenshot` prefix. All of them except [Serve Signed Image](#serve-signed-image) require [authentication](./authentication.md).

When a request names a `workId`, an unknown work answers 404 and a work the caller cannot access answers 403.

### Check Availability

```
GET /api/screenshot/check-availability
Authorization: Bearer <session-token>
```

Returns whether any screenshot provider is configured and lists available providers.

**Response:**

```json
{
	"status": "success",
	"available": true,
	"providers": [
		{
			"id": "screenshotone",
			"name": "ScreenshotOne",
			"description": "...",
			"configured": true,
			"isDefault": true,
			"icon": "..."
		}
	],
	"activeProvider": {
		"id": "screenshotone",
		"name": "ScreenshotOne",
		"description": "...",
		"configured": true,
		"isDefault": true,
		"icon": "..."
	}
}
```

`available` is `true` when at least one listed provider is configured. `activeProvider` is the provider a capture would use, or `null`.

### Capture Screenshot

```
POST /api/screenshot/capture
Authorization: Bearer <session-token>
Content-Type: application/json
```

Captures a screenshot of the specified URL and returns the result.

**Request Body (CaptureScreenshotDto):**

| Field                | Type      | Required | Validation           | Description                             |
| -------------------- | --------- | -------- | -------------------- | --------------------------------------- |
| `url`                | `string`  | Yes      | HTTPS URL with a TLD | URL to capture                          |
| `providerOverride`   | `string`  | No       | --                   | Plugin ID of the provider to use        |
| `workId`             | `string`  | No       | UUID                 | Work whose providers and settings apply |
| `viewportWidth`      | `number`  | No       | 320-3840             | Viewport width in pixels                |
| `viewportHeight`     | `number`  | No       | 240-2160             | Viewport height in pixels               |
| `format`             | `string`  | No       | `png`, `jpg`, `webp` | Output image format                     |
| `fullPage`           | `boolean` | No       | --                   | Capture full scrollable page            |
| `delay`              | `number`  | No       | 0-10000              | Delay in ms before capture              |
| `blockAds`           | `boolean` | No       | --                   | Block advertisements                    |
| `blockTrackers`      | `boolean` | No       | --                   | Block tracking scripts                  |
| `blockCookieBanners` | `boolean` | No       | --                   | Block cookie consent banners            |

**Example Request:**

```json
{
	"url": "https://example.com",
	"viewportWidth": 1280,
	"viewportHeight": 720,
	"format": "png",
	"fullPage": false,
	"delay": 1000,
	"blockAds": true,
	"blockCookieBanners": true
}
```

**Success Response:**

```json
{
	"status": "success",
	"imageUrl": "https://cdn.screenshotone.com/...",
	"cacheUrl": "https://cdn.screenshotone.com/...",
	"imageBase64": "iVBORw0KGgoAAAANSUhEUg..."
}
```

**Error Response (400):**

```json
{
	"status": "error",
	"message": "No screenshot provider configured"
}
```

### Get Screenshot URL

```
POST /api/screenshot/get-url
Authorization: Bearer <session-token>
Content-Type: application/json
```

Generates a signed screenshot URL without performing the capture immediately. Uses the same `GetScreenshotUrlDto` (which extends `CaptureScreenshotDto`).

**Success Response:**

```json
{
	"status": "success",
	"imageUrl": "https://api.screenshotone.com/take?url=..."
}
```

A provider that returns image bytes only (the self-hosted Gotenberg plugin) has no URL of its own. For it, `imageUrl` is a signed URL on this API, served by [Serve Signed Image](#serve-signed-image). Without `SCREENSHOT_IMAGE_BASE_URL` no such URL is minted, and the endpoint answers 400 `Failed to generate screenshot URL`.

### Serve Signed Image

```
GET /api/screenshot/image/:file
```

Public: no authentication. Renders and returns a screenshot whose URL the platform signed. `:file` is `{payload}.{signature}.{png|jpg|webp}`. The route renders only what the platform signed, never a URL a caller chooses.

- **200**: the image, with `Cache-Control: public, max-age=31536000, immutable`.
- **404**: a segment longer than 4096 characters, a segment that does not verify, or a capture that fails.
- **Rate limit**: 60 requests per 60 seconds (the `long` throttler).

## DTO Validation

The `CaptureScreenshotDto` uses `class-validator` decorators for input validation:

```typescript
export class CaptureScreenshotDto {
	@IsUrl({ protocols: ['https'], require_protocol: true, require_tld: true })
	@Validate(IsNotSsrfUrlConstraint) // refuses private, loopback and link-local addresses and cloud-metadata hostnames
	url: string;

	@IsOptional()
	@IsString()
	providerOverride?: string;

	@IsOptional()
	@IsUUID()
	workId?: string;

	@IsOptional()
	@IsNumber()
	@Min(320)
	@Max(3840)
	viewportWidth?: number;

	@IsOptional()
	@IsNumber()
	@Min(240)
	@Max(2160)
	viewportHeight?: number;

	@IsOptional()
	@IsIn(['png', 'jpg', 'webp'])
	format?: 'png' | 'jpg' | 'webp';

	@IsOptional()
	@IsBoolean()
	fullPage?: boolean;

	@IsOptional()
	@IsNumber()
	@Min(0)
	@Max(10000)
	delay?: number;

	@IsOptional()
	@IsBoolean()
	blockAds?: boolean;

	@IsOptional()
	@IsBoolean()
	blockTrackers?: boolean;

	@IsOptional()
	@IsBoolean()
	blockCookieBanners?: boolean;
}
```

`GetScreenshotUrlDto` directly extends `CaptureScreenshotDto` with no additional fields.

## Provider Integration

The controller lists providers with `PluginRegistryService` and `PluginSettingsService`, and uses `ScreenshotFacadeService` for the capture itself:

```typescript
// List the enabled providers for the user (and work), and the active one
this.pluginRegistry.getEnabledPluginsScoped(PLUGIN_CAPABILITIES.SCREENSHOT, workId, userId);
this.pluginRegistry.getDefaultForCapabilityScoped(PLUGIN_CAPABILITIES.SCREENSHOT, workId, userId);
// A provider is configured when its required settings are set
// (a system plugin such as Gotenberg also has to report itself available)

// Capture a screenshot
const result = await this.screenshotFacade.capture(options, { userId, workId, providerOverride });

// Generate a signed URL
const url = await this.screenshotFacade.getScreenshotUrl(options, { userId, workId, providerOverride });
```

### Supported Providers

| Plugin ID       | Provider                         | Configuration                                                                               |
| --------------- | -------------------------------- | ------------------------------------------------------------------------------------------- |
| `gotenberg`     | Gotenberg (self-hosted, default) | `PLUGIN_GOTENBERG_BASE_URL`, optional `PLUGIN_GOTENBERG_USERNAME`, `PLUGIN_GOTENBERG_TOKEN` |
| `screenshotone` | ScreenshotOne                    | `PLUGIN_SCREENSHOTONE_ACCESS_KEY`, `PLUGIN_SCREENSHOTONE_SECRET_KEY`                        |
| `urlbox`        | Urlbox                           | `PLUGIN_URLBOX_API_KEY`, `PLUGIN_URLBOX_API_SECRET`                                         |
| `scrapfly`      | Scrapfly                         | `PLUGIN_SCRAPFLY_API_KEY`                                                                   |

### Capture Result

The facade returns a result object with:

```typescript
interface ScreenshotCaptureResult {
	success: boolean;
	imageUrl?: string; // Direct image URL
	cacheUrl?: string; // Cached/CDN URL (preferred)
	imageBuffer?: Buffer; // Raw image data
	error?: string; // Error message if failed
}
```

The controller prioritizes `cacheUrl` over `imageUrl` when both are available, and converts `imageBuffer` to base64 for inline embedding.

## Error Handling

The controller throws `BadRequestException` in these scenarios:

1. **No provider configured**: When none of the listed providers is configured (`No screenshot provider configured`)
2. **No provider resolves**: When the facade finds no usable provider at capture time (`No screenshot provider configured or available`)
3. **Capture failed**: When the provider returns `success: false` (its error, or `Failed to capture screenshot`)
4. **No URL**: When `get-url` gets no URL back (`Failed to generate screenshot URL`)

All of them return a structured error response:

```json
{
	"status": "error",
	"message": "descriptive error message"
}
```

## Usage in the Platform

Screenshots are used for:

- **Work item previews**: Generating preview images for URLs added to works
- **Smart image generation**: Creating visual thumbnails for work websites
- **OG image creation**: Generating Open Graph images for social media sharing

## Source Files

| File                                                                          | Purpose                   |
| ----------------------------------------------------------------------------- | ------------------------- |
| `apps/api/src/plugins-capabilities/screenshot/screenshot.module.ts`           | Module definition         |
| `apps/api/src/plugins-capabilities/screenshot/screenshot.controller.ts`       | REST API controller       |
| `apps/api/src/plugins-capabilities/screenshot/screenshot-image.controller.ts` | Public signed image route |
| `apps/api/src/plugins-capabilities/screenshot/dto/screenshot.dto.ts`          | Request validation DTOs   |
