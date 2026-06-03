// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime — this file IS bundled, since src/index.ts mounts it).
import { defineHandler } from "void/handler";
import { desc, eq } from "drizzle-orm";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import { withPgDb } from "../../../src/db/pg/client";
import { agentRuns } from "../../../src/db/pg/schema";
import { requireAuth, requireCapability, type RouteContext } from "../../../src/lib/route-auth";
import { requireScope } from "../../../src/lib/require-scope";

// ── Run History (T2) ────────────────────────────────────────────────────────
// Tenant-scoped, durable run records flushed by the DO into Postgres (T1).
// Org isolation is enforced in SQL (tenant_id = caller's org), so an out-of-org
// principal sees nothing. `runs:read` gates scoped api-keys; grandfathered
// (scope-less) keys and human principals pass per the require-scope contract.
// Migrated verbatim from src/index.ts (Void file-routing, Phase 2). defineHandler
// hands a standard Hono Context, so the auth/scope/capability gates are unchanged.
export const GET = defineHandler(async (cloud) => {
  const c = cloud as unknown as RouteContext;
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("runs:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "run", "read");
  if (roleError) return roleError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Run store unavailable" }, 503);

  const organizationId = c.get("organizationId");
  try {
    const rows = await withPgDb(conn, (db) =>
      db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.tenantId, organizationId))
        .orderBy(desc(agentRuns.createdAt))
        .limit(100),
    );
    return c.json(rows);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    c.get("log")?.error("runs.list.error", { error: msg });
    return c.json({ error: "Failed to list runs" }, 502);
  }
});
