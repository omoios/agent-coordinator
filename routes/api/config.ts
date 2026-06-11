// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineHandler } from "void/handler";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import { type RouteContext } from "../../src/lib/route-auth";

// GET /api/config — public, unauthenticated capability probe. The frontend reads
// this on load to decide which sign-in options to surface, so the sign-in page
// stays usable (email/password "Workz" auth) even before GitHub OAuth
// credentials are set. Migrated verbatim from src/index.ts (Void file-routing,
// Phase 2 / Group A). defineHandler hands a standard Hono Context.
export const GET = defineHandler((cloud) => {
  const c = cloud as unknown as RouteContext;
  const clientId = c.env.GITHUB_CLIENT_ID?.trim();
  const githubConfigured = Boolean(clientId) && clientId !== "stub";
  return c.json({
    emailPassword: true,
    githubConfigured,
    githubAppConfigured: Boolean(c.env.GITHUB_APP_ID && c.env.GITHUB_APP_PRIVATE_KEY),
  });
});
