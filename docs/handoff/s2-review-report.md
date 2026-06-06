# S2 Review Report — Real EventSink (DO-SQLite durable rung)

**Date:** 2026-06-06
**Branch:** `integration/known-gaps-7`
**Step:** Epic-01 W1b cutover — S2 (Real EventSink)
**Status:** ✅ Complete, reviewed, fixed, verified. **Not committed** — awaiting your review.

---

## TL;DR

S2 wires the durable `SqlEventSink` (DO-SQLite, ordered by monotonic `(runId, seq)`)
behind the `EventSink` port. An **independent `reviewer` pass caught a P1 silent
data-loss regression** in my first cut, which I fixed; I then closed the test-coverage
gap that let the regression through, and proved the new test catches it (RED-on-fault →
revert → GREEN). All 188 cutover tests green, typecheck clean, composition-root guard OK.

**The review gate did its job** — the first implementation passed all existing tests but
silently regressed S1. That is exactly the failure the project's "port is a bundle / never
ship a half-built piece that fails silently" discipline is meant to catch.

---

## What S2 delivers

- `SqlEventSink` (already in `a312ead`, 6 conformance tests) is now **wired**, replacing the
  fake-only `DoEventBroadcaster` path when the DO supplies a SQL handle.
- New DO-SQLite table `agent_run_events (run_id, tenant_id, type, data, seq, UNIQUE(run_id, seq))`
  — the durable, ordered rung of the EventSink ladder (architecture-ports.md §3).
- Events now persist durably **and** keep doing everything S1 did (legacy `events` table + client broadcast).

## The P1 regression (found by review, fixed)

**Symptom (silent):** my first `CompositeDurableSink` persisted only to `agent_run_events`
and broadcast — it **dropped the `persist` closure**. Since the DO always supplies `db`, every
controller run took that branch, so agent events (token / tool_call / step_finish /
execution_complete) **stopped landing in the legacy `events` table**.

**Blast radius:** two readers of `events` silently lost agent output for controller runs:
1. `buildRunRecord` (`session-do.ts:1335`) — the Postgres run-log flush that is meant to
   *survive DO reclamation*. It would have flushed only control events.
2. `getMessageEvents` (`session-do.ts:1532`) — `GET /api/sessions/:id/messages/:messageId/events`.

The live broadcast stream was unaffected (identical wire shape), which is why the existing
green tests didn't notice. This **regressed S1** (`DoEventBroadcaster` persisted).

**Fix (boring superset):** `CompositeDurableSink(durable, legacy)` now delegates persist+broadcast
to a `DoEventBroadcaster` (reuse, not reimplement) with the durable `SqlEventSink` rung in front.
Order is durable-first (fail-closed), then legacy persist+broadcast. S2 is now a **strict superset
of S1**: nothing the PG flush / message-events endpoint read is dropped, and the durable rung is
added. Migrating those two readers onto `agent_run_events` is a later step (PG Repository port),
explicitly **out of S2 scope**.

## The coverage gap (P2, closed)

The DO `SqlExecutor` read leg (`query()` → `sql.exec().toArray()`) and real-DO-SQLite persistence
had **zero** coverage — the conformance test uses an in-memory `FakeSqlExecutor`, and the DO
integration test asserted only the broadcast frames. That gap is *why* the P1 slipped through.

Closed it with a test-only `__controller_events` DO action (the repo's established inspection
pattern, cf. `__flush_preview`) + new assertions in `controller-mode-do.test.ts`:
- agent events land in `agent_run_events` (durable) with **ascending seq**, and `durableMaxSeq`
  read back through the `query()` leg equals the last seq;
- agent events **also** land in the legacy `events` table (this assertion is what catches the P1).

## Reviewer's other answers (no action needed)

- **Broadcast wire shape:** IDENTICAL to S1 (`{type:"sandbox_event", event:{type, messageId, seq, ...payload}}`). Safe.
- **`as unknown as T[]` cast** in the DO adapter: justified library-boundary cast (only `SELECT max(seq)` flows through it); complies with `no-any` (uses `unknown`). No hidden bug.
- **Table-name collision** (`agent_run_events` in DO-SQLite vs Postgres): **not** a correctness problem — physically separate stores, no query/migration touches both; a deliberate mirror of the EventSink ladder's PG rung. Readability-only; sanctioned by the handoff.
- **Fail-closed preserved:** `DisruptingEventSink` wraps the whole composite; durable-first ordering means a real durable-write failure throws before broadcast. The `sink.append` disruption test still bites.

## Verification

| Check | Result |
|---|---|
| `controller-mode-do.test.ts` (now incl. persistence assertions) | 1/1 ✅ |
| `controller-mode-disruption-do.test.ts` | 4/4 ✅ |
| `sqlite-event-sink.test.ts` (conformance) | 6/6 ✅ |
| Full cutover surface (`test/integration test/ports test/controller`) | 21 files / 188 tests ✅ |
| Composition-root guard | OK ✅ |
| `tsc --noEmit` | clean ✅ |
| **Integrity check** | drop `persist` → persistence assertion RED (`['user_message','prompt_dispatched'] to include 'token'`), broadcast assertions stay GREEN → revert → GREEN ✅ |

## Files changed (uncommitted)

| File | Change |
|---|---|
| `src/lib/controller/sql-executor.ts` | **NEW** — extracted `SqlExecutor` interface (the SQL port) |
| `src/lib/controller/do-sql-executor.ts` | **NEW** — `createDoSqlExecutor(sql)` Drizzle-style factory (the CF adapter for the port) |
| `src/lib/controller/sqlite-event-sink.ts` | import `SqlExecutor` from new module + re-export |
| `src/lib/controller/create-controller.ts` | `db?: SqlExecutor` opt; `CompositeDurableSink(durable, legacy)`; wiring |
| `src/do/session-do.ts` | `agent_run_events` table in `initSchema()`; memoized `sqlExecutor` field built via `createDoSqlExecutor(this.sql)`; test-only `__controller_events` action |
| `scripts/check-composition-root.ts` | `"sqlite-event-sink"` → `ROOT_ONLY` + `DO_FORBIDDEN` |
| `test/integration/controller-mode-do.test.ts` | persistence assertions (durable + legacy + resumeFrom) |
| docs | `action-log.md`, `current-state.md`, `sprints.ts`, `AGENTS.md` |

## Production safety

Production is **untouched** — controller mode is behind `SANDBOX_RUNTIME=controller`, absent in
prod. The old inline Modal spawn path still runs. The `agent_run_events` table is additive
(`CREATE TABLE IF NOT EXISTS`), so existing DOs are unaffected.

## Proposed commit message

```
feat(s2): wire durable SqlEventSink (DO-SQLite) through composition root

- Extract SqlExecutor port + createDoSqlExecutor() factory into own modules
- Add agent_run_events table (UNIQUE(run_id, seq)) in initSchema()
- CompositeDurableSink(durable, legacy): durable persist + S1 persist/broadcast
  (strict superset of S1 — keeps the PG flush + message-events readers fed)
- Memoized DO SqlExecutor (createDoSqlExecutor) reused across consumers
- Test-only __controller_events action + persistence assertions
- Integrity-checked: drop persist leg → persistence test RED → revert → GREEN
```

## Next step (S3 — awaiting your go-ahead)

Real `SessionState` port: `DoSqliteSessionState` over `ctx.storage.sql` with a hibernate→wake
round-trip conformance test + fault test, wired at the composition root, registered in
`conformance-registry`. **Not started** — per the handoff's review gate.
