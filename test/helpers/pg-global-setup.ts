import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

/**
 * Vitest globalSetup — ensures the Postgres test schema exists before the suite
 * runs. This executes in the Node host process (NOT inside the worker isolate),
 * so it can use `pg` and the filesystem directly.
 *
 * Why not `drizzle-kit migrate`? drizzle-kit hangs on this repo's 0006 history
 * drift. This reimplements drizzle's own migrator (drizzle-orm/migrator.cjs +
 * pg-core/dialect.cjs) faithfully:
 *   - hash = sha256 of the FULL .sql file content (drizzle hashes the raw file,
 *     not per-statement),
 *   - created_at = the journal entry's `when`,
 *   - statements split on the literal `--> statement-breakpoint`,
 *   - recorded in drizzle.__drizzle_migrations (id SERIAL PK, hash text, created_at bigint).
 *
 * Idempotent by hash: against the already-migrated pg0 / Neon branch (9/9
 * recorded) every hash is found and nothing is executed — a clean no-op.
 */

const MIGRATIONS_DIR = "drizzle-pg";
const MIGRATIONS_SCHEMA = "drizzle";
const MIGRATIONS_TABLE = "__drizzle_migrations";

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

function repoRoot(): string {
  // test/helpers/pg-global-setup.ts → repo root is two dirs up.
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

function testConnectionString(): string {
  return (
    process.env.TEST_DATABASE_URL ||
    "postgres://postgres:postgres@127.0.0.1:5440/agent_coordinator_test"
  );
}

/** Dedicated local test database (separate from dev `agent_coordinator`). */
const LOCAL_TEST_DB = "agent_coordinator_test";
/** The working dev database — cloned as the test DB's schema source. */
const DEV_DB = "agent_coordinator";

/** True for the local pg0 default (no external TEST_DATABASE_URL = not CI). */
function isLocalTestDb(): boolean {
  return !process.env.TEST_DATABASE_URL;
}

/** Same server as `connStr`, but targeting the `postgres` maintenance database. */
function maintenanceConnectionString(connStr: string): string {
  const u = new URL(connStr);
  u.pathname = "/postgres";
  return u.toString();
}

/**
 * Ensure the local test database exists, CLONED from the working dev DB.
 *
 * We CLONE rather than replay purely for speed (cloning a ready schema beats
 * running the full migration chain on every run). A from-scratch replay onto an
 * empty DB IS now supported by the migrate loop below — it defers the FK that
 * 0006 adds before its backing unique key (see the deferredFks logic) — so this
 * clone is an optimization, not a workaround for an unmigratable schema.
 * `CREATE DATABASE ... TEMPLATE` from dev copies its correct schema AND drizzle
 * migration records, making the later migrate loop the same clean no-op it
 * already is against dev. Cloned data is wiped by truncatePublicData. Created
 * once, then reused across runs.
 *
 * TEMPLATE needs no live connections to the source; dev:local uses per-request
 * pools, so we just terminate any idle ones first.
 */
async function ensureLocalTestDatabase(connStr: string): Promise<void> {
  const admin = new Client({ connectionString: maintenanceConnectionString(connStr) });
  await admin.connect();
  try {
    const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [
      LOCAL_TEST_DB,
    ]);
    if (exists.rowCount && exists.rowCount > 0) return; // already created — reuse

    // Free the source of idle connections so it can be used as a TEMPLATE.
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [DEV_DB],
    );
    // Constant identifiers; CREATE DATABASE cannot be parameterized.
    await admin.query(`CREATE DATABASE "${LOCAL_TEST_DB}" TEMPLATE "${DEV_DB}"`);
  } finally {
    await admin.end();
  }
}

/**
 * Truncate every `public`-schema table so each local run starts clean (the
 * drizzle migrations schema is preserved). Local only; CI branches are
 * ephemeral per run.
 */
async function truncatePublicData(client: Client): Promise<void> {
  const tables = await client.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  );
  if (tables.rowCount === 0) return;
  const list = tables.rows.map((r) => `"public"."${r.tablename}"`).join(", ");
  await client.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

/**
 * SQLSTATE 42830 (invalid_foreign_key): "there is no unique constraint matching
 * given keys for referenced table". Postgres raises this when an
 * `ADD CONSTRAINT ... FOREIGN KEY` runs before the unique index/constraint that
 * backs the referenced column exists.
 */
const FK_MISSING_UNIQUE_SQLSTATE = "42830";

function isMissingUniqueForFkError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === FK_MISSING_UNIQUE_SQLSTATE
  );
}

export default async function pgGlobalSetup(): Promise<void> {
  const root = repoRoot();
  const journalPath = join(root, MIGRATIONS_DIR, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };

  const connStr = testConnectionString();
  if (isLocalTestDb()) await ensureLocalTestDatabase(connStr);
  const client = new Client({ connectionString: connStr });

  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `pg-global-setup: cannot connect to the test Postgres database. ` +
        `Set TEST_DATABASE_URL (CI: Neon branch) or run pg0 locally ` +
        `(pg0 start --name agent-coordinator --port 5440 --database agent_coordinator). ` +
        `Tried: ${connStr.replace(/:[^:@/]*@/, ":***@")}. Cause: ${String(err)}`,
    );
  }

  try {
    // Ensure drizzle's migrations bookkeeping exists, matching its shape exactly.
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${MIGRATIONS_SCHEMA}"`);
    await client.query(
      `CREATE TABLE IF NOT EXISTS "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at bigint
      )`,
    );

    const recorded = await client.query<{ hash: string }>(
      `SELECT hash FROM "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"`,
    );
    const recordedHashes = new Set(recorded.rows.map((r) => r.hash));

    // A from-scratch replay onto an EMPTY database is blocked by 0006, which adds
    // the installation_repository → github_installation(installation_id) FK
    // (statement ~237) BEFORE the unique key backing it (statement ~256, a UNIQUE
    // INDEX later swapped for a named UNIQUE constraint by 0007). Editing the
    // applied 0006 file would change its sha256 and break idempotency on live
    // dev/CI dbs, and a *forward* migration can't rescue an empty-DB replay either:
    // it is journaled AFTER 0006, so the replay dies inside 0006 before reaching
    // it. So we tolerate the ordering instead — any `ADD CONSTRAINT ... FOREIGN
    // KEY` that fails with 42830 ("no unique constraint matching given keys") is
    // DEFERRED and retried after the whole chain is applied, by which point 0007's
    // named UNIQUE constraint exists for it to bind to. On an already-migrated db
    // every hash is found, the loop is a no-op, and nothing is ever deferred.
    const deferredFks: string[] = [];

    for (const entry of journal.entries) {
      const sqlPath = join(root, MIGRATIONS_DIR, `${entry.tag}.sql`);
      const fileContent = readFileSync(sqlPath, "utf8");
      const hash = createHash("sha256").update(fileContent).digest("hex");

      if (recordedHashes.has(hash)) continue; // already applied — no-op

      const statements = fileContent
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      for (const stmt of statements) {
        try {
          await client.query(stmt);
        } catch (err) {
          if (isMissingUniqueForFkError(err)) {
            deferredFks.push(stmt); // referenced unique key not created yet — retry at end
          } else {
            throw err;
          }
        }
      }
      await client.query(
        `INSERT INTO "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" (hash, created_at) VALUES ($1, $2)`,
        [hash, entry.when],
      );
    }

    // Retry deferred FKs now that every unique index/constraint in the chain
    // exists. Loop in passes so an FK depending on another deferred FK still
    // resolves; if a full pass makes no progress, surface the real error.
    let pending = deferredFks;
    while (pending.length > 0) {
      const stillPending: string[] = [];
      let lastErr: unknown;
      for (const stmt of pending) {
        try {
          await client.query(stmt);
        } catch (err) {
          if (isMissingUniqueForFkError(err)) {
            stillPending.push(stmt);
            lastErr = err;
          } else {
            throw err;
          }
        }
      }
      if (stillPending.length === pending.length) throw lastErr;
      pending = stillPending;
    }
    if (isLocalTestDb()) await truncatePublicData(client);
  } finally {
    await client.end();
  }
}
