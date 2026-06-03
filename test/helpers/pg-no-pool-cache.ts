/**
 * Vitest setupFile — runs INSIDE the worker isolate before each test file.
 *
 * Flips the test-only flag that tells `getPgDb` (src/db/pg/pool.ts) to skip its
 * module-scoped pool cache. In production the worker sits behind a real
 * Hyperdrive proxy that keeps upstream connections alive across requests, so a
 * cached `pg.Pool` is safe and efficient. Under @cloudflare/vitest-pool-workers
 * (miniflare) there is no Hyperdrive proxy — the binding points straight at
 * Postgres — and a pooled connection opened in one request's IO context HANGS
 * when reused from a later request's context in workerd. Disabling the cache
 * here makes each request open a self-contained pool (matching withPgDb's
 * per-request semantics), which is the difference between a green suite and the
 * "code had hung" cancellations. See pool.ts for the full rationale.
 */
(globalThis as { __PG_NO_POOL_CACHE__?: boolean }).__PG_NO_POOL_CACHE__ = true;
