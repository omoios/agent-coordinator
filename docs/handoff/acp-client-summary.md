# acp-client — handoff summary

**Date**: 2026-06-07
**Package**: `packages/acp-client/` (`@agent-coordinator/acp-client` v0.1.0)
**Status**: feature-complete, 19 tests passing, typecheck clean

---

## What we built

A single package with two independent halves:

### 1. AcpClient (connects TO an ACP agent)
Uses `@agentclientprotocol/sdk` (`ClientSideConnection`). The DO uses this to talk to sandboxes that speak ACP.

| File | What |
|---|---|
| `src/client.ts` | `AcpClient` class — `initialize()`, `newSession()`, `prompt()`, `cancel()`, `closeSession()`, `setMode()` |
| `src/handler.ts` | `createHandler()` — callback-driven `Client` implementation (permissions, file ops, terminals) |
| `src/stdio-transport.ts` | `createStdioTransport()` — spawn child process, ndjson over pipes |
| `src/ws-transport.ts` | `createWebSocketTransport()` — WebSocket, auto-upgrades http→ws |
| `src/memory-transport.ts` | `createMemoryTransport()` — in-process `TransformStream` pairs for tests |

### 2. AcpRouter (acts AS an ACP agent)
Zero dependencies, pure JSON-RPC 2.0. Chat clients or other services talk ACP to the DO through this.

| File | What |
|---|---|
| `src/acp-router.ts` | `createAcpRouter()` — handles `initialize`, `session/new`, `session/prompt`, `session/cancel`, `session/close`. Pluggable `runAgent` generator. |
| `src/acp-crossws.ts` | `acpCrossWsHooks()` / `acpCrossWsHandler()` — wire the router into CrossWS or Hono |

### Usage

**DO → sandbox (AcpClient):**
```ts
const client = new AcpClient({ stream, handler: { onSessionUpdate } });
await client.initialize();
const sess = await client.newSession({ cwd, mcpServers, additionalDirectories });
const { updates, response } = await client.prompt(sess.sessionId, { prompt: [...] });
```

**Sandbox → DO (AcpRouter):**
```ts
const router = createAcpRouter({
  send: (msg) => ws.send(JSON.stringify(msg)),
  runAgent: async function* ({ promptText, signal }) { ... },
});
ws.on("message", (data) => router.handleText(data.toString()));
```

### Verification

- **19 tests** across 4 suites, all passing:
  - `client.test.ts` — 6 unit tests (handler + memory transport)
  - `handler-sdk.test.ts` — 1 integration (createHandler + SDK)
  - `acp-minimal.test.ts` — 2 e2e (AcpClient full lifecycle with simulated agent)
  - `acp-router.test.ts` — 10 tests (initialize→prompt→cancel→close, custom agents)
- **Smoke tested** against `omp acp` (Oh My Pi v15.10.0):
  - 11/11 capabilities pass (list, fork, resume, load, close, MCP http+sse, embedded context, image)
  - Read files, write files, list directories, run bash, use tools — all confirmed
- **Typecheck** clean (`tsc --noEmit`)

---

## What still needs to be done

### A. DO integration (~40 lines of adapter code)

Three small pieces of wiring in `src/do/session-do.ts`:

**1. CF WebSocket → Stream adapter** (~20 lines)

The DO uses `ctx.acceptWebSocket()` which returns a Cloudflare `WebSocket`. The ACP SDK expects a `Stream` (`{ readable, writable }`). Need a trivial adapter:

```ts
function cfWsToStream(ws: WebSocket): Stream {
  return {
    readable: new ReadableStream({
      start(ctrl) {
        ws.addEventListener("message", (e) => ctrl.enqueue(JSON.parse(e.data)));
        ws.addEventListener("close", () => ctrl.close());
        ws.addEventListener("error", (e) => ctrl.error(e));
      },
    }),
    writable: new WritableStream({
      write(msg) { ws.send(JSON.stringify(msg)); },
    }),
  };
}
```

**2. Replace `processSandboxEvent` switch with `onSessionUpdate` callback**

Current (~200 lines, `session-do.ts:639`):
```ts
private async processSandboxEvent(event, ws) {
  switch (event.type) {
    case "heartbeat": ...
    case "token": ...
    case "reasoning": ...
    case "tool_call": ...
    // ...
  }
}
```

Replace with:
```ts
const handler: HandlerCallbacks = {
  onSessionUpdate: (update) => {
    this.persistAndBroadcast(update);
    if (isCriticalEvent(update)) this.sendAck(update);
    if (isExecutionComplete(update)) this.flushRunToPostgres("completed");
  },
  onRequestPermission: (req) => this.forwardPermissionToChatClient(req),
  onReadTextFile: (req) => this.readSandboxFile(req),
  onWriteTextFile: (req) => this.writeSandboxFile(req),
};
```

**3. Handle `requestPermission` flow**

When the sandbox agent calls a tool, ACP sends a `requestPermission` to the DO. The DO needs to:
- Forward it to the chat client WebSocket
- Wait for user response (approve/deny)
- Return the decision to the agent

This is new functionality — currently tool calls auto-execute. With ACP, they're gated.

### B. Sandbox bridge update

The sandbox bridge (`packages/sandbox-runtime/`) currently sends raw `{type: "chunk"}` events. For ACP, it needs to implement the ACP Agent interface. Two options:

1. **Use the SDK's `AgentSideConnection`** — OpenCode already supports ACP mode. Run `opencode acp` in the sandbox and it speaks ACP natively.

2. **Wrap the existing bridge** — adapt the current event stream into ACP `session/update` notifications. The `acp-event-mapper.ts` patterns from Oh My Pi show exactly how to do this.

OpenCode's native ACP mode is the cleaner path — no translation layer.

### C. MCP server provisioning

Already supported by the protocol. When creating a session, the DO passes `mcpServers` in `newSession()`:

```ts
await client.newSession({
  cwd: "/workspace",
  mcpServers: [
    { type: "sse", name: "github", url: "...", headers: [...] },
    { type: "stdio", name: "filesystem", command: "npx", args: [...] },
  ],
  additionalDirectories: ["/shared/other-repo"],
});
```

The DO needs to:
- Store user/org MCP server configs (D1 or Postgres)
- Resolve credentials (encrypted tenant secrets) at session creation time
- Pass them into `newSession()`

### D. Security checklist

| Item | Status | Notes |
|---|---|---|
| Auth token check pre-WebSocket | ✅ Existing | No change |
| DO tenant isolation (`orgId:sessionId`) | ✅ Existing | No change |
| AES-GCM secrets per tenant | ✅ Existing | No change |
| Zod schema validation on all messages | ✅ ACP provides | Built into SDK |
| Permission gating on tool calls | ⚠️ Needs wiring | DO forwards to chat client |
| File access path allowlist | ⚠️ Needs wiring | DO check in `onReadTextFile`/`onWriteTextFile` |
| Cancel safety (notification, no response) | ✅ ACP provides | `session/cancel` is fire-and-forget |
| Rate limiting | ✅ Existing | Heartbeat watchdog |
| Audit logging | ⚠️ Needs wiring | Log all ACP interactions to `audit_log` |

---

## What NOT to do

- Do NOT add `crossws` as a dependency — CF Durable Objects use native `ctx.acceptWebSocket()`. The `acpCrossWsHooks` are for non-CF servers.
- Do NOT use the `AsyncIterable` pattern from the old `AcpClient.prompt()` — it was replaced with `{ updates, response }` for correctness.
- Do NOT edit generated files (`drizzle/*.sql`, `worker-configuration.d.ts`, `auth-schema.ts`).
- Do NOT change the `RESERVED_SYSTEM_KEYS` merge order in `buildSandboxEnvVars()`.

## How to run tests

```bash
cd packages/acp-client
npm test                    # vitest run (19 tests)
npx tsc --noEmit           # typecheck
npx tsx test/smoke-omp.ts  # manual smoke against omp acp (needs omp installed)
```

## How to continue

1. Write the CF WebSocket → Stream adapter (~20 lines)
2. Replace `processSandboxEvent` with an `AcpClient` instance in `session-do.ts`
3. Update the sandbox bridge to speak ACP (use OpenCode's native `acp` mode)
4. Wire `requestPermission` to the chat client WebSocket
5. Add path allowlist for file read/write
6. Run the existing test suite to verify nothing broke
