# Integration contract — connecting your ACP-over-WebSocket agent

> **For the agent building the ACP-over-WebSockets wrapper.** This is the exact
> seam your wrapper plugs into, the contract it must satisfy, and the one-line
> self-test that proves it fits. Build against this and it drops into the
> local-process sandbox (Epic-04 S3) with no changes on my side.

## TL;DR — implement ONE small thing

Don't write a new `CodingAgent`, and **don't touch the bridge.** Implement a new
**`AcpTransport`** (a WebSocket variant of the existing `spawnAcpTransport`) and
feed it to the generic `AcpAgent`. You get a fully-conformant `CodingAgent` for
free — the ACP lifecycle, `session/update → AgentEvent` mapping, and the Client
(permission + fs) handler are already done and identical across agents.

```ts
// Your whole deliverable, essentially:
export function wsAcpTransport(url: string, opts): AcpTransport {
  return { async open(): Promise<AcpConnection> {
    // 1. open a WebSocket to `url`
    // 2. adapt it to Web streams and hand both to acp.ndJsonStream(...)
    const stream = acp.ndJsonStream(wsWritable /* Uint8Array sink */, wsReadable /* Uint8Array source */);
    return { stream, dispose: () => ws.close() };
  }};
}

// Then a one-line preset (mirrors openCodeAcpAgent):
export const openCodeWsAgent = (o) =>
  new AcpAgent({ name: "opencode-acp-ws", transport: wsAcpTransport(o.url, o) });
```

That's it. `AcpAgent` already implements `CodingAgent`.

## Don't confuse the TWO WebSocket layers

There are two independent WS hops. **You own only the second one.**

| Layer | Hop | Owned by | Files |
|---|---|---|---|
| **A. Bridge transport** | sandbox ⇄ control-plane (DO) | **me — done** | `ws-bridge-transport.ts`, `fake-control-plane.ts` |
| **B. Agent transport** | bridge ⇄ coding-agent (ACP) | **you** | new `wsAcpTransport` in `src/lib/agent/` |

Do **not** touch `local-bridge/*`. Your wrapper produces a `CodingAgent`; the
bridge injects it. The bridge handles seq / ackId / reconnect / buffering — you
do **not**.

## The exact seam (copy these — they won't change)

From `src/lib/agent/acp-agent.ts`:

```ts
export interface AcpConnection { stream: acp.Stream; dispose(): void; }
export interface AcpTransport  { open(): Promise<AcpConnection>; }
// You implement AcpTransport. spawnAcpTransport (stdio) is the existing example
// at acp-agent.ts:43 — yours is the WebSocket twin.
```

From `src/lib/agent/coding-agent.ts` — what `AcpAgent` already produces (you do
**not** implement this; it's what the bridge consumes):

```ts
export interface AgentEvent {
  kind: "token" | "reasoning" | "tool_call" | "tool_result"
      | "step_finish" | "execution_complete" | "error";
  messageId: string;          // echo the prompt's messageId on EVERY event
  seq: number;                // per-message counter (AcpAgent sets this)
  payload: Readonly<Record<string, unknown>>;
}
export interface CodingAgent {
  readonly name: string;                              // e.g. "opencode-acp-ws"; NEVER a default provider
  startSession(handle): Promise<{ agentSessionId: string }>;
  prompt(input: { content: string; model: string | null; messageId: string }): AsyncIterable<AgentEvent>;
  stop(reason: string): Promise<void>;
  status(): Promise<{ healthy: boolean; detail?: string }>;
}
```

## What you must get right inside `open()`

`acp.ndJsonStream(writable, readable)` wants a `WritableStream<Uint8Array>` (frames
you send to the agent) and a `ReadableStream<Uint8Array>` (frames the agent sends
back) — newline-delimited JSON, one ACP message per line. The stdio transport
gets these from `child.stdin/stdout` (`acp-agent.ts:47-50`). You build them from a
WebSocket:

- **writable**: a `WritableStream` whose `write(chunk: Uint8Array)` does `ws.send(chunk)`.
- **readable**: a `ReadableStream` that `enqueue`s each inbound WS message as a
  `Uint8Array`. Preserve ndJSON framing — if your WS delivers message-per-frame,
  ensure each frame is exactly one `\n`-terminated JSON line (buffer/split if the
  socket can coalesce or split).
- **dispose()**: close the WS (and any keepalive). Must be idempotent.

Edge cases to handle (these are what break ACP streams in practice):
1. **Framing**: never deliver a half-line or two-lines-as-one to `ndJsonStream`.
2. **Backpressure**: respect the WritableStream's `desiredSize` / `ws.bufferedAmount`.
3. **Close**: when the WS closes, end the readable (don't hang the `for await`).

## How it wires together (S3 runtime entrypoint — my side)

You don't write this; it's where your agent lands. The bridge gets your agent in
the `agent` slot:

```ts
import { openCodeWsAgent } from "../agent/your-ws-agent";          // YOUR factory
import { LocalSandboxBridge } from "./local-bridge/local-sandbox-bridge";
import { WsBridgeTransport } from "./local-bridge/ws-bridge-transport";

const agent = openCodeWsAgent({ url: process.env.OPENCODE_ACP_URL! });   // ← your wrapper
const identity = { sandboxId, sessionId, authToken, controlPlaneUrl };   // from env the DO injects
const bridge = new LocalSandboxBridge({ agent, transport: new WsBridgeTransport(identity), identity });
await bridge.run();
```

## Prove it fits — the one-line self-test

Add your agent to the shared conformance suite. If this passes, you're done — it
is the *identical* bar `FakeCodingAgent`/`EchoCodingAgent` already meet:

```ts
// test/agent/coding-agent-conformance.test.ts  (or a Node-lane test if it needs a live socket)
runCodingAgentConformanceSuite("OpenCodeWsAgent", () => openCodeWsAgent({ url: testServerUrl }));
```

It checks: `name` non-empty · `startSession` returns a distinct id per call ·
`prompt` yields ≥1 event · **strictly increasing seq** · **final event is
`execution_complete`** · **every event echoes the prompt's `messageId`** ·
`stop()` resolves · `status().healthy === true`. (See
`test/agent/coding-agent-conformance.test.ts:33`.)

> If your transport needs a live WebSocket the conformance run can't provide
> in-pool, put the run in the **Node lane** (`test/node/**`, `npm run test:node`)
> like the bridge tests — it has a real socket runtime.

## Hard rules (non-negotiable, enforced)

- **Provider-neutral.** No default model/provider anywhere. A bare model (no `/`)
  → provider `"unknown"`, **never** `"anthropic"`. `name` is an adapter label, not
  a provider. (`.opencode/rules/provider-neutrality.md`)
- **You do NOT own seq / ackId / reconnect / buffering** — the bridge does. Just
  yield `AgentEvent`s from `prompt()`; the bridge re-sequences to run-monotonic
  seq and acks criticals. (`local-sandbox-bridge.ts:#forward`)
- **Determinism in the agent layer**: no `Date.now()` / `Math.random()` /
  `crypto.randomUUID()` — ids come from the ACP agent, seq is a counter
  (R33; `acp-agent.ts:17`).
- **Node-runtime only** — your transport pulls node/WS APIs, so it's wired via the
  runtime entrypoint, never imported by the Workers DO.

## Checklist for your wrapper

- [ ] `wsAcpTransport(url, opts)` returns `AcpTransport` (`open()` → `{ stream, dispose }`).
- [ ] `stream = acp.ndJsonStream(wsWritable, wsReadable)` with correct ndJSON framing.
- [ ] `dispose()` closes the socket, idempotent, ends the readable on WS close.
- [ ] A one-line preset factory (mirror `openCodeAcpAgent` in `opencode-acp-agent.ts`).
- [ ] `runCodingAgentConformanceSuite("…", () => yourFactory(...))` is GREEN.
- [ ] `name` is provider-neutral; no default model.
- [ ] Lives in `src/lib/agent/`; does not import anything under `local-bridge/`.

## File anchors

- Seam to implement: `src/lib/agent/acp-agent.ts:38` (`AcpTransport`), `:43` (`spawnAcpTransport` — the stdio example to mirror).
- Preset to mirror: `src/lib/agent/opencode-acp-agent.ts`.
- Contract you satisfy: `src/lib/agent/coding-agent.ts`.
- Conformance: `test/agent/coding-agent-conformance.test.ts:33`.
- Where you land (don't edit yet): the S3 runtime entrypoint wires `LocalSandboxBridge` + `WsBridgeTransport` + your agent.
- Don't touch: `src/lib/sandbox/local-bridge/*`.
