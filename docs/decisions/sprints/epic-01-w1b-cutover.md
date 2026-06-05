# Epic 01 — W1b: controller → production cutover

> The worked example of the planning model. Moves the hexagonal port layer from
> "built but not wired" (the W1b gap in `AGENTS.md`) to "production routes through
> `DoAgentController`, real adapters swapped one port at a time."
>
> **Planning artifact — contracts + exit lines only, no implementation steps.**
> Read with: `AGENTS.md` → Known gaps (adapter inventory), `.opencode/rules/architectural-rules.md`,
> `docs/decisions/handoff-controller-cutover.md` (the live S1 handoff).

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

### S1 — Prove controller mode through the REAL SessionDO (all fakes)   [IN FLIGHT]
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
- Depends on: none. *(Being landed now via the background agent + handoff plan.)*

### S2 — Real EventSink adapter (DO SQLite, queryable seq)   [READY]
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
- Depends on: S1.

### S3 — Real SessionState port (DO SQLite)   [PLANNED]
- 📐 Contracts: `SessionState` (the run/queue/sandbox_state the DO owns today,
  behind a port instead of inline `this.sql`).
- 🟢 Green-line: `DoSqliteSessionState` conformance + fault test green; controller
  reads/writes run state only through the port; hibernation round-trip preserved.
- 🔴 Red-lines: DO SQLite stays the store (no move to PG); idempotent
  `INSERT OR REPLACE` semantics preserved.
- Parallel-safe: new file + test (parallel); `session-do.ts` wiring (serializes).
- Research-needed: RESEARCH — confirm the minimal state surface the controller
  needs vs. what stays DO-private.
- Depends on: S1.

### S4 — Real WebSocketChannel port (client + sandbox hub)   [PLANNED]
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
- Depends on: S1.

### S5 — Real SandboxProvider adapter (Modal, behind the port)   [PLANNED]
- 📐 Contracts: `SandboxProvider` 13-state lifecycle (create/start/snapshot/
  restore/reattach/stop/destroy/getStatus) + heartbeat-loss protocol.
- 🟢 Green-line: `ModalProvider` conformance test against the lifecycle FSM +
  fault catalog (create fail, heartbeat lost, reattach fail → restore) green;
  controller drives a real spawn through it in a gated integration test.
- 🔴 Red-lines: WS-drops-on-snapshot invariant honored; reconnect window ≥ Modal
  ceiling (~62s); no Modal specifics leak above the port.
- Parallel-safe: `src/lib/sandbox/modal-provider.ts` + test (parallel).
- Research-needed: RESEARCH — Modal lifecycle/snapshot/restore mechanics vs. live docs.
- Depends on: S1; pairs with S3/S4 before the flip.

### S6 — Real CodingAgent adapter (OpenCode bridge)   [PLANNED]
- 📐 Contracts: `CodingAgent.startSession/prompt/stop/status`; per-message `seq`;
  bridge event shapes mirrored both sides (cross-file-sync).
- 🟢 Green-line: `opencode-agent` conformance test (golden event sequence) +
  fault test (mid-stream error, reconnect-resume from seq) green; bridge↔DO
  parity test green.
- 🔴 Red-lines: bare model → provider `"unknown"`, never `"anthropic"`; bridge
  protocol changes land in BOTH `sandbox-runtime` and `processSandboxEvent`.
- Parallel-safe: `src/lib/agent/opencode-agent.ts` + test (parallel); Python
  bridge changes (separate package, parallel).
- Research-needed: RESEARCH — OpenCode SSE shapes (use fixtures+golden, not
  OpenAPI-pinned); ACP alignment.
- Depends on: S1.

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

- **PC-01:** Does S5 (real Modal) ship before S8, or do we flip on fakes→local
  first (ADR-0004 "local-disk adapter first") and demote Modal to a later swap?
  *Captured for decision — default: local/fake e2e flip first, Modal as S5 after.*
- **PC-02:** Eviction loses the in-memory event log (controller `#runs`/sink not
  persisted). Acceptable until S2 lands a durable sink? *Default: yes, S2 closes it.*
- **PC-03:** Do S6 (OpenCode) and S7 (LiteLLM) merge into one "real agent path"
  sprint since they're co-dependent at runtime? *Default: keep separate, gate at S8.*
