# T2 — DO ↔ sandbox ACP integration

> **Building blocks DONE + pushed (2026-06-07):** `CfWsFrameTransport`
> (`src/lib/sandbox/local-bridge/cf-ws-frame-transport.ts`, gate
> `test/sandbox/cf-ws-frame-transport.test.ts`) + the keystone proof
> (`test/node/acp-over-durable.e2e.test.ts`: real `AcpClient` ⇄ durable ⇄
> `AcpRouter`, survives reconnect). **Remaining = the flag-gated `session-do.ts`
> wiring below** (prod-critical, most-contended file — do it as a focused pass).

## Precise wiring (anchored to current session-do.ts)
Mirror the existing **controller-mode** pattern (gated by `SANDBOX_RUNTIME==="controller"`
/ `__set_runtime_mode` at `:1158`, composed at `buildControllerRuntime` `:1815`). Add
an **`acp`** mode the same way — prod (Modal custom-protocol) path untouched.

1. **Accept (`:472`)** — when a sandbox WS connects in acp mode, construct
   `CfWsFrameTransport(ws)` → `new DurableFrameTransport(t, { isCritical: acpIsCritical })`
   → `durableAcpStream(durable)` → `new AcpClient({ stream, handler })`. Construct in
   the composition root (`create-controller.ts`), not inline (`check-composition-root`).
2. **Inbound (`webSocketMessage` `:540`)** — `if (acpMode) { this.#acpTransport.feed(message); return; }`
   *before* the custom-protocol `processSandboxEvent` branch. Keep `file_put_ack` etc.
   on the legacy path.
3. **Close (`webSocketClose`)** — `this.#acpTransport.notifyClose(code)`; on the next
   sandbox dial, `rebind(newWs)` (OD-4 — DO re-accepts; sandbox owns reconnect/replay).
4. **AcpClient handler** — `onSessionUpdate → persistAndBroadcast` (the existing
   `EventSink.append` + `DoEventBroadcaster` path, NOT a new one); `session/prompt`
   terminal → `flushRunToPostgres(stopReason)`; `onRequestPermission` → forward to the
   chat client, **idle/timeout → DENY** (fail-closed); `onReadTextFile`/`onWriteTextFile`
   with a path allowlist.
5. **Queue (`processMessageQueue`)** — in acp mode a dequeued prompt calls
   `AcpClient.prompt(sessionId, …)` instead of sending a custom `prompt` command.

## NEW gate (design §0.4 — the load-bearing one)
`test/integration/controller-mode-acp-do.test.ts` (mirror `controller-mode-do.test.ts`):
flip `__set_runtime_mode acp`, connect a fake sandbox that speaks ACP over the durable
envelope, post a message → assert tokens stream to the client + terminal; **then drop
the sandbox WS mid-run → reconnect → the run still reaches `completed`, no loss/dup.**
Built on `CfWsFrameTransport` this passes; built on the naive `cfWsToStream` it fails.
---


> **Owner:** the DO-integration agent. **Depends on:** T1 (`durableAcpStream`,
> `DurableFrameTransport`). **Serializes on:** `src/do/session-do.ts` (most-contended
> file — hold other session-do.ts work behind this). **Spec:** design §0.1, §4, §6, §9.

## Goal (one line)
Replace the DO's hand-rolled `processSandboxEvent` switch with an `AcpClient`
consuming the **durable** ACP stream (T1), keeping every existing behavior — queue,
heartbeat, alarms, terminal flush, tenant isolation — intact.

## Where it slots in (design §0.1 — do not invent new paths)
- Driven from the **existing FIFO queue** (`processMessageQueue`) — the only dispatcher.
- Events reach chat **only** via `EventSink.append` → `DoEventBroadcaster`.
- `heartbeat`, alarms, terminal flush-to-Postgres, Modal `snapshot`/`push` are **NOT**
  `session/update`s — keep them on their existing non-ACP path.

## Build (design §6)
1. **Durable-WS → ACP Stream adapter** = `durableAcpStream(...)` from T1. **Replace
   `cfWsToStream`** (the naive one in `acp-client-summary.md`).
2. **`AcpClient`** in place of the switch: `onSessionUpdate` → `persistAndBroadcast`;
   `session/prompt` terminal → `flushRunToPostgres(stopReason)`.
3. **`request_permission` → chat client, FAIL-CLOSED.** Forward to chat, await
   approve/deny; **idle/disconnected approver within timeout → DENY** (never hang
   the agent). The DO translates ACP↔chat (OD-1: chat stays on its existing stream,
   does NOT speak ACP).
4. **`fs/read|write` callbacks with a path allowlist** (deny traversal / outside-cwd;
   mirror `mcp-config.ts`).
5. **Composition root:** construct `AcpClient` + the transport **only** in the
   composition root (`create-controller.ts`), never inline in `session-do.ts`.

## Gates (design §0.3–§0.5)
- **Standing suite green** + `controller-mode-do` + `controller-acceptance` stay green.
- **Update `scripts/check-composition-root.ts`** — add `acp-client` / the durable
  transport to the forbidden-outside-composition-root list.
- **NEW gate (the load-bearing one):** an ACP disruption test against the **REAL DO
  adapter** — sandbox WS drops mid-run → reconnect → run still reaches `completed`,
  terminal not lost, no dup. (The ACP analog of S2 B6 / `controller-mode-disruption`.)
  *If built on `cfWsToStream`, this goes red.*
- **NEW gate:** `request_permission` idle → **deny**, agent not hung.

## DoD
Both new gates green; controller-mode + acceptance green; composition-root + adapter
gates green; **handoff-integrity**: construct `AcpClient` inline in session-do.ts →
composition-root gate red; auto-approve on permission timeout → deny gate red.

## Red-lines
Tenant isolation untouched (`multi-tenant-invariants.md`). Don't move snapshot/push
onto the ACP path. Provider-neutral. Never weaken a fail-closed/cross-tenant test.
ACP only over the durable transport — never a raw socket.
