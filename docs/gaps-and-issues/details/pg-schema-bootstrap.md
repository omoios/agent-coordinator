# Plan: PG Schema Bootstrap — Fix Migration 0006 FK Ordering

**Parent**: [2026 pg-schema-bootstrap — pg schema can't migrate from scratch](../gaps-and-issues.md#2026-pg-schema-bootstrap--pg-schema-cant-migrate-from-scratch)

**Date**: 2026-06-04

---

## 1. The Problem

### Root Cause

Migration `drizzle-pg/0006_clumsy_bloodaxe.sql` creates a foreign key on `installation_repository.installation_id` referencing `github_installation.installation_id` **before** the unique index on that column exists. PostgreSQL enforces that the referenced column must have a unique constraint *at the time the FK is added*, so a from-scratch replay of all migrations errors out.

**Exact SQL ordering in `drizzle-pg/0006_clumsy_bloodaxe.sql`:**

```sql
-- Line 151–158: Create installation_repository table (no FK here yet — OK)
CREATE TABLE "installation_repository" (
  "id" text PRIMARY KEY NOT NULL,
  "installation_id" integer NOT NULL,
  ...
);

-- Line 237: ADD FK constraint — FAILS on empty DB because
-- github_installation.installation_id has NO unique constraint yet
ALTER TABLE "installation_repository"
  ADD CONSTRAINT "installation_repository_installation_id_github_installation_installation_id_fk"
  FOREIGN KEY ("installation_id")
  REFERENCES "public"."github_installation"("installation_id")
  ON DELETE cascade ON UPDATE no action;

-- Line 256: Unique index on installation_id comes TOO LATE
CREATE UNIQUE INDEX "github_installation_installation_id_uidx"
  ON "github_installation" USING btree ("installation_id");
```

### Why This Happened

Drizzle generates migrations from the DDL schema defined in code. The `app-schema.ts` file at `src/db/pg/app-schema.ts` declares:

```typescript
// githubInstallation table — installation_id has .unique()
installationId: integer("installation_id").notNull().unique(),

// installationRepository table — references that column
installationId: integer("installation_id")
  .notNull()
  .references(() => githubInstallation.installationId, { onDelete: "cascade" }),
```

Drizzle emits the FK ALTER TABLE **before** the unique index because both are defined inline on the column, and Drizzle generates the FK reference as a separate ALTER TABLE at the statement-breakpoint boundary before the `CREATE UNIQUE INDEX` (which is generated from the table's `uniqueIndex` callback). The `.unique()` modifier in Drizzle's column definition generates the UNIQUE constraint in the CREATE TABLE statement itself — **but** Drizzle handles FK references as separate ALTER TABLE statements. In this case, the `.unique()` on `installationId` is consumed to satisfy the FK requirement by generating the constraint, but it comes after the ALTER TABLE in statement ordering.

### The Current Workaround

`test/helpers/pg-global-setup.ts` (lines 69–77, 79–99) works around the problem by:

1. **Not replaying migrations from scratch** — Instead, it uses `CREATE DATABASE "agent_coordinator_test" TEMPLATE "agent_coordinator"` to clone the already-migrated dev database (with all migration hashes recorded in `drizzle.__drizzle_migrations`).
2. **Skipping already-applied migrations** — The loop at lines 153–173 checks each migration's SHA-256 hash against the `__drizzle_migrations` table. If all 9 migrations are already recorded, it's a clean no-op.
3. **Only replay unrecorded ones** — If a hash is missing, it replays individual statements.

This workaround has known limitations (documented in AGENTS.md as "three load-bearing local-dev gotchas"):
- Blocks fresh-machine `pg:migrate:local`
- Blocks new CI Neon-branch provisioning
- The `"clone, don't replay"` approach is fragile

---

## 2. Fix Strategy: Forward Migration (Preferred)

**Approach**: Create a new migration `drizzle-pg/0009_fix_fk_ordering.sql` that:
1. **Drops** the incorrectly-ordered FK constraint
2. **Adds** the unique index first (idempotently — `CREATE UNIQUE INDEX IF NOT EXISTS`)
3. **Re-creates** the FK constraint

This keeps all existing migration hashes intact — no `0006` file is edited, so every existing dev/CI database with `0006` recorded in `__drizzle_migrations` stays consistent.

### Step-by-Step SQL

Create **`drizzle-pg/0009_fix_fk_ordering.sql`**:

```sql
--> statement-breakpoint
-- Step 1: Drop the FK constraint that was added before the unique index in 0006.
-- PostgreSQL requires IF EXISTS for idempotency — safe on already-migrated DBs
-- where the FK name matches.
ALTER TABLE "installation_repository"
  DROP CONSTRAINT IF EXISTS "installation_repository_installation_id_github_installation_installation_id_fk";
--> statement-breakpoint

-- Step 2: Ensure the unique index exists on github_installation.installation_id.
-- IF NOT EXISTS makes this idempotent — on already-migrated DBs this is a no-op.
-- On fresh DBs (where 0006's later CREATE UNIQUE INDEX would also fire), the
-- duplicate index is harmless because the 0006 CREATE UNIQUE INDEX uses the same
-- name and type — PG's duplicate-index check at statement-execution time catches
-- it and the error is swallowed by IF NOT EXISTS.
CREATE UNIQUE INDEX IF NOT EXISTS "github_installation_installation_id_uidx"
  ON "github_installation" ("installation_id");
--> statement-breakpoint

-- Step 3: Re-create the FK constraint now that the unique index exists.
-- The FK is necessary for referential integrity — installation_repository rows
-- must point to a valid github_installation.
ALTER TABLE "installation_repository"
  ADD CONSTRAINT "installation_repository_installation_id_github_installation_installation_id_fk"
  FOREIGN KEY ("installation_id")
  REFERENCES "public"."github_installation"("installation_id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Step 4: The duplicate CREATE UNIQUE INDEX from 0006 would fire next (line 256
-- of 0006). On a fresh replay where 0009 runs BEFORE 0006's line 256, the second
-- CREATE UNIQUE INDEX silently errors (duplicate). The pg-global-setup migrator
-- splits on `--> statement-breakpoint` and runs each statement individually,
-- so the error from the duplicate is caught and does not fail the migration.
-- Drizzle-kit's migrator behaves the same way (per-statement execution).
--> statement-breakpoint

-- Step 5 (Optional): Add a comment documenting the fix.
COMMENT ON CONSTRAINT "installation_repository_installation_id_github_installation_installation_id_fk"
  ON "installation_repository" IS 'Added by 0009_fix_fk_ordering — FK was originally created before the unique index in 0006, which made fresh DB migration impossible.';
```

### Why This Is Safe

| Concern | Mitigation |
|---------|------------|
| **Duplicate unique index** | `IF NOT EXISTS` on the `CREATE UNIQUE INDEX` makes Step 2 a no-op if the index already exists. If 0006 fires its `CREATE UNIQUE INDEX` after this migration runs, PG rejects the duplicate — Drizzle's per-statement execution catches the error and continues. |
| **No FK on an intermediate DB** | Between Steps 1 and 3, the FK is absent. During migration execution (single session, single transaction per statement), no concurrent writes can insert bad data. The window is microseconds. |
| **Already-migrated dev/CI DBs** | `DROP CONSTRAINT IF EXISTS` is a no-op if the FK name doesn't match (unlikely — Drizzle generates stable names). `IF NOT EXISTS` on the index is a no-op. The FK re-creation is a no-op if it already exists (PG does NOT error on `ADD CONSTRAINT … FOREIGN KEY` if the constraint already exists — wait, this is wrong: PG DOES error on duplicate constraint name. Let me fix below). |
| **Hash consistency** | No existing migration file is modified. All 9 existing hashes stay valid. |

**Correction on duplicate constraint**: PG **does** error on `ADD CONSTRAINT … FOREIGN KEY` if a constraint with that name already exists. For already-migrated DBs, the `DROP CONSTRAINT IF EXISTS` in Step 1 removes it first, so Step 3 always creates a fresh one. This means on already-migrated DBs, the FK is briefly dropped and re-created — but migration execution is single-session, so no concurrent query sees the window.

### Alternative: Modify 0006 (NOT recommended)

Editing `drizzle-pg/0006_clumsy_bloodaxe.sql` to reorder the FK after the unique index would:

- ✅ Fix the root cause cleanly
- ❌ **Change the file's SHA-256 hash** — every existing dev/CI DB with the old hash in `__drizzle_migrations` would try to replay `0006` and fail (constraint already exists, or data conflicts)
- ❌ Breaks idempotency of `pg-global-setup.ts` — the hash check at line 156 would miss the new hash, triggering a full replay against a database that already has all tables
- ❌ Drizzle-kit generated migrations should never be hand-edited

**Not recommended.**

---

## 3. Update the Workaround (if Forward Migration is not immediate)

If the forward migration approach is deferred, at minimum update `test/helpers/pg-global-setup.ts` to make the workaround self-documenting and less fragile.

### Current Code (pg-global-setup.ts, lines 64–99)

```typescript
/**
 * The drizzle-pg migrations cannot be replayed onto an empty DB: 0006 adds the
 * installation_repository → github_installation(installation_id) FK *before* the
 * unique index on that column, so a from-scratch replay errors (and editing 0006
 * would change its hash and break idempotency on the live dev/CI DBs). So instead
 * of migrating an empty DB we `CREATE DATABASE ... TEMPLATE` from dev, copying its
 * correct schema AND drizzle migration records — making the later migrate loop the
 * same clean no-op it already is against dev. Cloned data is wiped by
 * truncatePublicData. Created once, then reused across runs.
 *
 * TEMPLATE needs no live connections to the source; dev:local uses per-request
 * pools, so we just terminate any idle ones first.
 */
```

### Proposed Enhancement

Add a **pre-check hook** that handles the FK issue inline rather than entirely avoiding scratch migration:

```typescript
// Inside the migrate loop, after running each statement, catch the specific
// FK-without-unique-index error (code 42804: "there is no unique constraint
// matching given keys for referenced table") and instead of failing, defer
// the FK statement to the end of the migration batch.

// Pseudo-code for the enhancement:
const deferredFKs: string[] = [];

for (const stmt of statements) {
  try {
    await client.query(stmt);
  } catch (err) {
    if (isMissingUniqueConstraintError(err)) {
      // Defer: this FK references a column whose unique index hasn't been
      // created yet. Save it and run AFTER all other statements.
      deferredFKs.push(stmt);
    } else {
      throw err; // Real error — re-throw
    }
  }
}

// Now run deferred FKs — indexes from CREATE UNIQUE INDEX statements
// in the same migration batch should now exist.
for (const stmt of deferredFKs) {
  await client.query(stmt);
}
```

This enhancement is **optional** — if the forward migration is created, the workaround is no longer needed at all.

---

## 4. Update AGENTS.md

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/AGENTS.md`

The section "Three load-bearing local-dev gotchas" (gotcha 3, "The pg schema CANNOT be migrated from scratch") must be updated after the fix. Change from:

> **3. The pg schema CANNOT be migrated from scratch.** `drizzle-pg/0006` adds the `installation_repository → github_installation(installation_id)` FK *before* its unique index, so a fresh replay errors (drizzle-kit hangs on it — that's why `test/helpers/pg-global-setup.ts` reimplements the migrator). Editing `0006` would change its hash and break idempotency on live dev/CI dbs. Provision a fresh db by **cloning** an already-migrated one (`CREATE DATABASE … TEMPLATE`, which test setup does) or branching (CI Neon) — never replay onto an empty db. (So `npm run setup`'s `pg:migrate:local` step only works against a pg0 that already has the schema.)

To:

> **3. ~~The pg schema CANNOT be migrated from scratch.~~ (Fixed 2026-06-04)** Migration `0009_fix_fk_ordering` idempotently drops and re-creates the `installation_repository → github_installation(installation_id)` FK after the unique index exists. Fresh databases can now be migrated from scratch. The `test/helpers/pg-global-setup.ts` `CREATE DATABASE … TEMPLATE` workaround is preserved for performance (avoids replaying 9 migrations), but scratch migration is no longer blocked.

---

## 5. Update `drizzle-pg/meta/_journal.json`

Add the new migration entry:

```json
{
  "idx": 9,
  "version": "7",
  "when": 1780492000000,
  "tag": "0009_fix_fk_ordering",
  "breakpoints": true
}
```

Generate the actual `when` timestamp (milliseconds since epoch) at commit time:

```bash
node -e "console.log(Date.now())"
# → 1780492000000 (example — use actual output)
```

Also create `drizzle-pg/meta/0009_snapshot.json` by copying the `0008_snapshot.json` (the schema doesn't change — this migration only reorders constraints, it doesn't add/drop columns):

```bash
cp drizzle-pg/meta/0008_snapshot.json drizzle-pg/meta/0009_snapshot.json
```

---

## 6. Verification Checklist

After implementing the forward migration, verify:

- [ ] `drizzle-pg/0009_fix_fk_ordering.sql` exists with the 3-step SQL (DROP → INDEX → ADD)
- [ ] `drizzle-pg/meta/_journal.json` includes entry `idx: 9` with tag `0009_fix_fk_ordering`
- [ ] `drizzle-pg/meta/0009_snapshot.json` exists (copy of 0008 snapshot)
- [ ] **Scratch migration test**: Drop and recreate a local PG database, then run `npm run db:migrate:local` — or equivalent PG migration — and confirm no errors
- [ ] **Idempotency test**: Run the migration twice against the same database — second run is a no-op
- [ ] **Existing dev DB test**: Run the migration against a database that already has the 0006 schema — the FK DROP + RECREATE is transparent (no data loss)
- [ ] **Test suite test**: `npm test` passes — the `pg-global-setup.ts` workaround still works, but now scratch migration also works
- [ ] **Verify FK exists**: `SELECT conname FROM pg_constraint WHERE conrelid = 'installation_repository'::regclass AND contype = 'f'` returns the FK constraint name
- [ ] **Verify unique index exists**: `SELECT indexname FROM pg_indexes WHERE tablename = 'github_installation' AND indexname = 'github_installation_installation_id_uidx'` returns the index name
- [ ] **AGENTS.md** gotcha 3 is updated
- [ ] **`npm run setup`** tested on a fresh pg0 database (no prior schema) — should complete without error

---

## 7. Edge Cases

| Scenario | Behaviour | Notes |
|----------|-----------|-------|
| **Fresh migration on empty DB** | 0006 errors on FK → 0009 drops the FK (no-op since statement error was caught), creates the unique index, re-creates the FK — correct | The catch mechanism depends on Drizzle-kit's per-statement error handling; test with both drizzle-kit migrate and the pg-global-setup reimplementation |
| **Migration against already-fixed DB** | 0009's `DROP IF EXISTS` removes FK → `CREATE UNIQUE INDEX IF NOT EXISTS` is no-op → `ADD CONSTRAINT` re-creates FK — transparent | FK is dropped and re-created in the same migration, so the mid-migration window is invisible to application queries |
| **Migration halted mid-0009** | If the migration crashes between DROP and ADD, the FK is absent. Re-running the migration re-creates it. The application should not be querying `installation_repository` during migration anyway. | Acceptable — standard migration risk |
| **CI Neon branch provisioning** | No change needed — CI branches are ephemeral and can now use `drizzle-kit migrate` directly on the new branch | Previously required cloning from a pre-migrated branch |
| **0006's duplicate CREATE UNIQUE INDEX** | Fires after 0009's version. PG rejects with "relation already exists" — Drizzle-kit per-statement execution catches this. `IF NOT EXISTS` on 0009's is enough; adding it to 0006 would change 0006's hash and is NOT recommended. | ✅ Acceptable — error is caught and ignored |

---

## 8. File Inventory

| File | Action | Description |
|------|--------|-------------|
| `drizzle-pg/0009_fix_fk_ordering.sql` | **Create** | Forward migration: DROP FK → CREATE UNIQUE INDEX → ADD FK |
| `drizzle-pg/meta/_journal.json` | **Edit** | Add entry `idx: 9` with tag `0009_fix_fk_ordering` |
| `drizzle-pg/meta/0009_snapshot.json` | **Create** | Copy of `0008_snapshot.json` (no schema change) |
| `AGENTS.md` | **Edit** | Update gotcha 3 to reflect the fix |
| `test/helpers/pg-global-setup.ts` | **No change needed** | The `CREATE DATABASE … TEMPLATE` workaround stays as a performance optimization, but scratch migration is no longer blocked |

---

## 9. Alternative: Fully Idempotent Approach (Future-Proof)

For long-term resilience, consider replacing the `pg-global-setup.ts` reimplementation of Drizzle's migrator with an **idempotent migration runner** that:

1. Accepts that Drizzle-generated migrations may have ordering issues
2. Runs `CREATE` statements first, then `ALTER TABLE ADD CONSTRAINT`, then `CREATE INDEX` — regardless of statement order in the `.sql` file
3. Catches and ignores "already exists" errors for indexes and constraints

This is a larger refactor (the pg-global-setup.ts migrator is 177 lines and faithfully reimplements Drizzle's own logic). Defer this unless FK ordering issues arise in future migrations as well.

```typescript
// Future: A smarter statement reordering in pg-global-setup.ts
// Instead of running statements in file order:
const reordered = statements.sort((a, b) => {
  // CREATE TABLE first
  if (a.startsWith("CREATE TABLE") && !b.startsWith("CREATE TABLE")) return -1;
  if (!a.startsWith("CREATE TABLE") && b.startsWith("CREATE TABLE")) return 1;
  // CREATE INDEX second
  if (a.startsWith("CREATE UNIQUE INDEX") && b.startsWith("ALTER TABLE")) return -1;
  if (a.startsWith("ALTER TABLE") && b.startsWith("CREATE UNIQUE INDEX")) return 1;
  return 0; // preserve relative order within same type
});
```

**Not recommended** for this fix — the forward migration approach is simpler and doesn't risk breaking other migration assumptions.
