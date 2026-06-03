import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as pgSchema from "./index";

// ---------------------------------------------------------------------------
// Pooled Postgres client for Cloudflare Workers
// ---------------------------------------------------------------------------
//
// In workerd (single-threaded isolate), the module scope lives across
// requests. A shared pool is correct — it amortises connection setup and
// keeps the Hyperdrive-proxied connection warm between requests.
//
// The connection string (c.env.HYPERDRIVE.connectionString) is passed at
// call time, not at module load, because Hyperdrive bindings can refresh
// between requests. We key the pool cache by connection string so a worker
// that never rotates its binding reuses the same pool, while a binding
// change creates a fresh one without leaking the old.
//
// Workerd-safe pool settings:
//   max: 5             — Hyperdrive handles server-side pooling; 5 is plenty
//                        for a single-isolate worker
//   idleTimeoutMillis: 10000   — drop idle connections after 10 s
//   connectionTimeoutMillis: 5000  — fail fast if Hyperdrive is unavailable
//   maxUses: 50        — rotate connections before pgBouncer transaction
//                        mode has issues
// ---------------------------------------------------------------------------

/** The typed schema namespace for the Postgres bound. */
export type PgSchema = typeof pgSchema;

/** Typed Drizzle handle bound to the Postgres schema. */
export type PgDatabase = NodePgDatabase<PgSchema>;

/**
 * Safe default pool configuration for Cloudflare Workers + Hyperdrive.
 *
 * These values are tuned for a single-isolate workerd runtime fronted by
 * Hyperdrive's server-side connection pool. The pool size (5) is small
 * because only one request at a time executes in the isolate.
 */
const DEFAULT_POOL_CONFIG: Partial<PoolConfig> = {
  max: 5,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
  maxUses: 50,
};

/**
 * Cache of PG pools keyed by connection string.
 *
 * Workers binding rotations create a new connection string; we keep the old
 * pool alive until GC collects it (idle connections time out after 10 s).
 * The guard below prevents unbounded growth from a pathological loop of
 * unique connection strings.
 */
const pools = new Map<string, Pool>();

/** Soft cap on unique connection-string entries. */
const MAX_POOLS = 16;

/**
 * Return a typed Drizzle handle backed by a shared connection pool.
 *
 * The pool is lazily created on first call for a given `connectionString`
 * and cached for reuse across subsequent requests. Callers pass the
 * connection string from the request binding:
 *
 * ```ts
 * const db = getPgDb(c.env.HYPERDRIVE.connectionString);
 * await db.select().from(agentRuns);
 * ```
 *
 * Workers semantics: module scope persists across requests in the same
 * isolate, so the cached pool is safe and efficient. The connection
 * string is resolved per-request to handle Hyperdrive binding rotations.
 *
 * @param connectionString - Postgres connection URL from Hyperdrive
 *   (`c.env.HYPERDRIVE.connectionString`) or a direct DSN for local dev.
 * @returns A typed Drizzle query builder bound to the shared pool.
 */
export function getPgDb(connectionString: string): PgDatabase {
  // Pool caching across requests is correct ONLY behind a real Hyperdrive proxy
  // (production): Hyperdrive keeps the upstream connection alive across requests
  // and hands the isolate a local socket, so a module-scoped pool reused across
  // requests is safe and efficient.
  //
  // Under @cloudflare/vitest-pool-workers (miniflare) there is NO Hyperdrive
  // proxy — the binding's connectionString points straight at Postgres (pg0 /
  // Neon). A `pg.Pool` connection opened in one request's IO context cannot be
  // reused from a later request's context in workerd: `pool.query()` checks out
  // that idle socket and the I/O never completes, so the request hangs and the
  // runtime cancels it ("code had hung"). The test harness sets
  // `globalThis.__PG_NO_POOL_CACHE__ = true` (test/helpers/pg-no-pool-cache.ts),
  // and local `wrangler dev` sets it from ALLOW_LOCAL_ORIGIN in src/index.ts —
  // both give each request a fresh per-request pool. Production never sets the
  // flag (it has a real Hyperdrive proxy keeping connections valid across
  // requests), so caching stays intact there.
  const noCache =
    (globalThis as { __PG_NO_POOL_CACHE__?: boolean }).__PG_NO_POOL_CACHE__ === true;

  let pool = noCache ? undefined : pools.get(connectionString);

  if (!pool) {
    if (!noCache && pools.size >= MAX_POOLS) {
      // Defensive guard: evict the oldest entry. In practice workers reuse
      // one connection string per binding lifetime, so this should never
      // fire unless something is generating unique strings per request.
      const oldestEntry = pools.keys().next();
      if (!oldestEntry.done) {
        const key = oldestEntry.value;
        const doomed = pools.get(key);
        if (doomed) {
          doomed.end().catch(() => {});
          pools.delete(key);
        }
      }
    }

    pool = new Pool({
      connectionString,
      ...DEFAULT_POOL_CONFIG,
    });

    // Log pool errors so they don't silently swallow — the pool reconnects
    // automatically on next use after a transient failure.
    pool.on("error", (err) => {
      console.error("[pg-pool] unexpected pool error:", err);
    });

    if (noCache) {
      // Test/miniflare: don't retain across requests (avoids workerd
      // cross-IO-context socket reuse hangs). The pool's idle sockets time out
      // on their own; the suite peaks at a handful of connections.
      return drizzle(pool, { schema: pgSchema });
    }

    pools.set(connectionString, pool);
  }

  return drizzle(pool, { schema: pgSchema });
}

/**
 * Gracefully close every cached PG pool.
 *
 * Call during worker shutdown (e.g. in a `scheduled` handler tail or
 * during graceful termination) so connections drain cleanly. Safe to call
 * multiple times — subsequent calls are a no-op (empty pools map).
 *
 * ```ts
 * // wrangler.jsonc graceful shutdown or DO alarm helper
 * await closePgPool();
 * ```
 */
export async function closePgPool(): Promise<void> {
  const entries = [...pools.entries()];
  pools.clear();

  await Promise.allSettled(
    entries.map(async ([key, pool]) => {
      try {
        await pool.end();
      } catch (err) {
        console.error(`[pg-pool] error closing pool for "${key}":`, err);
      }
    }),
  );
}