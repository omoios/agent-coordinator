# Harness discovery — search before you build

> **Trigger:** when asked to build a new test-harness capability (e.g. "add `prompt()` to
> `FakeControlPlane`"), run this discovery workflow FIRST before writing any code.

## Why this exists

The project has multiple parallel harness layers (TS `FakeControlPlane`, Python
`fake_control_plane.py`, ACP client/router, bridge runtime, Node test helpers, Workers test helpers)
that often already implement pieces of what you need. Building from scratch when half the job is
already done is the single largest source of redundant code in this repo. **Check first; build only
what's missing.**

## The 6-dimension sweep

Run these 6 searches in parallel. Each dimension is independent — launch them concurrently.

### Dimension 1 — Python harness (`packages/sandbox-runtime/tests/harness/`)
The Python `fake_control_plane.py` may already implement the capability. Look for methods named after
what you're building (`prompt`, `stream`, `collect`, `waitFor*`, `expect`).

### Dimension 2 — ACP client / router stack
`packages/acp-client/src/` and `src/lib/sandbox/local-bridge/durable-acp-stream.ts` contain
stream-collection, event-routing, and prompt-dispatch patterns. `AcpClient.prompt()` is the canonical
send-stream-collect implementation.

### Dimension 3 — CodingAgent adapters + controller
`src/lib/agent/*-coding-agent.ts` and `src/lib/controller/controller-impl.ts` implement the
Prompt→AsyncIterable<AgentEvent> pattern. Their consumers show the standard event-drain loop.

### Dimension 4 — The existing API you're extending
Read the target file's FULL public API first. Know every existing method, its signature, and what
it returns. The build should compose existing primitives, not duplicate them.

### Dimension 5 — Bridge protocol command/event shapes
`src/schemas/bridge-protocol.generated.ts` and `packages/sandbox-runtime/tests/harness/protocol.py`
define the exact JSON shapes for commands and events. Your harness must speak these shapes.

### Dimension 6 — Test helpers in other test files
`test/**/*.test.ts` often contain `waitForFrame`, `collectFramesUntil`, `eventsFor`, and
stream-drain helpers. These may be duplicated across files — find the best one and consider
consolidating.

## Output

After the sweep, produce a 2-column table:

| Exists (file:line) | Missing (must build) |
|---|---|
| method/pattern + location | what needs new code |

Then build ONLY the missing column. If everything exists, just wire it.

## Update this doc

When a sweep finds that something is TRULY missing and you build it, add a dated entry below:

### 2026-06-07 — `FakeControlPlane.prompt` / `promptThenDropMidStream`

**Sweep result:** Most pieces existed.
- `send(sandboxId, command)` — already sends JSON to sandbox socket
- `waitForEvent(sandboxId, pred, ms)` — already waits for one matching event
- `eventsFor(sandboxId)` — already buffers ALL inbound events
- `dropConnection(sandboxId)` — already kills the socket
- `waitForReconnect(sandboxId, ms)` — already resolves on reconnect
- Bridge already handles `{type:"prompt", content, messageId}` (routes to CodingAgent via
  `LocalSandboxBridge.#handle` line 142)
- `<acp-agent>: prompt before startSession` — `startLocalSandboxRuntime` was missing the
  `agent.startSession()` call before `bridge.run()` (fixed in `local-runtime.ts`)

**Built:** `FakeControlPlane.prompt(text, opts?)` (25 lines) and `promptThenDropMidStream(text,
opts)` (60 lines) — thin compositions of existing API. Added `normalizeEvent` to flatten bridge
`payload.text` → top-level `text` for test ergonomics.

**Files changed:** `src/lib/sandbox/local-bridge/fake-control-plane.ts`,
`src/lib/sandbox/local-bridge/local-runtime.ts`, `src/lib/sandbox/local-provider.ts`,
`src/lib/sandbox/local-process-provider.ts`, `scripts/local-process-sandbox-e2e.ts`.
