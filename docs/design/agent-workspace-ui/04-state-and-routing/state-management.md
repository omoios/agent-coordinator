# State Management

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The Zustand store that holds all mutable UI state — messages, thread metadata,
run status, and UI preferences. It's the single source of truth that the
runtime adapter writes to and the UI components read from.

---

## Flat view

```
Store = global state bucket

┌──────────────┐
│ Zustand      │
│  .messages[]  │ ← ThreadMessage[]
│  .activeId    │ ← string | null
│  .isRunning   │ ← boolean
│  .suggestions │ ← string[]
│  .addMessage()│
│  .update()   │
│  .reset()    │
└──────────────┘
     │
     ├── persist → localStorage (survives page refresh)
     └── hook → useExternalStoreRuntime (drives assistant-ui)
```

---

## Store shape (`packages/chat/src/store/chat-store.ts`)

```ts
interface ChatState {
  // ── Core state ──────────────────────────────────────────────────
  messages: ThreadMessage[];      // full conversation history
  activeThreadId: string | null;  // currently active thread
  isRunning: boolean;             // is the agent currently working
  suggestions: string[];          // composer suggestion chips

  // ── Actions ─────────────────────────────────────────────────────
  addMessage: (message: ThreadMessage) => void;
  updateMessage: (id: string, patch: Partial<ThreadMessage>) => void;
  removeMessagesFrom: (id: string) => void;  // truncate from message id
  resetThread: () => void;
  setRunning: (running: boolean) => void;
  setSuggestions: (suggestions: string[]) => void;
  clearSuggestions: () => void;
}
```

---

## Store creation

```ts
import { create } from "zustand";
import { persist } from "zustand/middleware";

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      // Initial state
      messages: [],
      activeThreadId: null,
      isRunning: false,
      suggestions: [
        "Fix the failing tests",
        "Explain this codebase",
        "Add a new API endpoint",
        "Find and fix security issues",
      ],

      // Actions
      addMessage: (message) =>
        set((state) => ({ messages: [...state.messages, message] })),

      updateMessage: (id, patch) =>
        set((state) => ({
          messages: state.messages.map((m) =>
            m.id === id ? { ...m, ...patch } as ThreadMessage : m
          ),
        })),

      removeMessagesFrom: (id) =>
        set((state) => {
          const idx = state.messages.findIndex((m) => m.id === id);
          if (idx === -1) return state;
          return { messages: state.messages.slice(0, idx) };
        }),

      resetThread: () => set({ messages: [], activeThreadId: crypto.randomUUID() }),

      setRunning: (isRunning) => set({ isRunning }),

      setSuggestions: (suggestions) => set({ suggestions }),

      clearSuggestions: () => set({ suggestions: [] }),
    }),
    {
      name: "agent-coordinator-chat",
      version: 1,
      partialize: (state) => ({
        // Don't persist transient state
        messages: state.messages,
        activeThreadId: state.activeThreadId,
        suggestions: state.suggestions,
        // isRunning intentionally omitted — don't restore running state
      }),
    },
  ),
);
```

---

## How the store connects to the runtime

The `useChatRuntime()` hook bridges Zustand → assistant-ui:

```ts
export function useChatRuntime() {
  const messages = useChatStore((s) => s.messages);
  const isRunning = useChatStore((s) => s.isRunning);
  const suggestions = useChatStore((s) => s.suggestions);

  const onNew = useCallback(async (appendMessage) => {
    // 1. Get the user's text
    // 2. Determine mode (mock/demo/real)
    // 3. Create adapter + stream
    // 4. Feed events into store via addMessage/updateMessage
  }, []);

  const onCancel = useCallback(() => {
    // Abort all in-flight streams
  }, []);

  return useExternalStoreRuntime({
    messages,
    isRunning,
    suggestions: suggestions.map((prompt) => ({ prompt })),
    onNew,
    onCancel,
  });
}
```

`useExternalStoreRuntime` is the bridge pattern: it takes Zustand state and
returns an object that assistant-ui treats as its runtime. When Zustand state
changes (via `addMessage`/`updateMessage`), assistant-ui re-renders the
thread.

---

## Data flow for a single message

```
1. User types message → Composer fires onNew()
2. onNew() calls:
     store.addMessage(makeUserMessage(text))  ← user bubble appears
     store.setRunning(true)                    ← spinner starts
     store.addMessage(makeAssistantMessage())  ← empty assistant bubble
3. Adapter.run() yields content parts
4. For each yield:
     store.updateMessage(assistantId, {
       content: adapterPartsToNative(chunk.content),
     })                                      ← card/text appears
5. Adapter.run() completes:
     store.updateMessage(assistantId, {
       status: { type: "complete", reason: "stop" },
     })                                      ← final state
     store.setRunning(false)                  ← spinner stops
```

---

## What persists across refreshes

| Field | Persisted? | Why |
|---|---|---|
| `messages` | ✅ Yes | Conversation survives page reload |
| `activeThreadId` | ✅ Yes | Can resume same thread |
| `suggestions` | ✅ Yes | Quick-access commands |
| `isRunning` | ❌ No | Never restore mid-run state |

---

## What does NOT yet exist (gaps)

- **Run state machine** — `isRunning: boolean` is too coarse. Need formal
  states: `idle | planning | searching | editing | testing | awaiting_approval |
  pr_ready | completed | failed`
- **Thread multi-plexing** — currently one thread at a time. Target: multiple
  threads (runs) switchable from history sidebar.
- **Run metadata in store** — cost, duration, model, repo, branch — currently
  only in demo data, not in the Zustand store for real mode.