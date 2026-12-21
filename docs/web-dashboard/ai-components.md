---
id: ai-components
title: AI Chat Components
sidebar_label: AI Chat Components
sidebar_position: 6
---

# AI Chat Components

The AI chat system provides a conversational interface for creating works using natural language. It is built on two main components in `src/components/ai/` -- a context provider and the chat UI -- backed by the `useChat` hook from `@ai-sdk/react`.

## Architecture Overview

```
ChatProvider (context)
  |-- fetches AI provider list from generator-form schema
  |-- wraps useChat (@ai-sdk/react) for message state and streaming
  |-- manages selected AI provider
  |
  ChatInterface (UI)
      |-- reads context via useChatContext()
      |-- renders message bubbles, provider selector, input form
```

The chat system streams responses from the web route `/api/chat` (`src/app/api/chat/route.ts`) through the AI SDK's `DefaultChatTransport`. The route answers with a UI message stream (`toUIMessageStreamResponse`), so each message is a list of typed parts: text and tool calls.

## ChatProvider

**File**: `src/components/ai/ChatProvider.tsx`

The provider wraps the `useChat` hook and adds AI provider management via React Context.

```typescript
interface ChatContextValue {
	messages: UIMessage[];
	status: 'submitted' | 'streaming' | 'ready' | 'error';
	error: Error | undefined;
	stop: () => void;
	sendMessage: (text: string, attachments?: ReadonlyArray<ChatAttachmentRef>) => void;
	resetChat: () => void;
	providers: ProviderOption[];
	selectedProvider: string;
	setSelectedProvider: (id: string) => void;
	// ...model pin, saved conversations and panel navigation
}
```

**Initialization Flow**:

1. Creates a `useChat` instance (id `ever-works-chat`) for message state
2. On mount, calls `getGlobalFormSchema()` server action to fetch available AI providers
3. Extracts the `providers.ai` array from the form schema response
4. Uses `resolveEffectiveDefault()` from `@ever-works/plugin` to auto-select the default provider when the saved choice is missing or not configured
5. Stores providers in local state and the selected provider in local storage (`chat-ai-provider`)

**Provider Option Shape**:

```typescript
interface ProviderOption {
	id: string;
	name: string;
	icon?: PluginIcon;
	configured: boolean;
	isDefault?: boolean;
}
```

**Usage**:

```tsx
// In a layout or page component
<ChatProvider>
	<ChatInterface />
</ChatProvider>
```

**Context Hook**:

```typescript
// Throws if used outside ChatProvider
const context = useChatContext();
```

## ChatInterface

**File**: `src/components/ai/ChatInterface.tsx`

The main chat UI component. It reads all state from `useChatContext()`. Its optional props are `kind` (renders an Agent's `AgentConversation` instead of the assistant), `onSwitch` and `onClose`.

### Component Structure

The interface is divided into four vertical sections:

1. **Header** (`ChatToolbar`) -- Title ("Ever SI"), AI provider selector, History menu, "New chat" button, and the switch and close buttons when the panel passes `onSwitch` and `onClose`
2. **Message List** (`ChatMessages`) -- Scrollable area with message bubbles, or `ChatWelcome` with suggestions when there are no messages yet
3. **Error Banner** -- Displayed when an error occurs
4. **Input Form** (`ChatInput`) -- Auto-resizing textarea with send button

### Provider Selector

When multiple AI providers are available, the header renders `ChatProviderSelector`, a button that names the active provider and opens a menu of providers:

```tsx
if (providers.length < 2) return null;

<button type="button" onClick={() => !isStreaming && setOpen((p) => !p)}>
	{active?.icon && <PluginIcon icon={active.icon} name={active.name} size={14} plain />}
	<span>{active?.name ?? t('selectProvider')}</span>
	<ChevronDown />
</button>;
```

Unconfigured providers are shown with reduced opacity, disabled, and labeled "Not configured". The active provider shows a checkmark icon.

### Message Handling

Messages use the AI SDK `UIMessage` type, and `ChatMessages` renders each one with `ChatMessage`:

| Role        | Visual Style                                        | Description         |
| ----------- | --------------------------------------------------- | ------------------- |
| `user`      | Light primary tint (`bg-primary/10`), right-aligned | User input messages |
| `assistant` | `bg-surface-secondary` background, left-aligned     | AI responses        |

**Streaming Indicator**: While the reply has not started, three animated bouncing dots are shown with the "Thinking..." label. As content arrives, assistant text renders incrementally as Markdown (`ChatMarkdown`), and each tool call renders as a `ChatToolResult` card.

**Error Display**: Errors are shown in the banner above the input. A failed tool call shows its error text in its `ChatToolResult` card.

### Streaming Flow

`ChatInput` calls the context's `sendMessage`, which `ChatProvider` defines:

```typescript
async (text: string, attachments?: ReadonlyArray<ChatAttachmentRef>) => {
	// 1. On the first message, save a conversation titled from the text (60 characters at most)
	if (!conversationIdRef.current) {
		const conv = await createConversation(selectedProviderRef.current, title, modelPin ?? undefined);
		updateConversationId(conv.id);
	}

	// 2. Stream the reply from /api/chat
	chatRef.current.sendMessage(
		{ text: body },
		{
			body: {
				providerOverride: selectedProviderRef.current,
				...(selectedModelRef.current ? { model: selectedModelRef.current } : {}),
				conversationId: conversationIdRef.current,
				currentPageUrl: pathnameRef.current,
				attachmentIds: attachmentUploadIds(refs)
			}
		}
	);
};
```

**Chunk Processing**: `useChat` appends the streamed parts to the assistant message itself. Its `status` moves from `submitted` to `streaming`, then to `ready` or `error`; the interface treats `submitted` and `streaming` as streaming.

### Input Behavior

The textarea auto-resizes up to 160px max height:

```typescript
const autoResize = () => {
	const el = textareaRef.current;
	if (!el) return;
	el.style.height = 'auto';
	el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
};
```

**Enter Key**: Submits the form (without Shift). `Shift+Enter` creates a new line.

**Send Button**: Disabled when there is no text and no attachment, or while a file uploads. Uses a `SendHorizonal` icon from Lucide. While a reply streams, a stop button replaces it and calls `stop`.

### Reset Conversation

The "New chat" button (disabled while streaming) calls the context's `resetChat`:

```typescript
const resetChat = useCallback(() => {
	chatRef.current.setMessages([]);
	setSeedModel(selectedModelRef.current ?? '');
	setThreadModel(null);
	updateConversationId(null);
	refreshConversations();
}, [refreshConversations, setSeedModel, updateConversationId]);
```

### Auto-Scroll

`ChatMessages` uses `useStickToBottom` from `use-stick-to-bottom`, and scrolls to the bottom when the message count grows:

```typescript
useEffect(() => {
	if (messages.length > prevCountRef.current) {
		scrollToBottom();
	}
	prevCountRef.current = messages.length;
}, [messages.length, scrollToBottom]);
```

When the list is not at the bottom, a round arrow button scrolls back down.

## Integration with Generation System

The AI chat's primary purpose is to help users create works through natural conversation. The `/api/chat` route gives the model a set of tools (`src/lib/ai/tools/`) that call the platform, for example:

1. `createWorkWithAI` and `createWorkManual` to create a work
2. `getWorkConfig` and `updateWork` to read and change its configuration
3. `generateItems` to trigger item generation

Each tool call shows in the reply as a `ChatToolResult` card.

The `providerOverride` field sent with each message allows the user to choose which AI provider processes their request, independent of the work's default provider configuration.

## Styling

The chat interface uses Tailwind CSS with the project's design token system:

- **Dark mode**: All elements use `dark:` variants for full dark mode support
- **Brand colors**: User messages use `bg-primary/10`, assistant messages use `bg-surface-secondary`
- **Animations**: Streaming dots use `animate-bounce` with staggered delays
- **Typography**: User message text uses `text-xs` with `leading-relaxed` and `whitespace-pre-wrap`; assistant text renders as Markdown
