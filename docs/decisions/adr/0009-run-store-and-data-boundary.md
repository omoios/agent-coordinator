# ADR-0009 — Run Store and the Postgres data boundary

> Moved 2026-06-12 from `docs/adr/0001-run-store-and-data-boundary.md` into the single
> decision registry (it collided on number 0001 with the hexagonal ADR and was wrongly
> labelled "superseded" — it is orthogonal). **Update 2026-06-12:** D1 was subsequently
> removed entirely (WS3+WS1) — the boundary is now **Postgres-via-Hyperdrive for all
> external state, SQLite only inside Durable Objects**; the original "D1 = chat-only"
> framing below is historical context for the run==session decision, which still stands.

## Status

Accepted — records the decision as built (Slice 4 / tenant-data-boundary).

## Context

The design pack mandates **PostgreSQL = authoritative metadata** and **D1 = chat-only**
(`docs/design/background-agent-platform/12-data-models/conceptual-schema.md`,
`.../02-architecture/postgres-and-d1-data-boundary.md`). The original build had no Postgres
and inverted the boundary: authoritative run/event data lived only in per-DO SQLite
(`src/do/session-do.ts`) and was lost when the Durable Object was reclaimed — so there was
no run history, no cross-tenant billing attribution, no audit reconstruction, and no eval
backing store. This is the prerequisite for the Run History / governance surfaces
(Slices 5–7).

## Decision

**Option A — Postgres (Neon via Hyperdrive).** Authoritative, durable, cross-queryable run
metadata + event log live in Postgres, reached from the Worker/DO through the `HYPERDRIVE`
binding (pg0 locally, Neon in prod). This aligns with the pack and reuses the same store that
already backs Better Auth + app data.

Schema (`src/db/pg/schema.ts`):

- `agent_runs` — one row per run. **Run == session (1:1)**: `run_id` is the session id, so the
  flush is a single idempotent upsert and we avoid inventing a run lifecycle nothing produces
  yet. Indexed on the accountability filters (`tenant_id`, `api_key_id`, `trace_id`). Message-
  level sub-runs can be layered later via a nullable `parent_run_id` without rewriting the table.
- `agent_run_events` — append-only event log, `seq`-ordered, flushed alongside the run row.
- `agent_run_approvals` — append-only review-decision log.

`tenant_id` (= `organization_id`) is on every authoritative row. Provider is hardwired to
`'modal'` until the SandboxProvider adapter lands (Slice 7); the model string is stored and the
provider derived from it, never an independent default (`.opencode/rules/provider-neutrality.md`).

### Flush path (the durable event-sink)

`SessionDO.flushRunToPostgres()` snapshots the run + events on every **terminal transition**:

- `execution_complete` → `completed` / `failed`
- user `stop` → `stopped`
- session `delete` → `deleted`
- **inactivity reclamation (watchdog) → `reclaimed`**

The `reclaimed` transition is the durability fix this slice adds: the inactivity watchdog
(`alarm()` item 4) is the *only* teardown path for a run that never reached a clean terminal
state (the sandbox died/went stale, no `execution_complete`/`stop`/`delete` ever fired). It now
flushes before pruning the in-DO history, so such runs survive reclamation and stay queryable
instead of dying with the DO. The flush is best-effort and idempotent: it no-ops without a
`HYPERDRIVE` binding (or under the `RUN_FLUSH_DISABLED` ops/test kill-switch) and never blocks
or fails the live run (`ctx.waitUntil` + swallowed errors).

## Alternatives

- **Option B — D1 + R2.** Stays on-platform (no external DB); `agent_runs`/`agent_run_events`
  in D1, large artifacts in R2. **Rejected:** diverges from the pack, D1 size/throughput
  ceilings apply, and Postgres was already in the stack for Better Auth + app data.
- **Keep authoritative data in DO SQLite (status quo).** **Rejected:** does not survive DO
  reclamation — the very problem this slice exists to solve.

## Consequences

- Tenant scoping: `tenant_id` on every authoritative row, regardless of store.
- Runs are queryable per org at `GET /api/runs` / `GET /api/runs/:id` after the DO hibernates
  or is reclaimed — including runs torn down by the inactivity watchdog.
- Existing live runs stream unchanged; the flush is an out-of-band snapshot, never on the hot path.

## Follow-up

- The Run History page + `runs` SDK resource consume this store (Slice 5 — done).
- Migration tooling: `npm run db:generate` (drizzle-pg); the `0006` history gotcha means new
  dbs are provisioned by clone/branch, not fresh replay (see `AGENTS.md` gotcha 3).
- A future enhancement could checkpoint the event log incrementally (not only at teardown) for
  even tighter durability on very long runs; deferred — the terminal + reclamation flushes
  cover every path that ends a run today.
