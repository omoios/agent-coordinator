# Adapter Contracts

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## Flat view

Three adapters. One contract. Swap them without touching the UI.

```
mock-adapter.ts   → no backend, fast, deterministic
demo-adapter.ts   → pre-written conversation, lifelike pauses
real-adapter.ts   → live sandbox, real events, real costs
```

The UI only imports the adapter through the factory:

```ts
const adapter = createChatRuntime(); // returns mock, demo, or real
```

---

## Contract (what every adapter must do)

```ts
// Every adapter implements this
interface ChatModelAdapter {
  run(input: {
    messages: ThreadMessage[];
    abortSignal?: AbortSignal;
  }): AsyncGenerator<ChatModelRunResult> | Promise<ChatModelRunResult>;

  // run() must:
  //   - accept messages (the conversation so far)
  //   - respect abortSignal (stop immediately when true)
  //   - yield content parts (text, reasoning, tool-call, tool-result)
  //   - finalize with a complete message (status: "complete" or "error")
}
```

## What each adapter does differently

| Concern | Mock | Demo | Real |
|---|---|---|---|
| Backend needed | No | No | Yes (control plane + sandbox) |
| Response content | Static fixture | Sample conversation | Live agent output |
| Streaming | Simulated (fixture steps + delays) | Simulated (message parts + delays) | Real (SSE from sandbox) |
| Session mgmt | None | None | Creates/starts/resumes session |
| Tool call fidelity | Simplified fixture args | Full sample data | Real tool calls |
| Error handling | Fixture-based | Sample-based | Throws SDK errors |
| Abort behavior | Stop yielding fixture steps | Stop iterating messages | Send abort signal to SDK |
| Deterministic | Yes (same input → same output) | Partial (prompt override) | No |

## Adapter selection (`packages/chat/src/lib/config.ts`)

```ts
type ChatMode = "mock" | "real" | "demo";

// Mode is read from VITE_CHAT_MODE env var at startup
// mock  → no backend needed (default)
// real  → requires VITE_API_KEY + control plane running
// demo  → reads getDemoMode() flag, can be toggled at runtime

export function getChatMode(): ChatMode {
  return (import.meta.env.VITE_CHAT_MODE as ChatMode) || "mock";
}

export function getDemoMode(): boolean {
  return getChatConfig().demo?.enabled ?? false;
}
```

## Abort contract

```ts
// The UI calls this when the user clicks "Stop" or navigates away:
function onCancel() {
  abortRef.current = true;        // stops mock/demo iteration
  abortTokenRef.current += 1;     // invalidates in-flight token
  streamAbortRef.current?.abort(); // aborts real adapter's fetch/WS
  useChatStore.getState().setRunning(false);
}
```

Every adapter must check the abort signal before each yield. If the signal
is aborted, the adapter must stop yielding and return immediately. The store
leaves the partial message in place so the user can see what was done before
cancellation.