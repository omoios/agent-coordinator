# Event Log — Design Spec

> **Status:** Design spec (paper, not yet implemented). This is the plan to implement
> contract-first; do NOT skip to code. TypeScript + Postgres in the **control plane** — not
> the Python sandbox runtime. Companion: `../coding-agent-seam/current-reality-and-flake-catalog.md`
> (the wire contract) and the bridge↔DO parity loop (`test/bridge-protocol-parity.test.ts`).

## 1. Why this exists (the one idea)

A single **append-only event log** is the integration substrate for the whole system. It is
the source of truth for *what is actually happening* in any run, and the foundation that later
unlocks **replay**, **status tracking**, **stress/fuzz testing**, and (further out) observability
export. Today run state lives transiently in the DO's SQLite and only reaches Postgres as a
best-effort *terminal* snapshot — so abnormal deaths lose the detail and there is no general,
queryable record. This spec makes Postgres the **append-on-ingestion** log from event #1.

The shape of every event is already pinned by `src/schemas/bridge-protocol.generated.ts`
(the `BRIDGE_PROTOCOL` contract, asserted in both Python and TypeScript). **This doc records
event *instances*; the parity loop pins event *shapes*.** They compose: the log can only hold
events whose kinds the contract knows.

## 2. Scope

**In scope:** the durable, normalized, append-only `agent_run_events` log; its write path; its
read/replay/status queries; the normalized `AgentEvent` type.

**Out of scope (do NOT write these into this work):** the policy system, the meta-solver /
"environment with rules", ACP adapter work, OpenTelemetry export, conversation fork. Several of
those are *enabled by* this log and are tracked separately; one (policy) is explicitly on hold.

## 3. Current state (grounded — verify before building)

- `agent_runs` (Postgres) = terminal run metadata, `run_id == session_id` (1:1).
- `agent_run_events` (Postgres) **already exists** with a **non-unique** index on `(run_id, seq)`
  (see `src/db/pg/schema.ts` ~`:106`). It is written best-effort at terminal flush, not on
  ingestion.
- The DO (`session-do.ts:processSandboxEvent`) persists each event to DO SQLite + broadcasts to
  clients, but PG is not written per-event.

So this is an **upgrade**, not a greenfield build. (This aligns with — and supersedes the
informal note in — `../sandboxes-and-snapshots/decoupled-architecture.md` §8.)

## 4. The normalized event

One TypeScript type, one Zod schema, single source of truth (control plane). Field names are
the contract; the other agent must not fork a second shape.

```
AgentEvent
  runId:   string         -- == sessionId (1:1 today)
  seq:     number         -- monotonic per run; ordering + exactly-once key
  kind:    string         -- MUST be a member of BRIDGE_PROTOCOL.bridge_events
  source:  "user" | "agent" | "environment"
                          -- attribution, kept INDEPENDENT of any LLM role, so synthetic /
                          -- framework events can never be misattributed to a real user
  payload: jsonb          -- the event body (the wire payload for that kind)
  traceId: string | null  -- whole-stack trace correlation (existing trace_id scheme)
  ts:      timestamptz
```

Storage invariants:
- **`UNIQUE(run_id, seq)`**, written `ON CONFLICT DO NOTHING` — append-on-arrival, idempotent.
  A re-sent event (same `run_id,seq`) collapses to one row.
- **Order is reconstructed at READ time** (`ORDER BY seq`). Gaps are tolerated and never block a
  write — no in-memory contiguity gate (that would head-of-line-block the ingest).

`seq` is the per-run monotonic counter. It is the same `seq` identified as the highest-leverage
reliability fix in the flake catalog — threading it producer→consumer is a precondition here, so
this work and that fix share the same change.

## 5. Write path (ingestion-time)

1. The DO writes each inbound bridge event to PG **on arrival** in `processSandboxEvent`
   (append-only), in addition to its existing SQLite persist + client broadcast.
2. PG becomes the **system of record** from event #1; DO SQLite is demoted to a low-latency
   relay cache for client fan-out, not the durable truth.
3. The write is fire-and-forget relative to the ack/broadcast (never block the live path on the
   PG write; failures are retried, not fatal).

## 6. Read path — replay + status

- **Replay** = `SELECT … WHERE run_id = ? ORDER BY seq`. The full history of a run, deterministic.
- **Status of everything** = fold the event stream of a run into its current state (a pure
  reducer over `ORDER BY seq`). "What is actually happening" becomes a query, not a guess.
- These two queries are what make the later **stress/fuzz testing** possible: feed recorded (or
  synthetic) event streams in, fold them, and assert the resulting status — no live agent needed.

## 7. Contract-first build order (for the implementer)

Each step has a clear done-when. Build top to bottom; do not start the write path before the
type + migration exist.

1. **`AgentEvent` type + Zod schema** (TS, control plane). Done-when: `kind` is constrained to
   `BRIDGE_PROTOCOL.bridge_events`; a unit test rejects an unknown kind and an invalid `source`.
2. **Migration**: add `source` column; replace the non-unique `(run_id, seq)` index with a
   **UNIQUE** one; backfill/dedup existing rows. Done-when: migration applies clean from the
   test path and `ON CONFLICT DO NOTHING` is idempotent under a duplicate insert.
3. **Ingestion write-path** in the DO. Done-when: a prompt run produces one PG row per event,
   in `seq` order, with correct `source`, and a re-sent critical event does not duplicate.
4. **Read/replay query + status fold** (pure reducer). Done-when: folding a run's events yields
   the same status the DO reports live.
5. **Status endpoint** (read-only, org-scoped) over the fold. Done-when: returns a run's current
   status + last `seq` from PG alone (no DO needed), surviving DO hibernation.

## 8. What this unlocks (later, not now)

Recorded for direction only — none of these are part of this work:
- **Replay / conversation fork** (re-run from any `seq`).
- **Drift / conformance monitor** (run the parity invariants live over the stream).
- **Stress/fuzz harness** (throw many synthetic streams at the fold).
- **OpenTelemetry export** (the log is the natural span/event source).
