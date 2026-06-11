# Epic 01 — W1b: controller → production cutover

> The worked example of the planning model. Moves the hexagonal port layer from
> "built but not wired" (the W1b gap in `AGENTS.md`) to "production routes through
> `DoAgentController`, real adapters swapped one port at a time."
>
> **Planning artifact — contracts + exit lines only, no implementation steps.**
> Read with: `AGENTS.md` → Known gaps (adapter inventory), `.opencode/rules/architectural-rules.md`,
> `docs/decisions/handoff-controller-cutover.md` (the S1 handoff, now superseded).

## Epic lines

- 🟢 **Green-line:** `src/do/session-do.ts` routes spawn / prompt / cancel through
  a `DoAgentController` constructed in the DO; every port is a **real** adapter
  with passing conformance + fault tests; the old inline Modal spawn path is
  deleted; `walking-skeleton`, `disruption`, `conformance-registry` all green;
  CI green on a real PG service.
- 🔴 **Red-line:** the production sandbox-WS path must stay behavior-identical
  until the final flip (gated by `SANDBOX_RUNTIME`); **never** weaken a
  fail-closed or cross-tenant negative test to go green; provider-neutral
  throughout (no default model/provider); `session-do.ts` edits **serialize**.

## Strategy

Swap **Fake → real, one port at a time**, each its own sprint. Fakes prove the
domain end-to-end first (S1); then each real adapter fills one slot behind the
same interface, gated by its conformance + fault tests, before the final flip.
This is ADR-0004's "interface stable, adapter swappable."

## Sprints

### S1 — Prove controller mode through the REAL SessionDO (all fakes)   [DONE]
- 📐 Contracts: `AgentController` (DoAgentController), `EventSink`
  (DoEventBroadcaster), `CodingAgent` (EchoCodingAgent), `SandboxProvider`
  (FakeProvider) — all behind their interfaces; `AgentRunContract` parsed real.
- 🟢 Green-line: `test/integration/controller-mode-do.test.ts` green (prompt →
  echo tokens stream back as `sandbox_event` frames, terminal
  `execution_complete` last) **and** a disruption test proving each seam
  (`provider.create`, `sink.append`, `agent.error`) fails closed.
- 🔴 Red-lines: prod path untouched; tests not weakened; `parseRunContract` dedup
  serialized after the tests are green.
- Parallel-safe: T1/T2 are `test/`-only (concurrent); T3 dedup serializes on
  `session-do.ts`.
- Research-needed: NO.
- Depends on: none. *(Landed 2026-06-05.)*

### S2 — Real EventSink adapter (DO SQLite, queryable seq)   [DONE]
- 📐 Contracts: `EventSink.append(runId, tenantId, event)` + `resumeFrom(runId)`;
  events append-only, monotonic `(runId, seq)`, duplicate seq rejected.
- 🟢 Green-line: a `DoSqliteEventSink` conformance test (append→read in order,
  duplicate-seq rejected, `resumeFrom` returns last persisted seq) + fault test
  (write failure → fail-closed) green; controller-mode test still green using it.
- 🔴 Red-lines: events table gains a real `seq` column **without** breaking the
  existing `events` schema / hibernation recreate; no wall-clock ordering.
- Parallel-safe: new `src/lib/controller/do-sqlite-event-sink.ts` + its test
  (parallel); one `initSchema()` edit in `session-do.ts` (serializes).
- Research-needed: NO.
- Depends on: S1. *(Landed 2026-06-06 — `SqlEventSink`, commit `e6dccd8`.)*

### S3 — Real SessionState port (DO SQLite)   [DONE]
- 📐 Contracts: `SessionState` (the run/queue/sandbox_state the DO owns today,
  behind a port instead of inline `this.sql`).
- 🟢 Green-line: `DoSqliteSessionState` conformance + fault test green; controller
  reads/writes run state only through the port; hibernation round-trip preserved.
- 🔴 Red-lines: DO SQLite stays the store (no move to PG); idempotent
  `INSERT OR REPLACE` semantics preserved.
- Parallel-safe: new file + test (parallel); `session-do.ts` wiring (serializes).
- Research-needed: RESEARCH — confirm the minimal state surface the controller
  needs vs. what stays DO-private.
- Depends on: S1. *(Landed 2026-06-06 — `DoSqliteSessionState`, commit `d2d6877`.)*

### S4 — Real WebSocketChannel port (client + sandbox hub)   [DONE]
- 📐 Contracts: `Transport`/`WebSocketChannel` — the hibernation-safe WS hub
  (`ctx.acceptWebSocket`, ping/pong, broadcast) behind a port.
- 🟢 Green-line: conformance test (broadcast reaches a connected client; ackId
  critical-event resend until ACK) + fault test (dropped socket → fail-closed)
  green; `ws-streaming.test.ts` still green.
- 🔴 Red-lines: hibernation-safety preserved; critical-event ack set unchanged
  (`execution_complete`, `error`, `snapshot_ready`, `push_complete`,
  `push_error`); bridge wire format identical (cross-file-sync rule).
- Parallel-safe: new port file + test (parallel); `session-do.ts` (serializes).
- Research-needed: RESEARCH — CF DO hibernation + WS observability facts vs. live docs.
- Depends on: S1. *(Landed 2026-06-07 — `DoWebSocketChannel`, commit `746176c`.)*

### S5 — Real SandboxProvider adapter (LocalProvider, local-first)   [DONE]
- 📐 Contracts: `SandboxProvider` 13-state lifecycle (create/restore/snapshot/
  reattach/stop/destroy/getStatus + pause/resume/archive/fork/resize) behind a
  pluggable `SandboxStore` seam (`MemorySandboxStore` for tests, `FsSandboxStore`
  for local dev).
- 🟢 Green-line: `LocalProvider` conformance + lifecycle test (20 tests) green
  against the same FSM the `FakeProvider` passes; full suite green.
- 🔴 Red-lines: identical lifecycle FSM to the fake; filesystem/in-memory only —
  no DB, no cloud; `destroy` is hard teardown.
- Parallel-safe: `src/lib/sandbox/local-provider.ts` + test (parallel).
- Research-needed: NO.
- Depends on: S1. *(Landed 2026-06-07, commit `3823880`. Layer 1 of 3: local →
  sandbox → Modal, per ADR-0004 "local-disk adapter first" + PC-01.)*

### S5-cloud — Real SandboxProvider adapter (Modal)   [PLANNED · demoted]
- The original S5, demoted to a later cloud swap (PC-01): add the Modal adapter
  behind the **same** `SandboxProvider` port AFTER the local-first loop is proven.
  Same contract + fault catalog as LocalProvider; lifecycle/snapshot/restore +
  heartbeat (reconnect window ≥ ~62s) and the WS-drops-on-snapshot invariant.
- Research-needed: RESEARCH — Modal lifecycle/snapshot/restore vs. live docs.
- Depends on: S5 (LocalProvider).

### S6 — Real CodingAgent adapter (OpenCode bridge)   [IN PROGRESS · ~80%]
- 📐 Contracts: `CodingAgent.startSession/prompt/stop/status` (`src/lib/agent/coding-agent.ts`); per-message `seq`;
  bridge event shapes mirrored both sides (cross-file-sync).
- 🟢 Green-line (proven): three real adapters behind the interface — `OpenCodeAgent`
  (880-line HTTP/SSE, `src/lib/agent/opencode-agent.ts`), `AcpAgent` (generic ACP
  to any agent binary, `src/lib/agent/acp-agent.ts`), `OpenCodeAcpAgent` (stdio
  `opencode acp` preset, `src/lib/agent/opencode-acp-agent.ts`). Runner proof:
  `scripts/opencode-acp-loop.ts` (real `opencode acp` → `LocalProvider` →
  `DoAgentController` → real model token → `execution_complete`; ran green
  2026-06-07). Contract test: `scripts/opencode-acp-conformance.ts` (opt-in Node —
  child processes can't run in the Workers vitest pool). `LocalProcessProvider` +
  `scripts/local-sandbox-runtime.ts` now spawn real opencode in isolated
  sandboxes, dial back over a real WS, authenticate, and reach `ready`
  (3 spawn/handshake bugs fixed `e0e6a7a`).
- 🔴 Red-lines: bare model → provider `"unknown"`, never `"anthropic"`; bridge
  protocol changes land in BOTH `sandbox-runtime` and `processSandboxEvent`.
- 🟡 Remaining: (1) `FakeControlPlane.prompt`/`promptThenDropMidStream` test-harness
  methods for the reconnect-resume e2e in `scripts/local-process-sandbox-e2e.ts`;
  (2) `LocalProcessProvider` conformance runner with real agent. The SSE bridge
  adapter (`OpenCodeAgent`) still carries the 10-flake catalog
  (`docs/design/coding-agent-seam/current-reality-and-flake-catalog.md`); the ACP
  path is the primary developer path and bypasses most of them.
- Parallel-safe: `src/lib/agent/opencode-agent.ts` + conformance runner (parallel);
  Python bridge changes (separate package, parallel). Harness methods serialize on
  `src/lib/sandbox/local-bridge/fake-control-plane.ts`.
- Research-needed: RESOLVED (ACP over stdio, not SSE); the flake catalog still
  relevant for the deployed SSE path but not blocking local-first.
- Depends on: S1 (S5 for `LocalProcessProvider` path).

### S7 — Real Gateway adapter wired (LiteLLM)   [PLANNED]
- 📐 Contracts: `Gateway` port + `AgentRunContract.model {gateway, baseUrl,
  defaultRoute, allowedRoutes}`; run-scoped virtual key out-of-band.
- 🟢 Green-line: `LiteLLMGateway` conformance test (route within `allowedRoutes`,
  `defaultRoute ∈ allowedRoutes` enforced) + fault test (429/5xx/budget →
  retry·fallback·surface) green; worker pointed at `litellm.omoios.dev`.
- 🔴 Red-lines: no provider key in the contract; no default provider; budget
  enforced before dispatch (ties to E03).
- Parallel-safe: `src/lib/gateway/` adapter + test (parallel).
- Research-needed: RESEARCH — LiteLLM virtual-key minting + routing vs. live docs.
- Depends on: S1; overlaps E03.

### S8 — The flip + delete the inline path   [PLANNED]
- 📐 Contracts: composition root in the DO constructs `DoAgentController` with
  REAL adapters (S2–S7); `SANDBOX_RUNTIME` gate removed/inverted.
- 🟢 Green-line: prod spawn/prompt/cancel runs through the controller; the old
  inline Modal spawn code is deleted; full suite + a real-Modal smoke green;
  re-introduce a known fault → a test goes RED (the discipline check).
- 🔴 Red-lines: no fake adapters remain in the prod path; no behavior regression
  vs. the old path (golden/replay-equivalence); one-shot, reversible by config.
- Parallel-safe: NO — final `session-do.ts` wiring serializes on everything.
- Research-needed: NO (assuming S2–S7 green).
- Depends on: S2, S3, S4, S5, S6, S7.

## Open plan-contracts (revisit, don't stall)

- **PC-01:** ✅ RESOLVED — local-first flip first. **LocalProvider is S5** (landed
  2026-06-07); **Modal is demoted to S5-cloud**, a later swap behind the same
  `SandboxProvider` port once the local loop is proven (ADR-0004).
- **PC-02:** Eviction loses the in-memory event log (controller `#runs`/sink not
  persisted). Acceptable until S2 lands a durable sink? *Default: yes, S2 closes it.*
- **PC-03:** Do S6 (OpenCode) and S7 (LiteLLM) merge into one "real agent path"
  sprint since they're co-dependent at runtime? *Default: keep separate, gate at S8.*
