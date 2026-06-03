// See routes/api/runs/index.ts: import from `void/handler` (lightweight, bundleable),
// not "void" (whose main entry pulls in vite/node and breaks the Workers bundle).
import { defineHandler } from "void/handler";
import { and, asc, desc, eq } from "drizzle-orm";
// Relative imports (not the @/ alias) — see routes/api/runs/index.ts.
import { withPgDb } from "../../../src/db/pg/client";
import { agentRuns, agentRunEvents, agentRunApprovals } from "../../../src/db/pg/schema";
import { requireAuth, requireCapability, type RouteContext } from "../../../src/lib/route-auth";
import { requireScope } from "../../../src/lib/require-scope";

// GET /api/runs/:id — a single run with its events + approval history, scoped to
// the caller's org (tenant_id match, else 404 with no cross-org leak). Migrated
// verbatim from src/index.ts (Void file-routing, Phase 2).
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

  // Void's generic CloudContext types param() as string | undefined (the path
  // param isn't statically known here). The route only matches with an :id
  // segment present, so it's always a string at runtime; "" can never match a
  // real run, preserving the original 404 behavior.
  const id = c.req.param("id") ?? "";
  const organizationId = c.get("organizationId");
  try {
    const result = await withPgDb(conn, async (db) => {
      const runRows = await db
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.runId, id), eq(agentRuns.tenantId, organizationId)))
        .limit(1);
      const run = runRows[0];
      if (!run) return null;
      const events = await db
        .select()
        .from(agentRunEvents)
        .where(eq(agentRunEvents.runId, id))
        .orderBy(asc(agentRunEvents.seq));
      const approvals = await db
        .select()
        .from(agentRunApprovals)
        .where(eq(agentRunApprovals.runId, id))
        .orderBy(desc(agentRunApprovals.createdAt));
      return { ...run, events, approvals };
    });
    if (!result) return c.json({ error: "Run not found" }, 404);
    return c.json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    c.get("log")?.error("runs.get.error", { error: msg });
    return c.json({ error: "Failed to fetch run" }, 502);
  }
});
