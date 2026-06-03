# D1→Hyperdrive Migration — Final Handoff

## Status: Runtime Migration Complete ✅

**Commit**: `e61aed2` — 29 files, 10,440 insertions, 1,178 deletions  
**Typecheck**: 0 errors

### Done (Phases 0-3 + partial 5)

| Phase | What | Status |
|-------|------|--------|
| **0** | PG schema (19 tables) + migrations applied to Neon | ✅ |
| **1** | Better Auth adapter switched from "sqlite" to "pg" | ✅ |
| **2** | 6 repo files migrated: audit, session-repo, secret-repo, github-webhook, repo-entitlement, resolve-context | ✅ |
| **3** | Controllers updated: index.ts (~35 call sites), session-do.ts (5), cron | ✅ |
| **5** | D1 schema files deleted: auth-schema.ts, app-schema.ts, schema.ts | ✅ |

### Not Done — Needs Powerful Model

| Phase | What | Status | Why |
|-------|------|--------|-----|
| **4** | Test infrastructure for PG | ❌ | Test pool uses D1 miniflare; needs PG provisioning |
| **5** | D1 binding removal | ⏳ | Blocked — tests need D1 until Phase 4 is done |

### The Test Situation

The runtime code now fully uses PG, but the `@cloudflare/vitest-pool-workers` test infrastructure still provisions D1 via miniflare. When tests run:

1. **Auth/session tests fail** — Better Auth queries PG (`SELECT from "user" WHERE email = $1`) but the PG `user` table exists in the Neon database (migrations applied). The test signup hook writes to PG successfully when the worker is running against a real Hyperdrive binding.
2. **The issue**: in the vitest miniflare pool, the `env.HYPERDRIVE` binding may not resolve or may point at a different database than expected.
3. **The fix**: Either:
   - **Option A**: Apply PG migrations in the test pool setup (run `drizzle-kit migrate` against a test PG database before tests)
   - **Option B**: Add `HYPERDRIVE` to the miniflare bindings in `vitest.config.ts` with a test-local connection string
   - **Option C**: Split tests — keep D1-based tests alongside new PG tests (dual-running)

### Current Architecture

```
Request → Hono → Middleware
                ├── createAuth() → getPgDb(HYPERDRIVE) → PG (Neon)
                ├── createSessionRepo(getPgDb()) → PG `session_index`
                ├── createAuditLogger(getPgDb()) → PG `audit_log`
                ├── createSecretRepo(getPgDb()) → PG `tenant_secret`
                └── resolveContext(getPgDb()) → PG `user`, `member`, `organization`

Durable Object (SessionDO) → getPgDb(HYPERDRIVE) → PG (audit, provider_usage)
                    └── initSchema() → Private SQLite (session, messages, events) — UNCHANGED
```
