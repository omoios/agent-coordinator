# Runtime Abstraction

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The runtime abstraction is the **seam between the UI and the backend**. The UI
talks to a `ChatModelAdapter` — a single interface that can be backed by a
mock script, a demo replay, or a live sandbox. This lets us build the entire
UI against fake data before the backend exists, then swap in the real backend
without changing a single component.

This is the most important architectural decision in the system.

---

## Flat view

```
UI calls "startRun(task)" → adapter does the work → UI gets events
```

The UI doesn't care who produces the events. It only knows:

```ts
interface AgentRuntime {
  startRun(task: string): AsyncIterable<AgentEvent>;
}
```

Three implementations:

```
mockRuntime   → returns pre-written events with artificial delays
demoRuntime   → replays a sample conversation
realRuntime   → connects to a real sandbox via SDK
```

---

## Structured pseudocode

```
// The contract
interface ChatModelAdapter:
  function run(input):
    messages: ThreadMessage[]    // conversation so far
    abortSignal: AbortSignal     // user wants to stop
    returns: AsyncGenerator<ChatModelRunResult>
      // yields content parts (text, reasoning, tool-call, tool-result)

// Three implementations
mockAdapter:
  run(input):
    wait(800ms)
    return { content: [{ type: "text", text: "Mock response" }] }

demoAdapter:
  run(input):
    for each message in sample conversation:
      wait(delay)
      insert user message or append assistant parts
    each yield updates the thread

realAdapter:
  run(input):
    if no session: createSession()
    if not started: session.start()
    prompt = extractText(input.messages.last)
    for each StreamEvent from session.stream(prompt):
      translate to ChatModelRunResult
      yield
```

---

## Real TypeScript

### The adapter interface (from `@assistant-ui/react`)

```ts
// packages/chat uses this contract — it's the framework's built-in type
interface ChatModelAdapter {
  run(messages: ThreadMessage[], abortSignal: AbortSignal):
    Promise<ChatModelRunResult> | AsyncGenerator<ChatModelRunResult>;
}

interface ChatModelRunResult {
  content: ContentPart[];
}

type ContentPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool-call"; toolCallId: string; toolName: string; args: Record<string, unknown>; result?: string }
  | { type: "agentctl-tool"; toolCallId: string; toolName: string; argsText: string; result?: string };
```

### Adapter factory (`packages/chat/src/lib/runtime.ts`)

```ts
export function createChatRuntime(opts?: {
  repo?: string;
  branch?: string;
  model?: string;
  sessionId?: string;
  onSessionReady?: (sessionId: string) => void;
}): ChatModelAdapter {
  const mode = getChatMode();  // "mock" | "real"

  if (mode === "real") {
    return createRealAdapter({
      repo: opts?.repo,
      branch: opts?.branch,
      model: opts?.model,
      sessionId: opts?.sessionId,
      onSessionReady: opts?.onSessionReady,
    });
  }

  // Default: mock adapter (static single-response)
  return createMockAdapter(opts);
}
```

### Mock adapter (`packages/chat/src/lib/mock-adapter.ts`)

```ts
export function createMockAdapter(
  opts?: MockAdapterOptions,
): ChatModelAdapter {
  const fixture = opts?.fixture ?? plainTextFixture();

  return {
    async *run({ messages, abortSignal }) {
      // Simulate the fixture as a streaming response
      for (const step of fixture.steps) {
        if (abortSignal?.aborted) return;
        await wait(step.delayMs ?? 100);

        const parts: MockPart[] = step.parts.map((p) => {
          if (p.type === "text") return { type: "text", text: p.content };
          if (p.type === "reasoning") return { type: "reasoning", text: p.content };
          return {
            type: "tool-call",
            toolName: p.toolName,
            args: p.args,
            result: p.result,
          };
        });

        yield { content: parts } as ChatModelRunResult;
      }
    },
  };
}
```

### Real adapter (`packages/assistant-adapter/src/index.ts`)

```ts
export function createAdapter(
  client: AgentCoordinator,
  opts: AdapterOptions = {},
): ChatModelAdapter {
  let session: Session | null = opts.sessionId
    ? client.sessions.get(opts.sessionId)
    : null;
  let sessionStarted = !!opts.sessionId;  // reused sessions already spawned

  return {
    async *run({ messages, abortSignal }) {
      // Lazy-create + start session on first turn
      if (!session) {
        session = await client.sessions.create({
          title: opts.title ?? "agent-coordinator",
          repo: opts.repo,
          branch: opts.branch,
          model: opts.model,
        });
        opts.onSessionReady?.(session.id);
      }
      if (!sessionStarted) {
        await session.start();      // fire-and-forget Modal spawn
        sessionStarted = true;
      }

      // Extract user prompt from last message
      const last = messages[messages.length - 1];
      const prompt = extractText(last.content);

      // Stream events from control plane
      for await (const ev of session.stream(prompt, { signal: abortSignal })) {
        if (ev.type === "token") {
          yield { content: [{ type: "text", text: ev.accumulated }] };
        } else if (ev.type === "reasoning") {
          yield { content: [{ type: "reasoning", text: ev.accumulated }] };
        } else if (ev.type === "tool_call") {
          yield {
            content: [{
              type: "agentctl-tool",
              toolCallId: ev.callId,
              toolName: ev.tool,
              argsText: JSON.stringify(ev.args),
              result: ev.output,
            }],
          };
        }
        // step_start / step_finish: silently advance
        // error: throws (caught by caller)
        // done: final yield with ev.text, then return
      }
    },
  };
}
```

---

## How the runtime connects to the store

The `useChatRuntime()` hook in `packages/chat/src/lib/chat-runtime-store.ts`
bridges the adapter to the Zustand store via `useExternalStoreRuntime`:

```ts
export function useChatRuntime() {
  const messages = useChatStore((s) => s.messages);
  const isRunning = useChatStore((s) => s.isRunning);
  const suggestions = useChatStore((s) => s.suggestions);

  const onNew = useCallback(async (appendMessage) => {
    // 1. Get user text from AppendMessage
    // 2. If demo mode: replayDemo(userText)
    // 3. If real mode: streamReal(userText)
    // 4. Otherwise: mock response
  }, []);

  const onCancel = useCallback(() => {
    // Abort any in-flight stream
  }, []);

  return useExternalStoreRuntime({
    messages,
    isRunning,
    suggestions,
    onNew,
    onCancel,
  });
}
```

The `onNew` callback has three code paths:

```
path:  mode          action
─────────────────────────────────────────────────
one:   demo          replayDemo() → iterate sample conversation with delays
two:   real mode     streamReal() → lazy-create realAdapter → stream into store
three: default       mock adapter → wait 800ms → single mock response
```

---

## The adapter → store data flow

```
adapter.run() yields ChatModelRunResult
  │
  ▼
adapterPartsToNative(content)   ← translates "agentctl-tool" → "tool-call"
  │
  ▼
useChatStore.getState().updateMessage(assistantId, {
  content: translatedParts,
})
  │
  ▼
Zustand store updates → re-render → ToolUIRegistry dispatches each part
  │
  ▼
Card component renders the tool call
```

The `adapterPartsToNative()` function is the key translation layer:

```ts
export function adapterPartsToNative(
  content: unknown
): Record<string, unknown>[] {
  return (content as Array<Record<string, unknown>>).map((part) => {
    if (part.type !== "agentctl-tool") return part; // text/reasoning pass through

    // Parse argsText JSON into structured args
    let args = {};
    try { args = JSON.parse(part.argsText as string); } catch {}
    args = args && typeof args === "object" ? args : {};

    return {
      type: "tool-call",
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      args,
      argsText: part.argsText,
      ...(part.result ? { result: part.result } : {}),
    };
  });
}
```

This lets the CLI use `agentctl-tool` parts directly (it reads them raw),
while the web SPA remaps to native `tool-call` parts that assistant-ui's
`ToolUIRegistry` can dispatch to card components.