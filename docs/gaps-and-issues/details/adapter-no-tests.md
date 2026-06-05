# 2026 adapter-no-tests — assistant-adapter has zero test coverage

**Parent gap doc**: [`../gaps-and-issues.md#2026-adapter-no-tests`](../gaps-and-issues.md#2026-adapter-no-tests)

**Status**: Unfixed
**Estimated effort**: 1 day (8–12 tests, one helper file, zero infra changes)
**Risk**: LOW — pure test additions, no production code changes. All tests use stubbed SDK clients (no real backend, no WebSocket). Can be written and verified entirely offline.

**Package**: `packages/assistant-adapter/` — single file `src/index.ts` (168 lines)

---

## Background

The shared assistant-ui adapter (`@agent-coordinator/assistant-adapter`) is consumed by both the Ink CLI (`packages/cli/`) and the web SPA (`packages/chat/`). It drives the core streaming loop that every user interaction flows through:

1. Lazy-creates a `Session` on first turn (or reuses one passed via `sessionId`)
2. Calls `session.start()` once (fire-and-forget Modal spawn)
3. Subscribes to `session.stream()` and translates `StreamEvent`s into assistant-ui content parts (reasoning + tool-call + text, in order)

The CLI package has its own adapter tests (`packages/cli/test/adapter.test.ts` — 173 lines, 5 tests) that test the CLI adapter wrapper, **not** the shared adapter directly. The shared adapter has zero tests.

### Surface to cover

The adapter returns a `ChatModelAdapter` with a single async generator method:

```ts
async *run({ messages, abortSignal }): AsyncGenerator<ChatModelRunResult, void>
```

Events translated:

| StreamEvent | Content part produced | Lines in source |
|---|---|---|
| `token` | `{ type: "text", text }` | 130–134 |
| `reasoning` | `{ type: "reasoning", text }` | 135–139 |
| `tool_call` | `{ type: "agentctl-tool", toolCallId, toolName, argsText, result, status }` | 140–151 |
| `done` | Final reconciliation — yields final `{ type: "text", text }` or empty part | 152–161 |

Edge cases:

- Session reuse (via `opts.sessionId`) vs fresh creation
- `session.start()` called exactly once (not before stream, not twice)
- Empty user message (no text content) → throws
- Last message not a user message → throws
- `abortSignal` is plumbed through to `session.stream({ signal })`
- `turnTimeoutMs` is passed through to `session.stream({ timeoutMs })`
- `onSessionReady` callback is invoked exactly once
- `done` event arrives with `ev.text` that differs from last token — or is identical (no double-yield)

---

## Test file structure

One test file, one helper file:

```
packages/assistant-adapter/
├── src/
│   └── index.ts          (test target — 168 lines, untouched)
└── test/
    ├── adapter.test.ts   (all tests — 1 describe block, ~8–12 tests)
    └── helpers.ts        (shared stubs — FakeAgentCoordinator, helper generators)
```

### `test/helpers.ts` — Shared stubs (~60 lines)

```ts
// Reusable fake SDK types for every test in this file.
// Same pattern as packages/cli/test/adapter.test.ts but generalized.

import type {
  AgentCoordinator,
  Session,
  SessionRow,
  StreamEvent,
} from "@agent-coordinator/sdk";
import type { AdapterOptions } from "../src/index";

// ── Types for test assertions ───────────────────────────────────────────────

export interface YieldedPart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

// ── Factory: build a fake agent-coordinator client ──────────────────────────

export interface FakeClientConfig {
  /** Scripted events that session.stream() yields in order */
  events?: StreamEvent[];
  /** If set, client.sessions.get(id) returns a session with this id */
  existingSessionId?: string;
  /** If true, session.create() rejects with an error */
  createFails?: boolean;
}

export function makeFakeClient(config: FakeClientConfig = {}): AgentCoordinator {
  // Returns an AgentCoordinator whose .sessions.create/.get return a Session
  // whose .stream() yields config.events and .start() resolves to a known shape.
  // Uses `as unknown as AgentCoordinator` internally (the fake does not
  // implement the full SDK interface — only what the adapter calls).
}

// ── Runner: drive the adapter and collect all yielded content parts ─────────

export interface RunResult {
  yields: YieldedPart[][];
  sessionId: string | null;
  onSessionReadyCallCount: number;
}

export async function driveAdapter(
  scripted: StreamEvent[],
  opts?: Partial<AdapterOptions>,
): Promise<RunResult> {
  // Creates a fake client, calls createAdapter(client, opts), sends a
  // user message, collects all yielded parts into an array, and returns
  // them plus metadata about session lifecycle (was session created? was
  // onSessionReady called?).
}
```

### `test/adapter.test.ts` — Tests (~200 lines)

```ts
import { describe, expect, it } from "vitest";
import { createAdapter } from "../src/index";
import { makeFakeClient, driveAdapter } from "./helpers";

describe("assistant-adapter · createAdapter → ChatModelRunResult parts", () => {

  // ── Basic streaming ────────────────────────────────────────────────────

  it("translates token deltas into a single growing text part");

  it("emits reasoning parts before tool and text parts");

  it("merges tool_call events by callId, accumulating state");

  it("emits final text from done event when different from last token");

  it("emits empty text part when done with no content");

  // ── Session lifecycle ──────────────────────────────────────────────────

  it("lazy-creates a session on first run when no sessionId is provided");

  it("reuses an existing session when sessionId is provided");

  it("calls session.start() exactly once for newly-created sessions");

  it("does NOT call session.start() for reused sessions");

  it("invokes onSessionReady callback once on session creation");

  // ── Error handling ─────────────────────────────────────────────────────

  it("throws when last message is not a user message");

  it("throws when user message has no text content");

  it("throws when session.create fails");

  it("throws when session.stream errors before emitting done");

  // ── AbortSignal / timeout ──────────────────────────────────────────────

  it("passes abortSignal to session.stream");

  it("passes turnTimeoutMs to session.stream as timeoutMs");

  it("stops yielding when abortSignal is aborted mid-stream");

  // ── Edge cases ─────────────────────────────────────────────────────────

  it("does NOT double-yield when done text equals last token accumulated");

  it("handles interleaved token / tool_call / reasoning in any order");

  it("yields at least once when only a done event arrives");

  it("handles multiple tool calls with same callId (dedupes)");

});
```

---

## Detailed test descriptions

### Group 1: Basic streaming (5 tests)

These verify the core event-to-part translation. Clone the structure from `packages/cli/test/adapter.test.ts` but call `createAdapter` directly (not the CLI wrapper).

| # | Test | Scripted events | Assertions |
|---|---|---|---|
| 1 | Token deltas | `token(accum="Hel")`, `token(accum="Hello")`, `done(text="Hello")` | Last yield has text part "Hello". At least 2 yields. No double-concat. |
| 2 | Reasoning → tool → text order | `reasoning`, `tool_call(input)`, `tool_call(output)`, `token`, `done` | Last yield has reasoning before tool before text. Tool has `output-available` status. |
| 3 | Tool_call merge by callId | `tool_call(c1, input)`, `tool_call(c1, output)`, `tool_call(c2, input)`, `done` | Final yield has 2 tools, their IDs sorted, c1 in terminal state. |
| 4 | Done overrides token | `token(accum="Hel")`, `done(text="Hello world")` | Final text is "Hello world" (not "Hel"). Yield count = 2 (delta + final). |
| 5 | Empty done | `done(text="")` | Final yield = `[{ type: "text", text: "" }]`. At least 1 yield. |

### Group 2: Session lifecycle (4 tests)

Verify the lazy-init path and the reuse path — these are the adapter's primary responsibility.

| # | Test | Config | Assertions |
|---|---|---|---|
| 6 | Lazy create | No `sessionId` | `client.sessions.create` called. Session ID returned is non-null. |
| 7 | Reuse | `sessionId: "s-abc"` | `client.sessions.get("s-abc")` called. Session ID is "s-abc". |
| 8 | start() called once | New session | `session.start()` called **exactly once**. `sessionStarted` is set. |
| 9 | start() NOT called | Reused session | `session.start()` **never** called (assumes already spawned). |

### Group 3: Error handling (4 tests)

| # | Test | Input | Expected error |
|---|---|---|---|
| 10 | Last msg not user | Messages ending with `{ role: "assistant", content: … }` | `"expected last message to be a user message"` |
| 11 | Empty user text | `{ role: "user", content: [{ type: "text", text: "" }] }` | `"user message had no text content to send"` |
| 12 | Session create fails | `createFails: true` in fake config | Error propagates from `client.sessions.create()` |
| 13 | Stream errors mid-flow | Events: `token`, then `session.stream()` throws | Error propagates out of the generator |

### Group 4: AbortSignal / timeout (3 tests)

| # | Test | Config | Assertions |
|---|---|---|---|
| 14 | AbortSignal passed | `abortSignal` from `AbortController` | Fake session records that `stream()` was called with a `signal` property |
| 15 | Timeout passed | `turnTimeoutMs: 5000` in options | Fake session records that `stream()` was called with `timeoutMs: 5000` |
| 16 | Abort mid-stream | Abort after 2nd token | Generator throws or stops; no yield after abort |

To test abort mid-stream, the test needs a fake `stream()` that yields control back to the adapter so the adapter can check the signal. The easiest approach:

```ts
async function* () {
  const ac = new AbortController();
  // yield a token then yield control — the adapter will check the signal
  yield { type: "token", delta: "Hel", accumulated: "Hel", messageId: "m1" };
  // at this point the test can ac.abort() from outside
  yield { type: "token", delta: "lo", accumulated: "Hello", messageId: "m1" };
  // should not be reached after abort
}
```

The test calls `driveAdapter` with a `signal` that fires after the first yield. The adapter's `for await` should exit when the signal fires.

### Group 5: Edge cases (4 tests)

| # | Test | Rationale |
|---|---|---|
| 17 | No double-yield when done matches token | Regression guard: `done(text="Hello")` after `token(accumulated="Hello")` must not yield again |
| 18 | Interleaved events in any order | Events may arrive out-of-order; parts should still be in the specified order |
| 19 | Yield at least once on bare done | `done(text="")` with no prior events must yield `[{ type: "text", text: "" }]` |
| 20 | Multiple tool calls with same ID | Duplicate `tool_call` with same `callId` but different status — only one entry per ID |

---

## How to test

```bash
cd packages/assistant-adapter

# No existing test runner — add vitest as devDependency first:
npm install --save-dev vitest

# Add to package.json scripts:
#   "test": "vitest run",
#   "test:watch": "vitest"

# Run tests:
npm test
```

### Vitest config

No special config needed for `@cloudflare/vitest-pool-workers` — these are pure unit tests against stubbed SDK types. A simple `vitest.config.ts` (or no config at all — vitest auto-discovers `test/`):

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
  },
});
```

---

## What is NOT tested

| Area | Why not covered |
|------|----------------|
| Real WebSocket connection | Requires a running control-plane worker + Modal sandbox. That's an e2e test, not unit. |
| `step_start` / `step_finish` stream events | Adapter explicitly ignores these (comment in source line 163). |
| Binary / non-text content parts | The adapter only handles `{ type: "text", text }` content. No image/attachment support. |
| Multiple `run()` calls | The adapter creates one session per `createAdapter()` call. Subsequent `run()` calls on the same adapter reuse the same session, which may have terminated. This behavior is not contractually defined. |

---

## Files to create

| File | Lines | Description |
|------|-------|-------------|
| `packages/assistant-adapter/test/helpers.ts` | ~60 | `YieldedPart` type, `FakeClientConfig`, `makeFakeClient()`, `driveAdapter()` |
| `packages/assistant-adapter/test/adapter.test.ts` | ~200 | 20 tests across 5 groups |
| `packages/assistant-adapter/vitest.config.ts` | ~7 | Vitest config (optional — can rely on defaults) |

## Files to modify

| File | Change |
|------|--------|
| `packages/assistant-adapter/package.json` | Add `vitest` devDependency, add `"test"` and `"test:watch"` scripts |

---

## Prior art

The CLI package already has an identical test pattern at `packages/cli/test/adapter.test.ts` (173 lines, 5 tests covering the CLI wrapper). Move the `makeFakeClient` pattern there into the shared package's `test/helpers.ts` so both packages can benefit. However, do NOT create a cross-package dependency — keep the helper self-contained in `packages/assistant-adapter/test/`. The CLI adapter tests test the CLI wrapper, not the shared adapter.
