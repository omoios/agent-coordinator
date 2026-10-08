# D1 → Postgres Hyperdrive Migration Plan

**Status**: Draft  
**Author**: Sisyphus (2026-06-03)  
**Source**: [Ultrawork Loop] Audit + migration plan for replacing D1 with Postgres via Cloudflare Hyperdrive

---

## Safety & Governance (CRITICAL — Read Before Executing Any Wave)

### Pre-Flight Checks (MANDATORY before every wave)

Before any agent writes a file, run these checks and document the result:

```
[ ] `git status` — working tree is clean (or stashed)
[ ] `git log --oneline -3` — know where you are
[ ] Current branch is NOT main/production
[ ] pg0 or Neon dev DB is running and reachable
[ ] `npm run typecheck` passes on current code
[ ] `npm test` passes on current code
```

If ANY check fails: **STOP. Do not proceed. Fix first.**

### Structural Guardrails (Cannot Be Violated)

| Rule | Why | Enforced By |
|------|-----|-------------|
| **Never delete a D1 file until its PG replacement is verified in production** | Data loss | Grep for `env.DB` — must be zero across ALL source files before the file is removed |
| **Never remove `d1_databases` from wrangler.jsonc until Phase 5** | Keeps D1 as rollback target | The binding is harmless if unused; removing it is the LAST step |
| **Do NOT modify `src/db/pg/schema.ts`** (the existing one) | 10 existing PG tables + 6 migrations depend on it — breaking it breaks environment profiles and runs | All new PG tables go in NEW files (`pg/auth-schema.ts`, `pg/app-schema.ts`), then export-merged through a new index |
| **`resolveContext` must always be the single org resolver** | Multi-tenant isolation invariant | Never duplicate org-resolution logic |
| **System env var merge order in `buildSandboxEnvVars` must not change** | Security — preventing secret escalation | If the merge logic is touched, verify `RESERVED_SYSTEM_KEYS` still override user secrets |
| **DO NOT touch `src/do/session-do.ts` private SQLite schema** | Not part of this migration | The `initSchema()` method stays untouched |
| **PG migrations must be additive (CREATE TABLE only) until Phase 5** | Zero risk to existing data | Review every generated SQL before applying |

### Per-Wave Checkpoint Gates

Every wave has an **exit gate** that must pass before the next wave starts:

```
WAVE EXIT GATE ──┬── `npm run typecheck` → 0 errors
                  ├── `grep -c 'env\.DB' src/` → expected count (documented per wave)
                  ├── `grep -c 'drizzle-orm/d1' src/` → expected count
                  ├── `grep -c 'D1Database' src/` → expected count
                  └── All Wave-specific tests pass
```

### Circuit Breakers

| Condition | Action |
|-----------|--------|
| `npm run typecheck` fails after wave | **STOP** — fix before any other work |
| Any agent makes changes outside its scope | **REVERT** those changes, restart the agent with stricter bounds |
| Two consecutive waves fail verification | **ESCALATE** to Oracle before proceeding |
| `git status` shows unexpected modified files | **INVESTIGATE** — do not proceed without explanation |
| A PG migration generates DROP TABLE or ALTER COLUMN on existing tables | **REVIEW** before applying — this is unexpected during additive phases |

### Blast Radius Limits

Each wave is scoped to a **maximum number of files** to keep risk contained:

| Wave Type | Max Files Modified | Review Style |
|-----------|-------------------|--------------|
| Schema (new files) | 3 new files | Quick — no existing code touched |
| Repo migration | 1 file + its test file | Per-file review |
| Controller migration | 3 files per sub-wave | Route-group review |
| Cleanup | No limit (deletions) | Full grep verification |

### Execution Order

```
Phase 0 (additive schemas)
  ├── Gate: typecheck + migration applies cleanly
  ▼
Phase 1 (Better Auth adapter switch — CRITICAL PATH)
  ├── Gate: auth tests pass against PG
  ▼
Phase 2-3 (repos + controllers — PARALLELIZABLE)
  ├── Gate: typecheck + per-repo tests
  ▼
Phase 4 (test infrastructure)
  ├── Gate: full test suite + grep zero D1 refs
  ▼
Phase 5 (cleanup)
  └── Gate: grep zero D1 refs in src/
```

---

## Executive Summary

The project currently uses **D1 (Cloudflare SQLite)** as its primary relational store for auth, secrets, session metadata, audit logs, and GitHub integration data. A **Postgres (Neon + Hyperdrive) parallel track already exists** with 10 tables + 6 applied PG migrations but covers only the environment-profiles and runs subsystems.

This plan migrates **everything off D1** and onto Postgres through the already-configured `HYPERDRIVE` binding. The DO-private SQLite (per-session tables in `session-do.ts`) is **not part of this migration** — it stays as each DO's private state.

**Migration scope**: ~35+ D1 call sites in `src/index.ts`, 6 library modules, the Better Auth adapter, test infrastructure, and 5 config files.

---

## Current D1 Inventory

### Configuration Files (5 files)

| File | Lines | What it does |
|------|-------|-------------|
| `wrangler.jsonc` | 10–17 | D1 database declaration `DB` binding, ID, migrations dir |
| `vitest.config.ts` | 1, 5, 25–26 | `readD1Migrations`, `d1Databases: ['DB']`, miniflare D1 pool |
| `drizzle.config.ts` | 6–11 | `dialect: "sqlite"`, `driver: "d1-http"` |
| `package.json` | 12–13 | `wrangler d1 migrations apply DB` scripts |
| `worker-configuration.d.ts` | 10 | `DB: D1Database` type; full D1 runtime types (L11176+) |

### D1 Tables — Still in D1 (src/db/app-schema.ts + src/db/auth-schema.ts)

**Better Auth tables** (src/db/auth-schema.ts, 10 `sqliteTable`):
- `user`, `session`, `account`, `verification`, `apikey`, `organization`, `member`, `invitation`, `team`, `team_member`

**App tables** (src/db/app-schema.ts, 9 `sqliteTable`):
- `session_index` — session metadata index
- `audit_log` — audit trail
- `tenant_secret` — encrypted secrets (core crypto dependency)
- `secret_versions` — secret rotation history
- `secret_access_policies` — per-secret access control
- `provider_usage` — LLM cost tracking
- `github_installation` — GitHub App installation bindings
- `installation_repository` — repo entitlement

### Postgres Tables — Already in PG (src/db/pg/schema.ts)

- `agent_runs`, `agent_run_events`, `agent_run_approvals` — run metadata
- `api_key_policy` — API key governance
- `environment_profile`, `environment_profile_version` — env profiles
- `environment_setup_run`, `environment_setup_event` — setup validation
- `environment_issue` — setup issues

### DO-Private SQLite — NOT D1, NOT migrating (src/do/session-do.ts)

- `session`, `participants`, `messages`, `events`, `artifacts`, `sandbox_state`, `ws_client_mapping`

### Library Modules Importing D1 (6 files)

| File | Import | Usage |
|------|--------|-------|
| `src/db/schema.ts` | `drizzle-orm/d1` | `createDb(d1: D1Database)` — wraps D1 with Drizzle ORM |
| `src/lib/audit.ts` | `DrizzleD1Database` | `createAuditLogger(db)` — writes to `audit_log` table |
| `src/lib/secret-repo.ts` | `DrizzleD1Database` | `createSecretRepo(db)` — CRUD on `tenant_secret` table |
| `src/lib/github-webhook.ts` | `DrizzleD1Database` | GitHub webhook handler — writes installations |
| `src/lib/session-repo.ts` | `DrizzleD1Database` | `createSessionRepo(db)` — CRUD on `session_index` |
| `src/lib/repo-entitlement.ts` | `DrizzleD1Database` | `isRepoEntitled(db)` — reads github_installation |

### Controller Call Sites Using D1

- **src/index.ts**: ~35 call sites using `createDb(c.env.DB)`, `c.env.DB` directly, or `createAuth({ DB: c.env.DB })`
- **src/lib/auth.ts**: `createAuth(env: { DB: D1Database })` — core auth dependency
- **src/lib/resolve-context.ts**: Reads D1 for org membership resolution
- **src/do/session-do.ts**: 5 call sites — writes `audit_log`, `provider_usage` via `createDb(this.env.DB)`
- **src/cron/repo-image-build.ts**: 6 call sites — reads `env.DB` for session lookups

### Test Infrastructure (25+ files)

- `test/helpers/auth.ts` — raw `env.DB.prepare(...)` queries for seeding auth state
- `vitest.config.ts` — D1 miniflare pool
- `test/schema-sql.ts` — D1 schema SQL for test resets
- 25 test files import/use `env.DB`

---

## Existing Postgres Infrastructure (Already Set Up)

### Configuration

| Item | File | Status |
|------|------|--------|
| `HYPERDRIVE` binding | `wrangler.jsonc:18–29` | **Already configured** — prod ID + local pg0 connection string |
| PG Drizzle config | `drizzle.pg.config.ts` | **Already exists** — `dialect: "postgresql"`, points at `DATABASE_URL` |
| `pg` npm package | `package.json` | **Already installed** — `pg@^8.14.1` |
| `drizzle-orm/node-postgres` | imported in client.ts | **Already in use** |
| PG migrations | `drizzle-pg/` | **6 applied migrations** (0000–0005) |

### Client Abstraction

```ts
// src/db/pg/client.ts — already exists
export async function withPgDb<T>(
  connectionString: string,
  fn: (db: PgDatabase) => Promise<T>,
): Promise<T>
```

Currently opens → runs → closes per call. For the full migration this needs a **module-level pooled client** that reuses connections within a request.

### PG Schema (10 tables, src/db/pg/schema.ts)

Uses `drizzle-orm/pg-core` with `pgTable` definitions. Currently houses: `agent_runs`, `agent_run_events`, `agent_run_approvals`, `api_key_policy`, `environment_profile`, `environment_profile_version`, `environment_setup_run`, `environment_setup_event`, `environment_issue`.

---

## Migration Plan

### Phase 0: Foundation — PG Schema Expansion + Pooled Client

**Goal**: Add Postgres table definitions for everything currently in D1, and create a proper connection pool for Workers runtime.

#### Tasks

1. **Define PG equivalents for all D1 tables in a new PG schema file**
   - `src/db/pg/auth-schema.ts` — Better Auth tables (user, session, account, verification, apikey, organization, member, invitation, team, team_member) using `pgTable` from `drizzle-orm/pg-core`
   - `src/db/pg/app-schema.ts` — App tables (session_index, audit_log, tenant_secret, secret_versions, secret_access_policies, provider_usage, github_installation, installation_repository) using `pgTable`
   - Note: timestamp handling differs — PG uses `timestamp with time zone` vs SQLite's `integer` epoch
   - Note: Auto-increment differs — PG uses `serial`/`generated always as identity` vs SQLite's `integer primary key autoincrement`

2. **Create a pooled PG client for Workers**
   - Workers can't hold module-scope `pg.Client` (per-request lifecycle)
   - Pattern: Use `pg.Pool` at module scope (workerd is single-threaded per isolate, so Pool is safe)
   - Provide a `getPgDb()` function (not `withPgDb`) that returns a typed Drizzle handle
   - Add a `closePg()` for cleanup on worker shutdown
   - File: `src/lib/pg-client.ts` or `src/db/pg/pool.ts`

3. **Generate PG migration with drizzle-kit**
   - `drizzle-kit generate --config drizzle.pg.config.ts` after adding new tables
   - Review the generated SQL for zero-downtime compatibility

4. **Apply PG migration**
   - Local: `npm run db:pg:migrate:local` (point at pg0)
   - Prod: via `wrangler d1 migrations apply DB` equivalent for PG

**Files to create/modify**:
- `src/db/pg/auth-schema.ts` (NEW)
- `src/db/pg/app-schema.ts` (NEW)
- `src/lib/pg-pool.ts` (NEW) — pooled client
- `src/db/pg/client.ts` — update or deprecate in favor of pool
- `package.json` — add `db:pg:generate`, `db:pg:migrate:local`, `db:pg:migrate:remote` scripts

**Risk**: **HIGH**. Adding 19 new PG tables alongside 6 existing ones. PG column types differ from SQLite (e.g., `text` vs `integer` for enums, timestamp handling). JSON columns in auth tables need explicit `jsonb` types.

**Test strategy**: Apply PG migration locally, connect with `pg` client, run `SELECT count(*)` on each new table to confirm schema exists.

**Rollback**: PG migrations are additive (no DROP) in this phase — nuke the DB branch and reapply from scratch.

---

### Phase 1: Better Auth — Switch from SQLite Adapter to PG Adapter

**Goal**: Make Better Auth read/write to Postgres instead of D1.

#### Tasks

1. **Create a PG-based auth factory**
   - New file: `src/lib/auth-pg.ts` (or modify `src/lib/auth.ts`)
   - Change `drizzleAdapter(db, { provider: "sqlite", schema: authSchema })` → `drizzleAdapter(db, { provider: "pg", schema: authSchema })`
   - The `authSchema` must use `pgTable` from PG schema file, not `sqliteTable`
   - Update `createAuth` to accept `HYPERDRIVE` connection string instead of `DB: D1Database`

2. **Update all auth call sites in src/index.ts**
   - ~10 call sites that do `createAuth({ DB: c.env.DB, ... })` → `createAuth({ HYPERDRIVE: c.env.HYPERDRIVE, ... })`
   - All routes using `requireAuth()` will automatically use the new adapter

3. **Verify auth flows still work**
   - Signup → auto-creates personal org
   - Login → creates session
   - API key creation → creates apikey row
   - Org management, member invite, team operations

4. **Data migration: export D1 auth tables → import to PG**
   - Write a one-time migration script to copy D1 → PG for the 10 auth tables
   - Run during a maintenance window
   - Ship auth data: users, sessions, accounts, orgs, members, teams, API keys, invitations

**Files to modify**:
- `src/lib/auth.ts` — change adapter provider and schema source
- `src/db/pg/auth-schema.ts` — verify all columns map correctly
- `src/index.ts` — update createAuth invocations
- `src/lib/resolve-context.ts` — update to read org memberships from PG

**Risk**: **CRITICAL**. Better Auth is the authentication foundation. If the adapter switch is wrong, nobody can sign up or log in. The `provider: "pg"` path in Better Auth's `drizzleAdapter` handles column name conventions differently than SQLite. Must test every auth flow end-to-end.

**Test strategy**: 
1. Deploy to a staging branch of Neon
2. Run full auth test suite against PG adapter
3. Manual smoke test: signup → login → create API key → use key in request

**Rollback**: Switch `provider` back to `"sqlite"` and re-point `DB` binding at D1. Auth data must be preserved in D1 until migration is confirmed stable (dual-write period recommended).

---

### Phase 2: Repo Layer — Rewrite Library Modules for PG

**Goal**: Replace `DrizzleD1Database`-typed function arguments with `PgDatabase`-typed ones in all 6 library modules.

#### Tasks

1. **Rewrite `src/lib/session-repo.ts`**
   - Change function signatures from `db: DrizzleD1Database<Schema>` → `db: PgDatabase`
   - Update table references from `sqliteTable` to `pgTable` (point at new PG schema)
   - Timestamp fields change from `integer(..., { mode: "timestamp_ms" })` to `timestamp(...)`

2. **Rewrite `src/lib/audit.ts`**
   - Change `DrizzleD1Database` → `PgDatabase`
   - Update the `auditLog` table reference to PG version
   - `createdAt` changes from integer epoch to PG timestamptz

3. **Rewrite `src/lib/secret-repo.ts`**
   - Change `DrizzleD1Database` → `PgDatabase`
   - Update `tenantSecret`, `secretVersion`, `secretAccessPolicy` references to PG
   - Sensitive: crypto operations must not change — only the storage layer

4. **Rewrite `src/lib/github-webhook.ts`**
   - Change `DrizzleD1Database` → `PgDatabase`
   - Update `githubInstallation`, `installationRepository` references to PG

5. **Rewrite `src/lib/repo-entitlement.ts`**
   - Change `DrizzleD1Database` → `PgDatabase`
   - Update `githubInstallation`, `installationRepository` references to PG

6. **Update `src/db/schema.ts`**
   - Either change `createDb()` to create a PG Drizzle handle, OR
   - Add a parallel `createPgDb()` that uses the pooled PG client
   - Keep backward compatibility during migration

**Files to modify**:
- `src/db/schema.ts`
- `src/lib/session-repo.ts`
- `src/lib/audit.ts`
- `src/lib/secret-repo.ts`
- `src/lib/github-webhook.ts`
- `src/lib/repo-entitlement.ts`

**Risk**: **MEDIUM**. These are pure data-access layers. If the PG schema mirrors D1 correctly, the rewrite is mechanical. Biggest risk: timestamp handling differences (D1 stores epoch integers, PG stores timestamptz — existing data readers must handle both during migration).

**Test strategy**: Unit-test each repo individually by passing a real PG Drizzle handle and asserting reads/writes match the D1 behavior. A compatibility shim (`formatDate` converters) for timestamp fields.

**Rollback**: Keep old D1 versions of each file as `*-d1.ts` during migration. Switch imports back if issues arise.

---

### Phase 3: Controllers — Update All Call Sites

**Goal**: Replace every `createDb(c.env.DB)` call in request handlers with the PG equivalent.

#### Tasks

1. **Update `src/index.ts`** (~35 call sites)
   - Replace `createDb(c.env.DB)` → `getPgDb(c)` (pooled PG client)
   - Update route handlers that use `env.DB` directly
   - The `/health/db` endpoint (line 196-203) already uses Hyperdrive — keep as-is
   - Update `Bindings` type: remove `DB: D1Database`, add `HYPERDRIVE: Hyperdrive`

2. **Update `src/do/session-do.ts`** (5 call sites)
   - Replace `createDb(this.env.DB)` → `getPgDb(this.env)` or `withPgDb(this.env.HYPERDRIVE.connectionString, ...)`
   - `providerUsage` writes and audit log writes go to PG
   - The DO has `this.env.HYPERDRIVE?` (already typed as optional in Env)

3. **Update `src/cron/repo-image-build.ts`** (6 call sites)
   - Replace `env.DB` → pooled PG client
   - This cron already has access to `HYPERDRIVE` binding from worker env

4. **Update `src/lib/resolve-context.ts`**
   - Change `env: { DB: D1Database }` → `env: { HYPERDRIVE: Hyperdrive }`
   - Read org membership from PG instead of D1

**Files to modify**:
- `src/index.ts`
- `src/do/session-do.ts`
- `src/cron/repo-image-build.ts`
- `src/lib/resolve-context.ts`
- `src/env.ts` — change `DB: D1Database` to `HYPERDRIVE: Hyperdrive`
- `worker-configuration.d.ts` — regenerate after wrangler.jsonc change

**Risk**: **MEDIUM-HIGH**. Large surface area (~50 call sites across 5 files). Biggest risk: forgetting a call site that still references `c.env.DB` which will no longer exist. Search-and-replace must be exhaustive.

**Test strategy**: 
1. Grep for `env.DB` across `src/` — verify ZERO remaining references after changes
2. Run full test suite — every test hits these call sites
3. Manual smoke: create session, spawn agent, check audit log

**Rollback**: Keep `DB` binding in wrangler.jsonc during transition. Both D1 and PG can be live — old code hitting D1 while new code hits PG. Remove D1 binding only after all traffic verified.

---

### Phase 4: Test Infrastructure — Rewrite Tests for PG

**Goal**: Update all test infrastructure to use PG instead of D1 in the vitest pool.

#### Tasks

1. **Update `vitest.config.ts`**
   - Remove `d1Databases: ['DB']` and `d1Migrations`
   - Add Hyperdrive-style binding or use a direct PG connection for tests
   - Use `pg0` (local Postgres) in the vitest pool via bindings
   - `RUN_FLUSH_DISABLED: '1'` should remain (or change it to actually test flush)

2. **Rewrite `test/helpers/auth.ts`**
   - Replace all `env.DB.prepare(...)` calls with PG equivalents
   - This is the heaviest lift — ~15 raw SQL queries in the helper file
   - Use `new Client({ connectionString })` to connect to test PG
   - Or expose a test-only PG pool via the worker's `env`

3. **Update `test/schema-sql.ts`**
   - Replace D1 schema SQL with PG schema SQL
   - Or remove entirely if PG migrations auto-apply in test pool

4. **Update all 25 test files**
   - Each uses `env.DB` in some capacity
   - Most common pattern: seeding data via helpers (already centralized)
   - Some test files do inline `env.DB.prepare(...)` — grep for these

**Files to modify**:
- `vitest.config.ts`
- `test/helpers/auth.ts`
- `test/schema-sql.ts`
- 25 test files (varying levels of modification)

**Risk**: **HIGH**. The test suite is the safety net. If tests don't work with PG, we lose confidence in the entire migration. The `@cloudflare/vitest-pool-workers` is designed for Workers-isolated testing and doesn't natively support PG bindings.

**Alternative approach**: Keep D1 in tests for now. Run the test suite against D1 (unchanged) and add a separate integration test suite against PG. This de-risks the migration by keeping the safety net intact.

**Test strategy**: 
- **Phase 4a**: Add PG integration tests alongside D1 tests (dual-running)
- **Phase 4b**: Once PG is verified in staging, flip all tests to PG
- **Phase 4c**: Remove D1 test infra

**Rollback**: Restore `vitest.config.ts` from git. Tests go back to D1.

---

### Phase 5: Cleanup — Remove D1 Configuration

**Goal**: Remove all D1-specific configuration, code, and dependencies.

#### Tasks

1. **Update `wrangler.jsonc`**
   - Remove `d1_databases` block entirely
   - `HYPERDRIVE` binding stays (already there)

2. **Remove `drizzle.config.ts`** (D1-specific)
   - The D1 migration tooling is no longer needed
   - Keep `drizzle.pg.config.ts` (PG-specific)

3. **Update `package.json`**
   - Remove `db:migrate:local` and `db:migrate:remote` scripts
   - Remove `drizzle-kit` dependency (if no longer needed for D1)
   - Consider removing `@cloudflare/vitest-pool-workers` if tests move off miniflare

4. **Regenerate types**
   - Run `npm run cf-typegen` to regenerate `worker-configuration.d.ts` without D1 types
   - Verify `DB: D1Database` is gone

5. **Remove dead code**
   - `src/db/app-schema.ts` — no longer needed (replaced by PG equivalents)
   - `src/db/auth-schema.ts` — no longer needed if Better Auth uses PG schema
   - `src/db/schema.ts` — `createDb()` can be removed or simplified

6. **Remove D1-only patterns**
   - `import { drizzle } from "drizzle-orm/d1"` — no longer imported anywhere
   - `import type { DrizzleD1Database } from "drizzle-orm/d1"` — no longer imported anywhere
   - `sqliteTable` imports — replaced by `pgTable`

**Files to delete**:
- `src/db/app-schema.ts`
- `src/db/auth-schema.ts`
- `drizzle.config.ts`
- `drizzle/` directory (D1 migrations)

**Files to modify**:
- `wrangler.jsonc`
- `package.json`
- `worker-configuration.d.ts`

**Risk**: **LOW** (if prior phases complete successfully). Mostly mechanical deletion.

**Rollback**: Restore all deleted files from git. Re-add `d1_databases` to wrangler.jsonc.

---

## Verification Protocol (Per-File)

Every file created or modified MUST pass this sequence before the wave is considered done:

```
1. `lsp_diagnostics` on the file → 0 errors
2. `npm run typecheck` → 0 new errors
3. Grep for stale imports → none remain
4. (If applicable) The file is referenced by its caller → `npm run typecheck` confirms
```

No exceptions. A file with diagnostic errors is NOT complete.

---

## Handoff Protocol (End of UltraLoop)

When UltraLoop completes its work, use this exact handoff format for the next model:

```
## D1→Hyperdrive Handoff

### Completed Work (verified)
- [Phase 0] PG schema files created: src/db/pg/auth-schema.ts, src/db/pg/app-schema.ts
- [Phase 0] PG migrations generated: drizzle-pg/0006_*, 0007_*
- [Evidence]: npm run typecheck passes, drizzle-kit generate produces clean SQL
- [Evidence]: grep for env.DB in src/ = [count] (expected at this phase)

### Pending Work
- Phase 1: Better Auth adapter switch (CRITICAL — single-threaded path)
- Phase 2-3: Rewrite 6 library repos + ~50 controller call sites
- Phase 4: Test infrastructure
- Phase 5: Cleanup

### Key Risks for Next Model
1. Better Auth + Hyperdrive compatibility — test signup flow FIRST
2. Timestamp epoch→timestamptz mapping in data copy
3. D1 binding must stay active until Phase 5

### Starting Context
- Current git branch: [branch]
- pg0 running: yes/no
- Existing tests pass: yes/no
```

---

## Production Data Migration Strategy

Since D1 and Postgres will coexist during the transition, the data copy process is:

### One-time Export (for each D1 table)

```
1. Read all rows from D1 table
2. Transform timestamps from epoch integers to PG timestamptz
3. Insert into PG table with matching schema
4. Verify row counts match
5. Verify sample rows for data integrity
```

### Dual-Write Period

- During phases 2–3, write to BOTH D1 and PG
- Read from D1 (stable) while verifying PG writes
- Flip reads to PG after verification
- Single-write period: write to PG only, read from PG

### Cutover

- Remove D1 binding
- All reads/writes go through PG + Hyperdrive
- D1 database retained as backup for 30 days

---

## Data Type Compatibility Matrix

| D1 Type | PG Type | Notes |
|---------|---------|-------|
| `text` | `text` | Direct mapping |
| `integer` (auto-increment) | `serial` / `bigserial` | PG uses sequences |
| `integer` (epoch MS) | `timestamp with time zone` | Requires `to_timestamp(epoch_ms / 1000.0)` in migration |
| `real` | `double precision` | Float precision |
| `integer` (boolean 0/1) | `boolean` | Optional — can keep as integer |
| `jsonb`-like text | `jsonb` | PG has native JSONB, better for queryable JSON |
| SQLite `uniqueIndex` partial-where | PG `partial unique index` | Same syntax, PG supports it |

---

## Migration Wave Order by Table

| Wave | Table | D1 Source | PG Target | Phase |
|------|-------|-----------|-----------|-------|
| 0 | environment tables | (already PG) | (already PG) | — |
| 0 | runs tables | (already PG) | (already PG) | — |
| 1 | auth: user, session | auth-schema.ts | pg/auth-schema.ts | P1 |
| 1 | auth: account, verification | auth-schema.ts | pg/auth-schema.ts | P1 |
| 1 | auth: organization, member | auth-schema.ts | pg/auth-schema.ts | P1 |
| 1 | auth: apikey, invitation | auth-schema.ts | pg/auth-schema.ts | P1 |
| 1 | auth: team, team_member | auth-schema.ts | pg/auth-schema.ts | P1 |
| 2 | session_index | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | audit_log | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | tenant_secret | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | secret_versions | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | secret_access_policies | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | provider_usage | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | github_installation | app-schema.ts | pg/app-schema.ts | P2 |
| 2 | installation_repository | app-schema.ts | pg/app-schema.ts | P2 |

---

## Risk Assessment

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| Better Auth adapter broken | **Critical** — no auth | Low | Dual-write auth during migration, test every flow |
| Timestamp data loss in migration | **High** — data corruption | Medium | Dedicated migration script with per-column verification |
| Worker cold-start with PG Pool | **Medium** — latency | Low | PG Pool with connection retry + circuit breaker |
| Test suite broken with PG | **High** — no safety net | Medium | Keep D1 tests running alongside PG tests during migration |
| Hyperdrive connection limits | **Medium** — throttling | Low | Neon autoscaling + Hyperdrive connection pooling |
| D1 deletion removes backup | **Medium** — data loss | Low | Keep D1 DB for 30 days post-migration |

---

## Files Modified Throughout Migration

### New Files
- `src/db/pg/auth-schema.ts` — PG Better Auth tables
- `src/db/pg/app-schema.ts` — PG app tables
- `src/lib/pg-pool.ts` — pooled PG client for Workers

### Modified Files
- `src/db/pg/client.ts` — update or deprecate
- `src/db/schema.ts` — replace createDb with PG equivalent
- `src/env.ts` — replace DB: D1Database with HYPERDRIVE: Hyperdrive
- `src/index.ts` — ~35 call sites
- `src/do/session-do.ts` — 5 call sites
- `src/cron/repo-image-build.ts` — 6 call sites
- `src/lib/auth.ts` — Better Auth adapter + PG schema
- `src/lib/audit.ts` — DrizzleD1Database → PgDatabase
- `src/lib/session-repo.ts` — DrizzleD1Database → PgDatabase
- `src/lib/secret-repo.ts` — DrizzleD1Database → PgDatabase
- `src/lib/github-webhook.ts` — DrizzleD1Database → PgDatabase
- `src/lib/repo-entitlement.ts` — DrizzleD1Database → PgDatabase
- `src/lib/resolve-context.ts` — replace DB dependency
- `wrangler.jsonc` — remove d1_databases
- `package.json` — update scripts
- `vitest.config.ts` — replace D1 pool
- `test/helpers/auth.ts` — replace env.DB queries
- `worker-configuration.d.ts` — regenerate

### Deleted Files
- `src/db/app-schema.ts`
- `src/db/auth-schema.ts`
- `drizzle.config.ts`
- `drizzle/` directory (migrations)
- `test/schema-sql.ts`