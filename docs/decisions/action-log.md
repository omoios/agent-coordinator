# Action log — the durable diary

> Append-only. Newest at top. One entry per work session or notable action. This is what an
> agent reads to answer "what did we just do / where did we leave off." Keep it factual;
> decisions go to ADRs, this records *actions*.


## 2026-06-07 — T2 disruption gate IN PROGRESS (verified state before building)

- **Verified, not assumed:** T2-core landed last session (`e59bd24`) = ACP mode flows through
  the **real SessionDO** but is driven by an **in-DO echo router over an in-memory link** — no
  real sandbox WebSocket. `controller-mode-acp-do.test.ts` proves only the *no-sandbox* path.
- **What is NOT built (confirmed by grep, committed + untracked):** no `feed`/`rebind`/
  `notifyClose`/`#acpTransport` wiring in `session-do.ts`; no `createAcpDoSandboxRuntime`; no
  disruption test that drops a real sandbox WS mid-run. `cf-ws-frame-transport.test.ts` tests
  `rebind` only in isolation, not through the DO. `downloads/architecture_diagnostics.zip` has
  no ACP/transport files (it's diagnostics). Git tree clean.
- **Active slice (Kevin picked "Finish T2 disruption gate"):** wire a sandbox-backed ACP
  runtime into the DO so a real (droppable) sandbox WS feeds `CfWsFrameTransport.feed`, with
  `rebind` on reconnect + `notifyClose` on drop — all behind `isAcpMode()` (prod path
  untouched). Gate-first: a RED disruption test through the **real DO** — fake sandbox echoes
  `[SANDBOX]…` (discriminates the sandbox path from the in-DO echo), drops mid-run, reconnects,
  asserts ≥1 token + **exactly one** `execution_complete` (durable dedup) + run completes. On
  the naive `cfWsToStream` it would hang/fail; on the durable transport it survives.
- **Plan:** (1) refine `CfWsFrameTransport` so `connect()` awaits a `rebind` after `notifyClose`
  clears the socket (makes DO-side outbound re-flush to the new socket); (2) add
  `createAcpDoSandboxRuntime` (AcpClient over an injected durable transport, no in-DO router);
  (3) wire upgrade/message/close in `session-do.ts` for acp+sandbox; (4) the RED→green gate.
  Commit in small steps so it's recoverable from `git log` post-compaction.

## 2026-06-06 (later) — S2 review + P1 regression fix (silent data-loss)

- **Ran an independent `reviewer` pass on the S2 wiring before declaring done** (owner asked for a completeness review). It caught a **P1 silent-data-loss regression** the green tests missed: the first `CompositeDurableSink` persisted only to the durable `agent_run_events` and broadcast — it **dropped the `persist` leg**, so controller agent events (token/tool_call/step_finish/execution_complete) stopped landing in the legacy `events` table. Both readers of that table silently lost them: `buildRunRecord` (the Postgres run-log flush that "survives DO reclamation", session-do.ts:1335) and `getMessageEvents` (`GET /api/sessions/:id/messages/:messageId/events`, session-do.ts:1532). This regressed S1 (`DoEventBroadcaster` persisted) — the broadcast stream was unaffected, so it was invisible to the existing tests.
- **Fix (boring/superset):** recomposed `CompositeDurableSink(durable, legacy)` to delegate persist+broadcast to a `DoEventBroadcaster` (reuse, not reimplement) with the durable `SqlEventSink` rung in front — durable first (fail-closed), then legacy persist+broadcast. S2 is now a strict superset of S1: nothing the PG flush / message-events endpoint read is dropped; the durable rung is added. Migrating those two readers onto `agent_run_events` is a later step (PG Repository port), explicitly out of S2.
- **Closed the coverage gap (reviewer P2):** the DO `SqlExecutor` read leg + real-DO-SQLite persistence had ZERO coverage (conformance uses a fake executor; the DO test asserted only broadcast). Added a test-only `__controller_events` DO action and extended `controller-mode-do.test.ts` to assert agent events land in BOTH `agent_run_events` (durable, with ascending seq + `durableMaxSeq` read back via the `query()` leg) AND the legacy `events` table.
- **Integrity check (precise):** surgically dropped the `persist` leg (`DoEventBroadcaster.append`) → the new persistence assertion went RED (`expected ['user_message','prompt_dispatched'] to include 'token'`) while the broadcast/token assertions stayed GREEN — proving the new test isolates the exact P1. Reverted → all GREEN.
- **Composability refactor (owner review):** extracted the DO `SqlExecutor` from an inline object literal in `#buildController()` into a Drizzle-style factory `createDoSqlExecutor(sql)` (`src/lib/controller/do-sql-executor.ts`) — inject the connection once, return a configured port object. Memoized on `this.sqlExecutor` so it's built once per DO and **reused by S3's `DoSqliteSessionState`**. DIP/open-closed: swapping the SQL backend = a new factory, never touching consumers. 188/188 still green; guard + typecheck clean.
- **Verify:** controller-mode-do 1/1, full cutover surface 21 files / 188 tests green, composition-root guard OK, typecheck clean.

## 2026-06-05 (late night) — controller-cutover W1b S1 executed

- **Phase A — Verify (all GREEN):** `controller-mode-do.test.ts` (1/1), `controller-mode-disruption-do.test.ts` (4/4), regression trio (12/12), full suite (1075 passed, 8 skipped), typecheck clean.
- **Phase B-opt — harden control case:** added positive assertions to disruption control test (token count > 0, terminal execution_complete exists). Previously only asserted negatives — a silent no-op would have passed via collector timeout.
- **Phase C — handoff-integrity check (ADR-0002 discipline):** temporarily commented out the fail-closed `broadcastToClients({type:"execution_complete", success:false})` in `#drainControllerPrompt` catch block. The `provider.create disruption` test went RED: `expected null not to be null` at line 204. Reverted immediately; test back to GREEN. The negative tests bite.
- **Working tree is clean:** no uncommitted source changes beyond B-opt (test-only) and the reverted throwaway edit.
## 2026-06-05 (night) — controller-cutover handoff plan written

## 2026-06-06 — S2 landed: Real EventSink (DO SQLite with monotonic seq)

- **Extracted `SqlExecutor` interface** to `src/lib/controller/sql-executor.ts` — standalone so `session-do.ts` can import only the interface (not the concrete `SqlEventSink`), keeping the composition-root guard happy.
- **Added `agent_run_events` table** to `initSchema()`: `(run_id, tenant_id, type, data, seq, created_at, UNIQUE(run_id, seq))` — additive, non-breaking for existing DOs.
- **Built DO `SqlExecutor` adapter** in `#buildController()` — a closure wrapping `this.sql` (CF DO `SqlStorage`) that satisfies the duck-type so `SqlEventSink` can persist durably.
- **Composite EventSink** (`CompositeDurableSink` in `create-controller.ts`): persists durably via `SqlEventSink` (→ `agent_run_events`) AND delegates the S1 persist+broadcast to `DoEventBroadcaster` (→ legacy `events` table + client stream). Strict superset of S1. Resume delegates to the durable sink. (Corrected after review — see 2026-06-06 review entry at top; the first cut dropped the legacy-persist leg.)
- **Wired at composition root**: when `opts.db` is provided, `buildControllerRuntime()` constructs the composite sink; otherwise falls back to `DoEventBroadcaster` (the S1 path).
- **Updated composition-root guard**: added `"sqlite-event-sink"` to `ROOT_ONLY` + `DO_FORBIDDEN`.
- **Handoff integrity check**: injected fault in `CompositeDurableSink.append()` → controller-mode DO test RED (0 tokens). Reverted → GREEN.
- **Tests: all 21 cutover files (188 tests) green** including S2 conformance (6/6), controller-mode DO (1/1), controller-mode disruption (4/4, sink.append seam bites correctly), walking-skeleton, disruption, conformance-registry, fault-injection.
- **Typecheck clean.**

Files changed:
- `src/lib/controller/sql-executor.ts` — NEW (extracted interface)
- `src/lib/controller/sqlite-event-sink.ts` — import from new location + re-export
- `src/lib/controller/create-controller.ts` — `db?` opt + `CompositeDurableSink` + wiring
- `src/do/session-do.ts` — `agent_run_events` table + DO `SqlExecutor` adapter in `#buildController()`
- `scripts/check-composition-root.ts` — `"sqlite-event-sink"` added to ROOT_ONLY + DO_FORBIDDEN

- **Wrote `docs/decisions/handoff-controller-cutover.md`** — a parallelizing-agent handoff to
  land the W1b controller-mode cutover (prove `SANDBOX_RUNTIME=controller` through the REAL
  SessionDO, then commit). 5 tracks split by file-contention: T1 DO-level e2e test + T2
  disruption/fail-closed test are `test/`-only (parallel-safe); T3 `parseRunContract` dedup
  serializes on `session-do.ts`; T4 stray-CSV hygiene; T5 merge.
- **Drafted `test/integration/controller-mode-do.test.ts`** (UNRUN) as the T1 seed: `__init` →
  `__set_runtime_mode:controller` → client WS → POST `/messages` → assert echo tokens stream
  back as `sandbox_event` frames, terminal `execution_complete` last.
- **Also wrote `docs/design/llm-gateway/tenancy-delta.md`** (committed `e498c9f`, pushed) —
  catches the optimistic LLM-gateway design up to the current tenancy model (D1→PG, port layer,
  live LiteLLM, `allowedRoutes` = the policy stub).
- **No source changes, no test run, no commit beyond `e498c9f`.** Controller code untouched
  per Kevin's "don't change anything yet" — the plan is for handoff to the other agent.

## 2026-06-05 (evening) — target locked + learnings layer built

- **Confirmed today's target: real local loop, no Modal** (ADR-0006 Rung 1 + frontend reach).
  Critical path (0→4, each test-gated) written into `current-state.md`. Long pole = a
  `LocalProcessSandbox` adapter (only modal/daytona/fake exist today).
- **Verified the skeleton is green:** 21/21 in-memory tests (conformance + walking-skeleton +
  disruption + golden) in 1.4s. The gap is the cutover + frontend, not more ports.
- **Reviewed the helper's new docs** — `.opencode/rules/architectural-rules.md` (34-rule
  charter distilled) + `docs/design/architecture-retrospective/verification-techniques.md`
  (propagation / metamorphic / property-based / replay-equivalence / golden / stress). Both
  kept; they fill the dimensions the fault-catalog missed.
- **Built the learnings layer** (ADR-0005 realization): `learnings.md` (hot, ~20, seeded with
  L-001…L-009) + `learnings-archive/` (cold, monthly) + rotation rule + milestone-trigger
  convention (hook deferred).
- **Captured the harness-loading caveat** (L-009 + ADR-0005): Claude Code loads only AGENTS.md,
  not `.opencode/rules/*.md` — matters for Kevin's "move rules over + reset instance" plan.
- Still no commits; controller code untouched. Next: Step 0 (frontend reach via echo agent).

## 2026-06-05 (afternoon) — context recovery + decisions packet

- **Recovered nearly-lost notes.** `files.zip` (the 7-file architecture retrospective) and
  `~/Downloads/test_conformance.zip` (bridge harness snapshot) located and preserved into
  the repo: `docs/design/architecture-retrospective/` (+ `_bridge-harness-zip-variant/`).
  Finding: the repo's live harness is ahead of the zip; nothing lost.
- **Confirmed what survived in git:** `a312ead` already carries the port layer, the
  conformance/disruption/walking-skeleton tests, and the full design pack. The only at-risk
  work is the uncommitted `SANDBOX_RUNTIME=controller` wiring.
- **Created this decisions packet** (`docs/decisions/`): README, decision-log, ADRs 0001–0007,
  fault-catalog (load-bearing bearings), current-state, this log, rules-for-agents. All
  DRAFT pending Kevin's confirm/edit.
- **Saved a durable memory pointer** (`recovered-retrospective-pack`) so the pack location +
  the port-bundle DoD survive across sessions.
- **No commits, no code changes.** Controller code untouched per Kevin's direction.

### Decisions captured this session (see ADRs)
- Scrap hard Modal coupling; Modal → adapter; local-disk first (0004).
- Own interfaces shaped by ACP/MCP/OTel/OpenAI; swap gateway adapter (0003).
- Layered memory, repo docs authoritative (0005).
- Walking skeleton grown outward through the same contracts (0006).
- Adopt the controller-flag *intent*, re-derive with context (0007).

### Pending for next session
- Kevin to inspect/export the large chat session; cross-reference into the ADRs.
- Confirm/edit each fault-catalog bearing and each DRAFT ADR.
- Decide D-a … D-d (decision-log.md).
