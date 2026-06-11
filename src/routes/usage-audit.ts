/**
 * Usage & audit domain router (extracted from the index.ts monolith — slice W7).
 *
 * GET    /api/usage  — Org-scoped roll-up of agent_runs (totals, per-repo, per-key).
 * GET    /api/audit  — Org audit log (owner-gated, filterable).
 *
 * Behavior is byte-identical to the inlined routes. Global tracing + CORS still
 * wrap these via app.route().
 */
import { Hono } from "hono";
import { eq, and, desc, sql, gte, lte, ilike, or } from "drizzle-orm";
import { requireAuth, requireCapability, type Bindings, type Variables } from "../lib/route-auth";
import { requireScope } from "../lib/require-scope";
import { withPgDb } from "../db/pg/client";
import { getPgDb } from "../db/pg/pool";
import { agentRuns } from "../db/pg/schema";
import { user, member, apikey } from "../db/pg/auth-schema";
import { auditLog } from "../db/pg/app-schema";

export function createUsageAuditRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  // Org-scoped roll-up of the durable `agent_runs` records: totals + per-repo +
  // per-api-key. Read-derived from data that already exists — no billing invented.
  // Tenant isolation is enforced in SQL (tenant_id = caller's org) on every
  // aggregate, so an out-of-org principal sees nothing. `runs:read` gates scoped
  // keys (usage is a read view of runs); human + grandfathered keys pass.
  router.get("/api/usage", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("runs:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "run", "read");
    if (roleError) return roleError;

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Usage store unavailable" }, 503);

    const organizationId = c.get("organizationId");
    try {
      const summary = await withPgDb(conn, async (db) => {
        const tenant = eq(agentRuns.tenantId, organizationId);

        const totalsRows = await db
          .select({
            runs: sql<number>`count(*)::int`,
            runtimeMs: sql<number>`coalesce(sum(${agentRuns.runtimeMs}), 0)::bigint`,
            modelSpendUsd: sql<number>`coalesce(sum(${agentRuns.modelSpendUsd}), 0)::double precision`,
          })
          .from(agentRuns)
          .where(tenant);

        // "owner/name" grouping key; runs with no repo binding collapse to "unknown".
        const repoKey = sql<string>`coalesce(${agentRuns.repoOwner} || '/' || ${agentRuns.repoName}, 'unknown')`;
        const byRepoRows = await db
          .select({
            repo: repoKey,
            runs: sql<number>`count(*)::int`,
            runtimeMs: sql<number>`coalesce(sum(${agentRuns.runtimeMs}), 0)::bigint`,
            modelSpendUsd: sql<number>`coalesce(sum(${agentRuns.modelSpendUsd}), 0)::double precision`,
          })
          .from(agentRuns)
          .where(tenant)
          .groupBy(repoKey)
          .orderBy(desc(sql`coalesce(sum(${agentRuns.modelSpendUsd}), 0)`));

        // Per-key roll-up. Left-join the apikey row only for the display name. The
        // `api_key_id` already came from a run filtered to this org's `tenant_id`,
        // so it is by construction one of the caller's own keys — name resolution
        // cannot surface another tenant's key. (apikey has no org column; org lives
        // in its metadata, so the run-level tenant filter is the isolation boundary.)
        const byKeyRows = await db
          .select({
            apiKeyId: agentRuns.apiKeyId,
            name: apikey.name,
            runs: sql<number>`count(*)::int`,
            runtimeMs: sql<number>`coalesce(sum(${agentRuns.runtimeMs}), 0)::bigint`,
            modelSpendUsd: sql<number>`coalesce(sum(${agentRuns.modelSpendUsd}), 0)::double precision`,
          })
          .from(agentRuns)
          .leftJoin(apikey, eq(apikey.id, agentRuns.apiKeyId))
          .where(tenant)
          .groupBy(agentRuns.apiKeyId, apikey.name)
          .orderBy(desc(sql`coalesce(sum(${agentRuns.modelSpendUsd}), 0)`));

        const t = totalsRows[0] ?? { runs: 0, runtimeMs: 0, modelSpendUsd: 0 };
        return {
          organizationId,
          totals: {
            runs: Number(t.runs),
            runtimeMs: Number(t.runtimeMs),
            modelSpendUsd: Number(t.modelSpendUsd),
          },
          byRepo: byRepoRows.map((r) => ({
            repo: r.repo,
            runs: Number(r.runs),
            runtimeMs: Number(r.runtimeMs),
            modelSpendUsd: Number(r.modelSpendUsd),
          })),
          byKey: byKeyRows.map((r) => ({
            apiKeyId: r.apiKeyId,
            name: r.name ?? null,
            runs: Number(r.runs),
            runtimeMs: Number(r.runtimeMs),
            modelSpendUsd: Number(r.modelSpendUsd),
          })),
        };
      });
      return c.json(summary);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      c.get("log")?.error("usage.summary.error", { error: msg });
      return c.json({ error: "Failed to aggregate usage" }, 502);
    }
  });

  router.get("/api/audit", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    // Layered: api-key scope AND the org-owner role check below must both pass.
    const scopeError = requireScope("audit:read")(c);
    if (scopeError) return scopeError;

    const organizationId = c.get("organizationId");
    const userId = c.get("userId");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);

    const membership = await db.query.member.findFirst({
      where: and(
        eq(member.organizationId, organizationId),
        eq(member.userId, userId),
      ),
    });
    if (!membership || membership.role !== "owner") {
      return c.json({ error: "Only organization owners can view audit logs" }, 403);
    }

    // Optional server-side filters. The org scope is always applied; each param
    // narrows further. Unknown/blank params are ignored. Dates are ISO strings.
    const actor = c.req.query("actor")?.trim();
    const resource = c.req.query("resource")?.trim();
    const event = c.req.query("event")?.trim();
    const dateFrom = c.req.query("dateFrom")?.trim();
    const dateTo = c.req.query("dateTo")?.trim();
    const search = c.req.query("search")?.trim();

    const conditions = [eq(auditLog.organizationId, organizationId)];
    if (actor) conditions.push(eq(auditLog.userId, actor));
    if (resource) conditions.push(eq(auditLog.targetType, resource));
    if (event) conditions.push(eq(auditLog.action, event));
    if (dateFrom) {
      const from = new Date(dateFrom);
      if (!Number.isNaN(from.getTime())) conditions.push(gte(auditLog.createdAt, from));
    }
    if (dateTo) {
      const to = new Date(dateTo);
      if (!Number.isNaN(to.getTime())) conditions.push(lte(auditLog.createdAt, to));
    }
    if (search) {
      // Free-text across the human-relevant columns. ilike is case-insensitive;
      // the `%term%` is parameterized by drizzle (no injection surface).
      const term = `%${search}%`;
      const searchOr = or(
        ilike(auditLog.action, term),
        ilike(auditLog.targetType, term),
        ilike(auditLog.targetId, term),
        ilike(auditLog.metadata, term),
        ilike(user.name, term),
      );
      if (searchOr) conditions.push(searchOr);
    }

    // LEFT JOIN the user table so the response carries a human-readable actorName
    // alongside the raw userId. LEFT (not INNER) so a deleted user yields a null
    // actorName instead of dropping the row. userId stays for backward compat.
    const logs = await db
      .select({
        id: auditLog.id,
        organizationId: auditLog.organizationId,
        userId: auditLog.userId,
        actorName: user.name,
        action: auditLog.action,
        targetType: auditLog.targetType,
        targetId: auditLog.targetId,
        metadata: auditLog.metadata,
        traceId: auditLog.traceId,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .leftJoin(user, eq(auditLog.userId, user.id))
      .where(and(...conditions))
      .orderBy(desc(auditLog.createdAt))
      .limit(50);

    return c.json(logs);
  });

  return router;
}
