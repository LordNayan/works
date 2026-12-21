---
id: web-api-routes
title: Web API Routes
sidebar_label: API Routes
sidebar_position: 30
---

# Web API Routes

## Overview

The Ever Works web application uses Next.js App Router API routes for operations that cannot be handled by server actions: streaming responses, OAuth callbacks, health checks, and authorization redirects. All API routes live in `apps/web/src/app/api/` and export HTTP method handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`). Unlike server actions, these routes handle raw HTTP requests/responses and are accessed via URL rather than direct function calls.

## Architecture

```
apps/web/src/app/api/
├── chat/
│   └── route.ts                  # POST - Streaming AI chat responses
│
├── auth/
│   ├── authorize/
│   │   └── route.ts              # GET - Authorization with redirect
│   ├── reset-password/
│   │   └── route.ts              # Password reset token handling
│   └── verify-email/
│       └── route.ts              # Email verification token handling
│
├── health/
│   └── route.ts                  # GET - Health check endpoint
│
└── oauth/
    └── [providerId]/
        └── callback/
            ├── route.ts          # GET - OAuth login callback
            └── plugins/
                └── route.ts      # GET - Plugin OAuth callback
```

## Components

### AI Chat Stream

**File:** `apps/web/src/app/api/chat/route.ts`

**Method:** `POST`

This is the streaming endpoint consumed by `ChatProvider` (the `useChat` hook from `@ai-sdk/react`) and, through its context, the `ChatInterface` component. It runs the assistant agent and streams the reply back to the client.

**Request body:**

```typescript
{
    messages: UIMessage[]; // 1 to 512 messages
    providerOverride: string;
    model?: string;
    workId?: string;
    conversationId?: string;
    currentPageUrl?: string;
    attachmentIds?: string[]; // at most 20
}
```

**Response:** A streaming UI message stream `Response` from the `ai` SDK (`result.toUIMessageStreamResponse(...)`).

**Implementation:** The route handler:

1. Reads the session token from cookies (`getAuthAccessCookie()`) and answers 401 without one.
2. Validates the request body with a zod schema and answers 400 when it does not match.
3. Calls `runAgent(...)` from `@/lib/ai/agent`.
4. Returns `result.toUIMessageStreamResponse(...)` and, when `conversationId` is set, saves the conversation messages once the stream finishes.

This avoids buffering the entire response, enabling real-time token-by-token delivery to the browser.

```typescript
// Simplified implementation
export async function POST(request: Request) {
	const token = await getAuthAccessCookie();
	if (!token) {
		return new Response('Unauthorized', { status: 401 });
	}

	const parsed = chatBodySchema.safeParse(await request.json());
	const { messages, providerOverride, model, workId, conversationId, currentPageUrl } = parsed.data;
	const result = await runAgent({
		messages,
		authToken: token,
		providerOverride,
		model,
		workId,
		conversationId,
		currentPageUrl
	});

	return result.toUIMessageStreamResponse({ originalMessages: messages });
}
```

**Client usage:**

```tsx
const transport = new DefaultChatTransport({
	api: '/api/chat',
	prepareSendMessagesRequest: prepareChatRequest
});
const chat = useChat({ id: 'ever-works-chat', transport });
```

### Health Check

**File:** `apps/web/src/app/api/health/route.ts`

**Method:** `GET`

A minimal health check endpoint that returns a static JSON response. Used by monitoring systems, load balancers, and container orchestration to verify the web application is running.

**Response:**

```json
{
	"status": "OK",
	"message": "Application is healthy"
}
```

No authentication required. Returns HTTP 200 unconditionally.

```typescript
export async function GET() {
	return NextResponse.json(
		{
			status: 'OK',
			message: 'Application is healthy'
		},
		{ status: 200 }
	);
}
```

### Authorization Redirect

**File:** `apps/web/src/app/api/auth/authorize/route.ts`

**Method:** `GET`

**Query parameters:**

| Parameter      | Type     | Description                           |
| -------------- | -------- | ------------------------------------- |
| `redirect_uri` | `string` | Where to redirect after authorization |

The parameter name comes from `REDIRECT_SEARCH_PARAM` (default `redirect_uri`).

This endpoint handles authorization flows where an external service needs to verify the user's identity. It:

1. Validates the `redirect_uri`: it must be a relative path or a host in `ALLOWED_REDIRECT_URLS`. Otherwise it redirects to `/auth/error?error=authorize_invalid_redirect_url`.
2. Checks that the user has a valid session.
3. Redirects the browser to the `redirect_uri`. For an absolute URL on an allowed host, the session token is appended as a `sessionToken` query parameter.

If the user is not authenticated, the `redirect_uri` is saved in a redirect cookie and they are redirected to the login page.

### OAuth Login Callback

**File:** `apps/web/src/app/api/oauth/[providerId]/callback/route.ts`

**Method:** `GET`

**URL pattern:** `/api/oauth/:providerId/callback`

**Query parameters (from OAuth provider):**

| Parameter | Type     | Description                          |
| --------- | -------- | ------------------------------------ |
| `code`    | `string` | Authorization code from the provider |
| `state`   | `string` | CSRF state parameter                 |

This is the return URL for OAuth login flows (Google, GitHub). When a user completes authorization with the provider, they are redirected here. The route handler:

1. Extracts the `providerId` from the URL path (dynamic segment `[providerId]`).
2. Reads the `code` and `state` query parameters.
3. Validates the `state` against the `oauth_state` cookie (`__Host-oauth_state` on HTTPS) set during the `connectProvider` server action (CSRF protection), then removes that cookie.
4. Calls the backend API (`authAPI.connectOAuthCallback`) with the authorization code to exchange it for an access token.
5. Sets the encrypted session cookie `everworks_auth_token` (`__Host-everworks_auth_token` on HTTPS).
6. Redirects the user to the dashboard (`/`), or to the target saved in the redirect cookie.

**Error handling:** If any step fails (missing code, invalid state, code exchange failure), the user is redirected to `/auth/error` with an `error` query parameter (for example `oauth_invalid_state`).

The route delegates to `handleOAuthCallback` in `apps/web/src/app/api/oauth/oauth-callback-handler.ts`:

```typescript
// Simplified implementation
export async function handleOAuthCallback(request: NextRequest, providerId: string) {
	const code = request.nextUrl.searchParams.get('code');
	const state = request.nextUrl.searchParams.get('state');
	const locale = await getLocale();

	if (!code) {
		return redirect({ locale, href: ROUTES.AUTH_ERROR + '?error=oauth_missing_code' });
	}

	// Validate CSRF state
	const storedState = await getOAuthStateCookie();
	if (!state || state !== storedState) {
		await removeOAuthStateCookie();
		return redirect({ locale, href: ROUTES.AUTH_ERROR + '?error=oauth_invalid_state' });
	}
	await removeOAuthStateCookie();

	// Exchange code for a token and set the session cookie
	const authResponse = await authAPI.connectOAuthCallback(providerId, code, state);
	await setAuthCookies(authResponse.access_token);

	return redirect({ locale, href: await getRedirectUrl(authResponse, ROUTES.DASHBOARD) });
}
```

### Plugin OAuth Callback

**File:** `apps/web/src/app/api/oauth/[providerId]/callback/plugins/route.ts`

**Method:** `GET`

**URL pattern:** `/api/oauth/:providerId/callback/plugins`

A variant of the OAuth callback specifically for plugin OAuth connections (as opposed to login). When a plugin needs OAuth access (e.g., GitHub plugin accessing repositories), this callback handles the token exchange and stores the connection in the plugin's OAuth connection record rather than in the user's auth session.

The flow is similar to the login callback but:

- The resulting tokens are stored as a plugin OAuth connection, not as session cookies.
- The redirect target is the `returnPath` query parameter when it is a safe relative path, otherwise `/settings/plugins/git-provider`, with `oauth_connected` or `oauth_error` and `oauth_provider` query parameters added.

## Implementation Details

### Streaming Utility

The chat route streams with the `ai` SDK: `result.toUIMessageStreamResponse(...)` turns the agent run into a streaming `Response`. The stream is not buffered by Next.js and is delivered to the client in real-time.

### Dynamic Route Segments

The OAuth callback uses Next.js dynamic segments (`[providerId]`) to handle multiple providers with a single route file. The provider ID is extracted from the `params` object:

```typescript
export async function GET(request: NextRequest, { params }: { params: Promise<{ providerId: string }> }) {
	const { providerId } = await params; // 'google', 'github', etc.
}
```

### Cookie Security

All authentication cookies are set with security flags:

| Flag       | Value                               | Purpose                                        |
| ---------- | ----------------------------------- | ---------------------------------------------- |
| `httpOnly` | `true`                              | Prevents JavaScript access (XSS protection)    |
| `secure`   | `true` when the public URL is HTTPS | Only sent over HTTPS                           |
| `sameSite` | `'lax'`                             | CSRF protection while allowing OAuth redirects |
| `path`     | `'/'`                               | Available to all routes                        |
| `maxAge`   | Varies                              | Token-specific lifetime                        |

### API Route vs Server Action

The decision of when to use an API route vs a server action:

| Use API Route When         | Use Server Action When             |
| -------------------------- | ---------------------------------- |
| Streaming responses needed | Simple request/response            |
| External OAuth callbacks   | Form submissions                   |
| Health/status checks       | Data mutations                     |
| Third-party webhooks       | Client-initiated operations        |
| Custom HTTP headers needed | Standard JSON responses sufficient |

## Styling & Theming

API routes have no visual component. They return JSON or streaming data. Most error responses use this JSON shape, with the code in the HTTP status (some routes, such as the chat route, answer plain text):

```json
{
	"error": "Error message"
}
```

## Usage Examples

### Consuming the Streaming Endpoint

```tsx
'use client';

import { useChatContext } from '@/components/ai/ChatProvider';
import { ChatInput } from '@/components/ai/ChatInput';

export function ChatPanel() {
	// ChatProvider posts each message to /api/chat
	const { status, sendMessage, stop } = useChatContext();
	const isStreaming = status === 'streaming' || status === 'submitted';

	return <ChatInput isStreaming={isStreaming} onSubmit={sendMessage} onStop={stop} />;
}
```

### Health Check Integration

```bash
# Used by monitoring/orchestration
curl https://your-app.vercel.app/api/health
# Response: {"status":"OK","message":"Application is healthy"}
```

### OAuth Flow End-to-End

```
1. User clicks "GitHub" under "Or continue with"
2. Client calls connectProvider('github') server action
3. Server action returns OAuth URL
4. Browser redirects to github.com/login/oauth/authorize?...
5. User authorizes on GitHub
6. GitHub redirects to /api/oauth/github/callback?code=...&state=...
7. Callback route validates state, exchanges code for an access token
8. The session cookie is set
9. User is redirected to the dashboard (/)
```

## Related Components

- [AI Components Deep Dive](./ai-components-deep-dive.md) - ChatInterface consumes the streaming endpoint
- [Auth Components](./auth-components.md) - SocialLoginButtons initiate the OAuth flow that ends at callback routes
- [Server Actions Deep Dive](./server-actions-deep-dive.md) - Server actions handle the non-streaming data mutations
- [Settings Components](./settings-components.md) - Plugin OAuth uses the plugin callback route
