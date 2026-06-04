// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineMiddleware } from "void/handler";
import { cors } from "hono/cors";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import type { RouteContext } from "../../src/lib/route-auth";

// ── CORS middleware (Void Phase 2 scaffold) ──────────────────────────────────
// Browser CORS — opt-in by listing origins in ALLOWED_ORIGINS (wrangler.jsonc
// vars; comma-separated, cumulative across dev + prod). Server-to-server callers
// (no Origin header) are unaffected. The default keeps the Vite dev servers
// working out of the box; production origins MUST be added to ALLOWED_ORIGINS
// (see wrangler.jsonc) or the deployed frontend is blocked.
//
// Ported verbatim from src/index.ts. NOT yet wired into the Void entry — the
// wrangler entry is still src/index.ts (Blocking Issue #1), so the live CORS
// layer remains the app.use("*") block there. This file establishes the
// `routes/middleware/` pattern (plan "Phase 2 Target Directory Structure" +
// "Blocking Issues #2") for when the entry switches over.
//
// The numeric `01.` prefix orders this before correlation (02) and auth (03).
export default defineMiddleware(async (cloud, next) => {
  const c = cloud as unknown as RouteContext;
  const allowed = (c.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://localhost:5174")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // Hono's cors() short-circuits OPTIONS preflights with a 204 Response (it does
  // not call next()), so we must RETURN its result. For non-OPTIONS it streams
  // through next() and we get undefined back.
  const preflight = await cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
    allowHeaders: ["Content-Type", "x-api-key", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposeHeaders: ["Set-Cookie"],
    credentials: true,
    maxAge: 600,
  })(c, next);
  // Always advertise that the response varies by Origin so a shared cache (CDN,
  // browser) never serves an Allow-Origin computed for one origin to another.
  // Hono's cors() already appends this for matched, credentialed configs; we set
  // it explicitly so the guarantee holds even on the disallowed-origin path.
  if (preflight instanceof Response) {
    preflight.headers.append("Vary", "Origin");
    return preflight;
  }
  // Don't mutate WebSocket-upgrade (101) responses — only plain HTTP. Mutating
  // headers on a 101 re-wraps the Response and drops the non-serializable
  // `webSocket` field, silently killing the WS stream.
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    c.header("Vary", "Origin", { append: true });
  }
});
