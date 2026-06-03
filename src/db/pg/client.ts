import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import * as pgSchema from "./schema";

/** The Postgres schema namespace (all tables in src/db/pg/schema.ts). */
export type PgSchema = typeof pgSchema;

/** Typed Drizzle handle bound to the Postgres schema. */
export type PgDatabase = NodePgDatabase<PgSchema>;

/**
 * Either the pooled handle or an open transaction. Repo methods type their
 * optional executor as this so a caller can compose several writes into one
 * `db.transaction(tx => ...)` (all-or-nothing) without the repo duplicating
 * its query logic.
 */
export type PgExecutor = PgDatabase | Parameters<Parameters<PgDatabase["transaction"]>[0]>[0];

/**
 * Open a Postgres connection (via the Hyperdrive `connectionString` in the
 * Worker, or a direct URL elsewhere), run `fn`, and always close it.
 *
 * `pg` (node-postgres) is Cloudflare's recommended Hyperdrive driver. On
 * Workers, open and close per request — never hold a module-scope client.
 * Requires the `nodejs_compat` compatibility flag (already set in wrangler.jsonc).
 */
export async function withPgDb<T>(
  connectionString: string,
  fn: (db: PgDatabase) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await fn(drizzle(client, { schema: pgSchema }));
  } finally {
    await client.end();
  }
}
