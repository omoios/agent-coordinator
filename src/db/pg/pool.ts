import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as pgSchema from "./index";

// ---------------------------------------------------------------------------
// Per-request Postgres client for Cloudflare Workers + Hyperdrive
// ---------------------------------------------------------------------------
//
// `pg` (node-postgres) is Cloudflare's recommended Hyperdrive driver, and the
// rule on Workers is: open per request, NEVER hold a connection at module scope
// (see withPgDb in ./client.ts, whose doc says the same). In workerd a pg socket
// opened in one request's IO context cannot be reused from a later request's
// context — `pool.query()` checks out that now-dead socket and the I/O never
// completes, so the runtime cancels the request ("code had hung").
//
// This module previously cached a module-scope pool keyed by connection string,
// on the assumption that a real Hyperdrive proxy kept the upstream connection
// alive across requests. PRODUCTION DISPROVED THAT: a cached connection dies on
// Neon idle / scale-to-zero (and the cross-IO-context reuse hangs regardless),
// so the first PG call after an idle period hung — biting auth sign-up,
// provider-key writes, and every other PG endpoint. So we no longer cache
// anywhere: each call builds a fresh pool. Hyperdrive does the real server-side
// pooling; the worker just connects per request. The pool's idle sockets close
// on their own (idleTimeoutMillis); a single request is sub-second work.
// ---------------------------------------------------------------------------

/** The typed schema namespace for the Postgres bound. */
export type PgSchema = typeof pgSchema;

/** Typed Drizzle handle bound to the Postgres schema. */
export type PgDatabase = NodePgDatabase<PgSchema>;

/**
 * Per-request pool config for Workers + Hyperdrive.
 *   max: 5              — one request rarely needs more; Hyperdrive pools upstream
 *   idleTimeoutMillis   — drop idle sockets after the request returns
 *   connectionTimeoutMillis — fail fast if Hyperdrive is unavailable
 *   maxUses             — rotate connections before pgBouncer transaction-mode quirks
 */
const DEFAULT_POOL_CONFIG: Partial<PoolConfig> = {
  max: 5,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
  maxUses: 50,
};

/**
 * Return a typed Drizzle handle backed by a fresh per-request connection pool.
 *
 * ```ts
 * const db = getPgDb(c.env.HYPERDRIVE.connectionString);
 * await db.select().from(agentRuns);
 * ```
 *
 * Build one per request and let it fall out of scope when the request ends — do
 * NOT hoist the returned handle to module scope (a pg socket cannot cross
 * request IO-contexts in workerd; see the header). For an explicit
 * open/run/close lifecycle, prefer withPgDb (./client.ts).
 *
 * @param connectionString - Postgres URL from Hyperdrive
 *   (`c.env.HYPERDRIVE.connectionString`) or a direct DSN for local dev/tests.
 * @returns A typed Drizzle query builder bound to a fresh pool.
 */
export function getPgDb(connectionString: string): PgDatabase {
  const pool = new Pool({ connectionString, ...DEFAULT_POOL_CONFIG });
  // Surface pool errors instead of letting them reject silently; the pool
  // reconnects on next use after a transient failure.
  pool.on("error", (err) => {
    console.error("[pg-pool] unexpected pool error:", err);
  });
  return drizzle(pool, { schema: pgSchema });
}
