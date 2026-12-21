---
id: ai-components-deep-dive
title: AI Components Deep Dive
sidebar_label: AI Components
sidebar_position: 22
---

# AI Components Deep Dive

## Overview

The AI components provide an embedded conversational interface within the Ever Works dashboard. Users can chat with AI models directly from a panel docked beside the page without leaving their current workflow. The system supports multiple AI providers, streaming responses via the AI SDK's UI message stream over HTTP, and persists conversation history. All AI components live in `apps/web/src/components/ai/` and rely on the `useChat` hook from `@ai-sdk/react`.

## Architecture

```
ChatProvider (React Context)
├── useChat from @ai-sdk/react (message state and streaming)
├── useLocalStorage (selected AI provider)
├── getGlobalFormSchema → resolveEffectiveDefault (default provider resolution)
│
└── ChatInterface (UI)
    ├── Provider selection menu (ChatToolbar)
    ├── Message list with auto-scroll (ChatMessages)
    ├── Streaming indicator (bouncing dots)
    └── Auto-resize textarea input (ChatInput)
```

The `ChatProvider` wraps the entire AI chat experience in a React Context, making chat state (messages, providers, streaming status) available to any descendant component. `ChatInterface` is the primary consumer that renders the full chat UI.

## Components

### ChatProvider

**File:** `apps/web/src/components/ai/ChatProvider.tsx`

| Prop       | Type        | Description                                    |
| ---------- | ----------- | ---------------------------------------------- |
| `children` | `ReactNode` | Child components that consume the chat context |

`ChatProvider` is a React Context provider that composes two hooks:

1. **`useChat`** (from `@ai-sdk/react`) - Manages the message array, streaming status, and errors. Saved conversations are loaded and stored through the conversation server actions (`listConversations`, `getConversation`, `createConversation`, `deleteConversation`).
2. **`useLocalStorage`** - Keeps the selected AI provider (`chat-ai-provider`) and the model chosen for the next chat (`chat-ai-model`).

On mount, it fetches the global form schema via `getGlobalFormSchema` server action, then uses `resolveEffectiveDefault` from `@ever-works/plugin` to determine the default AI provider. This means the chat automatically selects whatever AI provider the user has configured as their default, unless the browser already holds a configured provider choice.

The context value exposes:

```typescript
interface ChatContextValue {
	messages: UIMessage[];
	setMessages: (messages: UIMessage[] | ((messages: UIMessage[]) => UIMessage[])) => void;
	status: 'submitted' | 'streaming' | 'ready' | 'error';
	error: Error | undefined;
	sendMessage: (text: string, attachments?: ReadonlyArray<ChatAttachmentRef>) => void;
	resetChat: () => void;
	providers: ProviderOption[];
	selectedProvider: string;
	setSelectedProvider: (id: string) => void;
	selectedModel: string | null;
	setSelectedModel: (modelId: string | null) => void;
	conversations: ConversationSummary[];
	loadConversation: (id: string) => Promise<void>;
	// ...more conversation and panel navigation fields
}
```

```tsx
import { ChatProvider } from '@/components/ai/ChatProvider';

<ChatProvider>
	<ChatInterface />
</ChatProvider>;
```

### ChatInterface

**File:** `apps/web/src/components/ai/ChatInterface.tsx`

This component consumes the chat context via `useChatContext()`. Its props are optional: `kind` (renders an Agent's `AgentConversation` instead), `onSwitch` and `onClose`. It renders:

1. **Provider selection menu** - A compact menu in the header where users can switch AI providers. Only shown when multiple providers are available. The model is picked beside the input (`ChatModelSelector`).

2. **Message list** - Scrollable area displaying all messages. User messages are right-aligned with a primary-colored background. Assistant messages are left-aligned with a muted background. Assistant text renders as Markdown, and tool calls render as cards.

3. **Streaming indicator** - When the AI is generating a response, three bouncing dots appear as a visual indicator. The partial content is rendered in real-time as chunks arrive.

4. **Input area** - An auto-resizing textarea at the bottom. Pressing Enter sends the message (Shift+Enter for newlines). A send button is also provided.

**Message flow:**

1. User types a message and presses Enter.
2. The message is appended to the local message list with role `user`.
3. The context's `sendMessage` saves a new conversation on the first message, then calls `useChat`'s `sendMessage`, which POSTs to `/api/chat`.
4. As stream parts arrive, the assistant's response is progressively rendered.
5. On completion, `status` returns to `ready` and the `assistant` message stays in the list.

```tsx
import { ChatInterface } from '@/components/ai/ChatInterface';

// Must be wrapped in ChatProvider
<ChatProvider>
	<ChatInterface />
</ChatProvider>;
```

## Implementation Details

### Streaming Protocol

The chat uses the AI SDK's UI message stream over HTTP. `ChatProvider` creates one `DefaultChatTransport` for `useChat`:

1. A POST request is sent to `/api/chat` with the messages, plus `providerOverride`, `conversationId`, `currentPageUrl`, `attachmentIds` and, when one is pinned, `model`.
2. `prepareChatRequest` adds the tab's workspace scope header to every request.
3. The route (`apps/web/src/app/api/chat/route.ts`) runs the model with its tools and answers with `toUIMessageStreamResponse`.
4. `useChat` reads the stream and updates the assistant message's parts as they arrive.

The streaming endpoint is `/api/chat`, the `api` option of the transport.

### Provider Resolution

The default AI provider is resolved at context initialization time:

1. `getGlobalFormSchema` fetches the global form schema, whose `providers.ai` lists the AI plugins.
2. `resolveEffectiveDefault` from `@ever-works/plugin` picks the provider marked as the default, preferring one that is configured.
3. The resolved provider ID becomes the selection, unless local storage already holds a configured provider (`chat-ai-provider`).

Users can override the selection at any time via the provider menu in the `ChatInterface` header, except while a reply streams.

### Auto-scroll Behavior

The message list auto-scrolls to the bottom when:

- A new message is added (user or assistant).
- New streaming content arrives while the list is already at the bottom.

This is implemented with `useStickToBottom` from `use-stick-to-bottom`, plus a `useEffect` that scrolls down when the message count grows.

### Message Types

Messages are the AI SDK's `UIMessage` type from `@ai-sdk/react`:

```typescript
interface UIMessage {
	id: string;
	role: 'system' | 'user' | 'assistant';
	metadata?: unknown;
	parts: Array<UIMessagePart>; // text, reasoning, tool, file, and other parts
}
```

## Styling & Theming

The chat interface follows the project's design token system:

| Element                  | Light Mode                            | Dark Mode                         |
| ------------------------ | ------------------------------------- | --------------------------------- |
| User message bubble      | `bg-primary/10 text-text`             | `bg-white/9 text-text-dark`       |
| Assistant message bubble | `bg-surface-secondary`                | `bg-white/2`                      |
| Input area               | `bg-white border-border`              | `bg-surface-dark border-white/20` |
| Streaming dots           | `bg-text-muted` with bounce animation | `bg-text-muted-dark`              |

The streaming indicator uses a CSS animation with staggered delays on three dots to create a bouncing effect. The auto-resize textarea grows vertically as the user types, up to a maximum height, then switches to scrollable overflow.

## Usage Examples

### Embedding Chat in a Custom Layout

```tsx
'use client';

import { ChatProvider } from '@/components/ai/ChatProvider';
import { ChatInterface } from '@/components/ai/ChatInterface';

export function AIChatPanel() {
	return (
		<div className="h-full flex flex-col">
			<ChatProvider>
				<ChatInterface />
			</ChatProvider>
		</div>
	);
}
```

### Accessing Chat Context from a Custom Component

```tsx
'use client';

import { useChatContext } from '@/components/ai/ChatProvider';

export function ChatMessageCount() {
	const { messages } = useChatContext();
	return <span>{messages.length} messages</span>;
}
```

## Related Components

- [Dashboard Layout](./dashboard-layout.md) - ChatProvider wraps the dashboard layout, and `ChatPanel` docks the chat beside the page
- [Web API Routes](./web-api-routes.md) - The streaming chat API endpoint
- [Server Actions Deep Dive](./server-actions-deep-dive.md) - getGlobalFormSchema used for provider resolution
