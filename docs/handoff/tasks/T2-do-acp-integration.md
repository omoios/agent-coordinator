# T2 — DO ↔ sandbox ACP integration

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
