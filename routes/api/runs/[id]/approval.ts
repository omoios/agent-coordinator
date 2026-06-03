// See routes/api/runs/index.ts: import from `void/handler` (lightweight, bundleable),
// not "void" (whose main entry pulls in vite/node and breaks the Workers bundle).
import { defineHandler } from "void/handler";
import { and, eq } from "drizzle-orm";
// Relative imports (not the @/ alias) — see routes/api/runs/index.ts.
import { withPgDb } from "../../../../src/db/pg/client";
import { getPgDb } from "../../../../src/db/pg/pool";
import { agentRuns, agentRunApprovals } from "../../../../src/db/pg/schema";
import { buildApprovalGrantedAudit, createAuditLogger } from "../../../../src/lib/audit";
import { requireAuth, type RouteContext } from "../../../../src/lib/route-auth";
import { requireScope } from "../../../../src/lib/require-scope";

// Record a review decision on a run — the approval checkpoint (T6, wow #9).
// Append-only: each call logs a decision, so the review history is auditable.
// Tenant-scoped: the run must belong to the caller's org (else 404, no leak).
// Migrated verbatim from src/index.ts (Void file-routing, Phase 2).
const RUN_DECISIONS = ["approved", "changes_requested", "discarded"] as const;

export const POST = defineHandler(async (cloud) => {
  const c = cloud as unknown as RouteContext;
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("runs:write")(c);
  if (scopeError) return scopeError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Run store unavailable" }, 503);

  let body: { decision?: string; comment?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const decision = body.decision ?? "";
  if (!(RUN_DECISIONS as readonly string[]).includes(decision)) {
    return c.json({ error: "Invalid decision", allowed: RUN_DECISIONS }, 400);
  }

  // See routes/api/runs/[id].ts — param() is string | undefined under Void's
  // generic context; always a string at runtime, "" never matches a real run.
  const id = c.req.param("id") ?? "";
  const organizationId = c.get("organizationId");
  try {
    const result = await withPgDb(conn, async (db) => {
      // Tenant-scoped existence check before recording — no cross-org writes.
      const runRows = await db
        .select({ runId: agentRuns.runId })
        .from(agentRuns)
        .where(and(eq(agentRuns.runId, id), eq(agentRuns.tenantId, organizationId)))
        .limit(1);
      if (!runRows[0]) return null;
      const inserted = await db
        .insert(agentRunApprovals)
        .values({
          runId: id,
          tenantId: organizationId,
          reviewerUserId: c.get("userId") ?? null,
          reviewerApiKeyId: c.get("apiKeyId") ?? null,
          decision,
          comment: body.comment ?? null,
        })
        .returning();
      return inserted[0];
    });
    if (!result) return c.json({ error: "Run not found" }, 404);
    c.get("log")?.info("runs.approval.recorded", {
      run_id: id,
      decision,
      organization_id: organizationId,
    });
    // Audit only actual grants — the approved-only gate lives in
    // buildApprovalGrantedAudit (pure, unit-tested): "changes_requested" /
    // "discarded" return null. Awaited-but-swallowed: must not fail a recorded
    // decision.
    const approvalAudit = buildApprovalGrantedAudit({
      decision,
      organizationId,
      userId: c.get("userId"),
      runId: id,
      reviewerApiKeyId: c.get("apiKeyId"),
    });
    if (approvalAudit) {
      try {
        await createAuditLogger(getPgDb(c.env.HYPERDRIVE.connectionString), c.get("correlation")?.trace_id).log(approvalAudit);
      } catch {
        // audit must not block the approval
      }
    }
    return c.json(result, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    c.get("log")?.error("runs.approval.error", { error: msg });
    return c.json({ error: "Failed to record approval" }, 502);
  }
});
