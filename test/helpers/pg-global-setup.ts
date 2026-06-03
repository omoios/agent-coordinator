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
        await client.query(stmt);
      }
      await client.query(
        `INSERT INTO "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" (hash, created_at) VALUES ($1, $2)`,
        [hash, entry.when],
      );
    }
    if (isLocalTestDb()) await truncatePublicData(client);
  } finally {
    await client.end();
  }
}
