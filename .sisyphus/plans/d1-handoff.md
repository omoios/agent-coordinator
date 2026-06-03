# D1 → Hyperdrive Handoff

## Completed Work (Phase 0 — verified)

| Item | File | Status |
|---|---|---|
| PG auth schema | `src/db/pg/auth-schema.ts` | ✅ Created — 10 Better Auth tables + relations, all types mapped to pg-core |
| PG app schema | `src/db/pg/app-schema.ts` | ✅ Created — 9 app tables, complex partial unique indexes replicated correctly |
| PG pooled client | `src/db/pg/pool.ts` | ✅ Created — Workers-safe `getPgDb()` with connection string cache, pool error handling |
| Full migration plan | `.sisyphus/plans/d1-to-hyperdrive-migration.md` | ✅ Updated — 633 lines with safety governance, wave gates, circuit breakers |

**Evidence**: `npm run typecheck` passes with 0 errors. `lsp_diagnostics` clean on all 3 files. 0 existing files modified.

## Pending Work

```
Phase 1: Better Auth adapter switch ───── CRITICAL PATH (single-threaded)
Phase 2-3: Rewrite 6 lib repos + ~50 controller call sites
Phase 4: Test infrastructure rewrite (25 files)
Phase 5: Cleanup (delete D1 config/files)
```

## Starting Context

- D1 binding `DB` is still active in `wrangler.jsonc` — DO NOT remove until Phase 5
- `src/db/pg/schema.ts` (existing, 10 tables) is untouched — DO NOT modify it
- The new files (`auth-schema.ts`, `app-schema.ts`, `pool.ts`) are PURE ADDITIONS — zero risk
- pg0 (local Postgres) must be running for migration generation: `pg0 start --name agent-coordinator --port 5440 --database agent_coordinator`
- `DATABASE_URL` must point at local PG for `drizzle-kit generate`

## Key Risks for Next Model

1. **[CRITICAL] Better Auth + Hyperdrive compatibility**: Test signup flow FIRST after switching adapter. If `pg` driver hangs with Hyperdrive, switch to `postgres.js`.
2. **Timestamp mapping**: D1 stores epoch integers, PG uses `timestamptz`. Existing data migration scripts must transform these.
3. **FK references to auth tables**: `src/db/pg/app-schema.ts` intentionally OMITTED FK references to organization/user tables (they cross DB boundaries during dual-window). Verify correctness before enabling enforcement.
4. **DO NOT remove D1 binding** until Phase 5 — it must stay as rollback target.
5. **DO NOT touch `src/do/session-do.ts` private SQLite schema** — that's 7 tables used by the Durable Object, not part of this migration.

## What to Do First (recommended order)

1. `drizzle-kit generate --config drizzle.pg.config.ts` → produces migration SQL for the 19 new tables
2. Apply migration locally: `drizzle-kit migrate --config drizzle.pg.config.ts`
3. Verify table creation with `psql` or direct query
4. **Then** switch Better Auth adapter (Phase 1)
5. **Then** rewrite repos + controllers (Phase 2-3 in parallel)
6. **Then** test infrastructure (Phase 4)
7. **Finally** cleanup (Phase 5)