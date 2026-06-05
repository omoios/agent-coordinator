// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineMiddleware } from "void/handler";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import type { RouteContext } from "../../src/lib/route-auth";
import { correlationFromHeaders } from "../../src/lib/correlation";
import { isLocalDevEnvironment } from "../../src/lib/debug-action-gate";
import { createLogger } from "../../src/lib/logger";

// Module-scoped root logger, mirroring src/index.ts. Per-request children carry
// the trace/request IDs.
const rootLog = createLogger("router");

// ── Correlation + tracing middleware (Void Phase 2 scaffold) ─────────────────
// Whole-stack tracing: mint or adopt a trace_id at the edge, expose it on the
// context for downstream forwards, echo it back to the caller, and emit one wide
// `http.request` event per request. See src/lib/correlation.ts.
//
// Ported verbatim from src/index.ts. NOT yet wired into the Void entry — the
// wrangler entry is still src/index.ts (Blocking Issue #1), so the live
// correlation layer remains the app.use("*") block there. This file establishes
// the `routes/middleware/` pattern (plan "Phase 2 Target Directory Structure" +
// "Blocking Issues #2") for when the entry switches over.
//
// The numeric `02.` prefix orders this after CORS (01) and before auth (03).
export default defineMiddleware(async (cloud, next) => {
  const c = cloud as unknown as RouteContext;
  // Local dev (and tests) have no real Hyperdrive proxy, so a pg pool cached
  // across requests reuses dead per-request sockets and the worker hangs
  // ("code had hung"). Force per-request pools by setting the same flag the
  // test harness uses. Production omits ALLOW_LOCAL_ORIGIN, so caching stays on.
  if (isLocalDevEnvironment(c.env)) {
    (globalThis as { __PG_NO_POOL_CACHE__?: boolean }).__PG_NO_POOL_CACHE__ = true;
  }
  const correlation = correlationFromHeaders(new Headers(c.req.raw.headers));
  const log = rootLog.child({
    trace_id: correlation.trace_id,
    request_id: correlation.request_id,
  });
  c.set("correlation", correlation);
  c.set("log", log);

  const startedAt = Date.now();
  await next();

  // Don't mutate WebSocket-upgrade (101) responses — only plain HTTP.
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    c.header("x-trace-id", correlation.trace_id);
    c.header("x-request-id", correlation.request_id);
  }

  log.info("http.request", {
    method: c.req.method,
    path: new URL(c.req.url).pathname,
    status: c.res.status,
    duration_ms: Date.now() - startedAt,
    outcome: c.res.status < 400 ? "success" : "error",
  });
});
