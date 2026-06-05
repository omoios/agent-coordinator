// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineMiddleware } from "void/handler";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import { requireAuth, type RouteContext } from "../../src/lib/route-auth";

// Public, unauthenticated paths. Auth must NOT run for these or sign-in breaks:
// the capability probe, the auth handler itself, the spec/docs, and the
// liveness/landing probes are all reachable without a session. Everything else
// under /api/* requires a resolved (userId, organizationId).
const PUBLIC_PREFIXES = ["/api/auth/"] as const;
const PUBLIC_EXACT = new Set<string>([
  "/",
  "/health",
  "/health/db",
  "/openapi.json",
  "/docs",
  "/api/config",
]);

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

// ── Auth middleware (Void Phase 2 scaffold) ──────────────────────────────────
// Wraps the shared `requireAuth` helper (src/lib/route-auth.ts — the single
// auth resolver) as Void middleware. Precedence is unchanged: x-api-key (Better
// Auth apiKey plugin) -> Authorization: Bearer (session.token fast path) ->
// cookie (auth.api.getSession). On success it sets userId/organizationId/teamId/
// principalKind/scopes/apiKeyId on the context; on failure it returns the
// helper's 401/403 Response and the chain short-circuits.
//
// Depends on the correlation middleware (02) having already set `log` so
// requireAuth's `c.get("log")?.error(...)` resolves.
//
// NOT yet wired into the Void entry — the wrangler entry is still src/index.ts
// (Blocking Issue #1), where each protected route calls requireAuth inline. This
// file establishes the `routes/middleware/` pattern (plan "Phase 2 Target
// Directory Structure" + "Blocking Issues #2") for when the entry switches over.
//
// The numeric `03.` prefix orders this after CORS (01) and correlation (02).
export default defineMiddleware(async (cloud, next) => {
  const c = cloud as unknown as RouteContext;
  const pathname = new URL(c.req.url).pathname;
  if (isPublicPath(pathname)) {
    await next();
    return;
  }
  const authError = await requireAuth(c);
  if (authError) return authError;
  await next();
});
