# Event Model

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The event model is the **wire format** between the agent runtime (sandbox) and
the UI. Every agent action — thinking, reading files, running commands, making
changes — is represented as a typed event. The UI renders these events as
streaming text, tool cards, terminal output, and diffs.

The same event types power both mock and real mode: the UI never knows which
backend produced them.

---

## Flat view

```
Agent sends events. UI renders cards.
```

Events flow in one direction (sandbox → UI). Each event has a `type` field.
The UI dispatches on `type` to decide what to render.

Types of events:

```
token          → streaming text (the agent "speaking")
reasoning      → model's internal reasoning
tool_call      → agent used a tool (read, edit, bash, etc.)
step_start     → a processing step began
step_finish    → a processing step ended (with cost)
error          → something went wrong
done           → the run is complete
```

---

## Structured pseudocode

```
each event = { type: string, ...fields }

Frontend:
  connect to event stream
  for each event:
    if type == "token":      append text to assistant message
    if type == "reasoning":  show thinking block
    if type == "tool_call":  render tool card (read, edit, bash, etc.)
    if type == "step_start": mark step boundary
    if type == "step_finish": show cost/duration
    if type == "error":      show error card
    if type == "done":       finalize message, stop spinner
```

The UI never knows if events are coming from a real sandbox or a script.

---

## Real TypeScript (from `packages/sdk/src/types.ts`)

```ts
// ── The event union ─────────────────────────────────────────────────

export type StreamEvent =
  | StreamTokenEvent
  | StreamReasoningEvent
  | StreamToolCallEvent
  | StreamStepEvent
  | StreamErrorEvent
  | StreamDoneEvent;

// ── Individual event shapes ──────────────────────────────────────────

export interface StreamTokenEvent {
  type: "token";
  delta: string;         // new text since last event
  accumulated: string;   // full text so far
  messageId: string;     // which message this belongs to
}

export interface StreamReasoningEvent {
  type: "reasoning";
  delta: string;
  accumulated: string;
  messageId: string;
}

export interface StreamToolCallEvent {
  type: "tool_call";
  callId: string;        // stable id for this tool invocation
  tool: string;          // "Read" | "Edit" | "Bash" | "Grep" | ...
  args: unknown;         // tool-specific arguments
  status: string;        // "running" | "complete" | "error"
  output?: string;       // tool result (file contents, test output, etc.)
  messageId: string;
}

export interface StreamStepEvent {
  type: "step_start" | "step_finish";
  messageId: string;
  cost?: number;         // token cost for this step (cents)
  reason?: string;       // why the step ended
}

export interface StreamErrorEvent {
  type: "error";
  message: string;       // human-readable error
}

export interface StreamDoneEvent {
  type: "done";
  text: string;          // final assistant message text
  messageId: string;
  success: boolean;      // did the run complete normally
}
```

---

## How events flow through the stack

```
Sandbox (OpenCode)
  │
  ▼
Bridge (Python, WSS → Control Plane)
  │  event types: token, reasoning, tool_call, step_*, error, done
  ▼
Control Plane (Cloudflare Worker)
  │  relays events to SDK
  ▼
SDK (packages/sdk/src/streaming.*.ts)
  │  AsyncGenerator<StreamEvent>
  ▼
ChatModelAdapter (packages/assistant-adapter/src/index.ts)
  │  translates StreamEvents → assistant-ui content parts
  ▼
useChatRuntime() (packages/chat/src/lib/chat-runtime-store.ts)
  │  feeds parts into Zustand store via useExternalStoreRuntime
  ▼
ToolUIRegistry (packages/chat/src/components/assistant-ui/tool-registry.tsx)
  │  dispatches each part to its card component
  ▼
Card → rendered DOM
```

---

## The translation layer (adapter → UI)

The adapter translates raw `StreamEvent` types into **assistant-ui content
parts**. This is the critical seam that keeps the UI backend-agnostic:

| StreamEvent | Content Part | Rendered By |
|---|---|---|
| `token` | `{ type: "text", text }` | `MarkdownRenderer` |
| `reasoning` | `{ type: "reasoning", text }` | `ReasoningBlock` |
| `tool_call` (tool=Read) | `{ type: "tool-call", toolName: "Read" }` | `FileReadCard` |
| `tool_call` (tool=Edit) | `{ type: "tool-call", toolName: "Edit" }` | `FileEditCard` |
| `tool_call` (tool=Bash) | `{ type: "tool-call", toolName: "Bash" }` | `TerminalCard` |
| `tool_call` (tool=Grep) | `{ type: "tool-call", toolName: "Grep" }` | `SearchResultCard` |
| `tool_call` (general) | `{ type: "tool-call", toolName: "..." }` | `ToolCard` (fallback) |
| `done` | Final `text` part, status → `complete` | Final state |

The adapter assembles parts into a `ChatModelRunResult`:

```ts
interface ChatModelRunResult {
  content: Array<{
    type: "text" | "reasoning" | "tool-call" | "agentctl-tool";
    text?: string;
    toolCallId?: string;
    toolName?: string;
    args?: Record<string, unknown>;
    result?: string;
  }>;
}
```

The UI reads these parts and renders them. It never touches `StreamEvent`
directly — the adapter translates once.

---

## Key rule

**Events are append-only and idempotent.** Each `token` and `reasoning` event
carries the full `accumulated` text, so a consumer can join mid-stream without
missing context. Each `tool_call` carries a unique `callId` that stays stable
across reconnects. The UI merges by `callId`, never duplicates.