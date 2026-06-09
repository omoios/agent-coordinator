/**
 * Secrets domain router (extracted from the index.ts monolith — slice W2).
 *
 * GET    /api/secrets             — list secret keys (metadata only; values never returned).
 * PUT    /api/secrets/:key        — set a secret (org/repo/team/environment/user scope).
 * PUT    /api/secrets/:key/status — enable/disable a secret (no value touched).
 * DELETE /api/secrets/:key        — delete a secret.
 *
 * Behavior is byte-identical to the inlined routes (layered scope+role gates,
 * scope validation, audit, org events). The only change vs the inline version:
 * the local option vars use the named SecretListOptions/SecretDeleteOptions types
 * instead of Parameters<typeof ...> (project lint rule). Global tracing + CORS
 * still wrap these via app.route().
 */
import { Hono } from "hono";
import { eq, and } from "drizzle-orm";
import { requireAuth, requireCapability, type Bindings, type Variables } from "../lib/route-auth";
import { requireScope } from "../lib/require-scope";
import { getPgDb } from "../db/pg/pool";
import { withPgDb } from "../db/pg/client";
import {
  createSecretRepo,
  parseRepoSlug,
  type ScopeType,
  type SecretListOptions,
  type SecretDeleteOptions,
} from "../lib/secret-repo";
import { createAuditLogger, AuditActions } from "../lib/audit";
import { pushOrgEvent } from "../lib/push-org-event";
import { EventTypes } from "../schemas/platform-event";
import { MODEL_DEFAULT_SECRET_KEY } from "../lib/provider-key-names";
import { team, member } from "../db/pg/auth-schema";
import { environmentProfile } from "../db/pg/schema";

export function createSecretsRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  router.get("/api/secrets", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("secrets:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "secret", "read_metadata");
    if (roleError) return roleError;

    try {
      const db = getPgDb(c.env.HYPERDRIVE.connectionString);
      const secretRepo = createSecretRepo(db);
      const repoParam = c.req.query("repo");
      const scopeParam = c.req.query("scope") as string | undefined;

      let listOptions: SecretListOptions | undefined;
      if (repoParam) {
        const parsed = parseRepoSlug(repoParam);
        if (!parsed) {
          return c.json({ error: "Malformed repo parameter. Expected 'owner/name'." }, 400);
        }
        listOptions = { repoOwner: parsed[0], repoName: parsed[1] };
      } else if (scopeParam) {
        if (scopeParam === "org" || scopeParam === "repo") {
          listOptions = { scope: scopeParam };
        } else if (["team", "environment", "user"].includes(scopeParam)) {
          const scopeIdParam =
            scopeParam === "team"
              ? c.req.query("teamId")
              : scopeParam === "environment"
                ? c.req.query("environmentProfileId")
                : c.req.query("userId");
          if (!scopeIdParam) {
            return c.json(
              { error: `scope_id (${scopeParam === "team" ? "teamId" : scopeParam === "environment" ? "environmentProfileId" : "userId"}) is required for scope=${scopeParam}` },
              400,
            );
          }
          listOptions = { scopeType: scopeParam as ScopeType, scopeScopeId: scopeIdParam };
        } else {
          return c.json({ error: "scope must be one of: org, repo, team, environment, user" }, 400);
        }
      }

      const secrets = await secretRepo.list(
        {
          userId: c.get("userId"),
          organizationId: c.get("organizationId"),
        },
        listOptions,
      );
      // Hide internal control-plane preference keys (e.g. __MODEL_DEFAULT__) — they
      // are config, not user secrets, and are managed via their own endpoints.
      return c.json(secrets.filter((s) => s.key !== MODEL_DEFAULT_SECRET_KEY));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return c.json({ error: msg }, 500);
    }
  });

  router.put("/api/secrets/:key", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("secrets:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "secret", "create");
    if (roleError) return roleError;

    // Internal control-plane config keys can only be set via their own endpoint
    // (e.g. PUT /api/models/defaults), never the generic user-secret path.
    if (c.req.param("key") === MODEL_DEFAULT_SECRET_KEY) {
      return c.json({ error: "Reserved key. Use PUT /api/models/defaults." }, 400);
    }

    let body: { value: string; excluded_repos?: string[] };
    try {
      body = await c.req.json<{ value: string; excluded_repos?: string[] }>();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    if (!body.value || typeof body.value !== "string") {
      return c.json({ error: "value is required and must be a string" }, 400);
    }

    const ctx = {
      userId: c.get("userId"),
      organizationId: c.get("organizationId"),
    };

    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const secretRepo = createSecretRepo(db);

    const repoParam = c.req.query("repo");
    let repoOwner: string | undefined;
    let repoName: string | undefined;

    if (repoParam) {
      const parsed = parseRepoSlug(repoParam);
      if (!parsed) {
        return c.json({ error: "Malformed repo parameter. Expected 'owner/name'." }, 400);
      }
      [repoOwner, repoName] = parsed;
    }

    // Non-repo scopes: ?scope=team|environment|user&scope_id=<id>. Validated to
    // belong to the org (run-scope is not writable; org/repo use their own paths).
    let scope: { type: ScopeType; id: string } | undefined;
    const scopeParam = c.req.query("scope");
    if (scopeParam && scopeParam !== "org" && scopeParam !== "repo") {
      if (repoParam) {
        return c.json({ error: "Cannot combine ?repo= with ?scope=" }, 400);
      }
      if (!["team", "environment", "user"].includes(scopeParam)) {
        return c.json(
          { error: "scope must be one of: org, repo, team, environment, user" },
          400,
        );
      }
      const scopeId = c.req.query("scope_id");
      if (!scopeId) {
        return c.json({ error: `scope_id is required for scope=${scopeParam}` }, 400);
      }
      const orgId = c.get("organizationId");
      if (scopeParam === "team") {
        const t = await db.query.team.findFirst({
          where: and(eq(team.id, scopeId), eq(team.organizationId, orgId)),
        });
        if (!t) return c.json({ error: "team not found in this organization" }, 404);
      } else if (scopeParam === "environment") {
        const conn = c.env.HYPERDRIVE?.connectionString;
        if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
        const e = await withPgDb(conn, (pg) =>
          pg.query.environmentProfile.findFirst({
            where: and(
              eq(environmentProfile.id, scopeId),
              eq(environmentProfile.tenantId, orgId),
            ),
          }),
        );
        if (!e) {
          return c.json({ error: "environment profile not found in this organization" }, 404);
        }
      } else {
        const m = await db.query.member.findFirst({
          where: and(eq(member.userId, scopeId), eq(member.organizationId, orgId)),
        });
        if (!m) return c.json({ error: "user is not a member of this organization" }, 404);
      }
      scope = { type: scopeParam as ScopeType, id: scopeId };
    }

    // Parse excluded_repos: must be valid repo slugs, no duplicates
    let excludedRepos: string[] | undefined;
    if (body.excluded_repos) {
      if (!Array.isArray(body.excluded_repos)) {
        return c.json({ error: "excluded_repos must be a JSON array of 'owner/name' strings" }, 400);
      }
      if (repoOwner || scope) {
        return c.json({ error: "excluded_repos is only valid for org-level secrets (no ?repo= / ?scope=)" }, 400);
      }
      const seen = new Set<string>();
      excludedRepos = [];
      for (const entry of body.excluded_repos) {
        if (typeof entry !== "string") {
          return c.json({ error: `excluded_repos entry must be a string, got ${typeof entry}` }, 400);
        }
        const result = parseRepoSlug(entry);
        if (!result) {
          return c.json({ error: `Malformed repo slug in excluded_repos: '${entry}'` }, 400);
        }
        const slug = `${result[0]}/${result[1]}`;
        if (seen.has(slug)) {
          return c.json({ error: `Duplicate exclusion: '${slug}'` }, 400);
        }
        seen.add(slug);
        excludedRepos.push(slug);
      }
    }

    const secretKey = c.req.param("key");
    await secretRepo.set(ctx, c.env.ENCRYPTION_KEY, {
      key: secretKey,
      value: body.value,
      repoOwner,
      repoName,
      excludedRepos,
      scope,
    });

    // Audit the mutation (key name + scope only — never the value). Awaited so it
    // persists within the Worker lifecycle, but swallowed so a logging failure
    // cannot fail the secret write that already succeeded.
    try {
      await createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: AuditActions.SECRET_UPDATED,
        targetType: "secret",
        targetId: secretKey,
        metadata: JSON.stringify({
          repoOwner: repoOwner ?? null,
          repoName: repoName ?? null,
          scope: scope ? `${scope.type}:${scope.id}` : null,
        }),
      });
    } catch {
      // audit must not block the secret write
    }

    // Live platform event — key NAME + scope only, never the value (same rule as
    // the audit log above). Fire-and-forget.
    await pushOrgEvent(c.env, {
      type: EventTypes.SecretUpdated,
      orgId: ctx.organizationId,
      data: {
        key: secretKey,
        scope: scope ? `${scope.type}:${scope.id}` : null,
      },
      timestamp: new Date().toISOString(),
    });

    return new Response(null, { status: 200 });
  });

  // Enable/disable a secret WITHOUT deleting it. Exposes secretRepo.setStatus for
  // the active<->disabled transition only (revoke is a separate op). Auth + scope
  // validation mirror PUT /api/secrets/:key exactly; the value is never touched.
  router.put("/api/secrets/:key/status", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("secrets:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "secret", "update");
    if (roleError) return roleError;

    // Internal control-plane config keys are managed via their own endpoints.
    if (c.req.param("key") === MODEL_DEFAULT_SECRET_KEY) {
      return c.json({ error: "Reserved key. Use PUT /api/models/defaults." }, 400);
    }

    let body: { status?: unknown };
    try {
      body = await c.req.json<{ status?: unknown }>();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    // Only active<->disabled is exposed here; revoke is intentionally not reachable.
    // Narrowing `unknown` against the literals yields the typed status union.
    const status = body.status;
    if (status !== "active" && status !== "disabled") {
      return c.json({ error: "status must be one of: active, disabled" }, 400);
    }

    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const secretRepo = createSecretRepo(db);

    const repoParam = c.req.query("repo");
    let repoOwner: string | undefined;
    let repoName: string | undefined;
    if (repoParam) {
      const parsed = parseRepoSlug(repoParam);
      if (!parsed) {
        return c.json({ error: "Malformed repo parameter. Expected 'owner/name'." }, 400);
      }
      [repoOwner, repoName] = parsed;
    }

    // Non-repo scopes: ?scope=team|environment|user&scope_id=<id>, validated to
    // belong to the org (run-scope is not writable; org/repo are the default path).
    let scope: { type: ScopeType; id: string } | undefined;
    const scopeParam = c.req.query("scope");
    if (scopeParam && scopeParam !== "org" && scopeParam !== "repo") {
      if (repoParam) {
        return c.json({ error: "Cannot combine ?repo= with ?scope=" }, 400);
      }
      if (!["team", "environment", "user"].includes(scopeParam)) {
        return c.json(
          { error: "scope must be one of: org, repo, team, environment, user" },
          400,
        );
      }
      const scopeId = c.req.query("scope_id");
      if (!scopeId) {
        return c.json({ error: `scope_id is required for scope=${scopeParam}` }, 400);
      }
      const orgId = c.get("organizationId");
      if (scopeParam === "team") {
        const t = await db.query.team.findFirst({
          where: and(eq(team.id, scopeId), eq(team.organizationId, orgId)),
        });
        if (!t) return c.json({ error: "team not found in this organization" }, 404);
      } else if (scopeParam === "environment") {
        const conn = c.env.HYPERDRIVE?.connectionString;
        if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
        const e = await withPgDb(conn, (pg) =>
          pg.query.environmentProfile.findFirst({
            where: and(
              eq(environmentProfile.id, scopeId),
              eq(environmentProfile.tenantId, orgId),
            ),
          }),
        );
        if (!e) {
          return c.json({ error: "environment profile not found in this organization" }, 404);
        }
      } else {
        const m = await db.query.member.findFirst({
          where: and(eq(member.userId, scopeId), eq(member.organizationId, orgId)),
        });
        if (!m) return c.json({ error: "user is not a member of this organization" }, 404);
      }
      scope = { type: scopeParam as ScopeType, id: scopeId };
    }

    const ctx = {
      userId: c.get("userId"),
      organizationId: c.get("organizationId"),
    };
    const secretKey = c.req.param("key");
    const changed = await secretRepo.setStatus(ctx, secretKey, status, {
      repoOwner,
      repoName,
      scopeType: scope?.type,
      scopeScopeId: scope?.id,
    });
    if (!changed) return c.json({ error: "Secret not found" }, 404);

    // Audit the status change (key name + scope + new status only — never the
    // value). Awaited-but-swallowed: must not fail the change that already landed.
    try {
      await createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: AuditActions.SECRET_UPDATED,
        targetType: "secret",
        targetId: secretKey,
        metadata: JSON.stringify({
          status,
          repoOwner: repoOwner ?? null,
          repoName: repoName ?? null,
          scope: scope ? `${scope.type}:${scope.id}` : null,
        }),
      });
    } catch {
      // audit must not block the status change
    }

    // Live platform event — key NAME + scope only, never the value.
    await pushOrgEvent(c.env, {
      type: EventTypes.SecretUpdated,
      orgId: ctx.organizationId,
      data: {
        key: secretKey,
        scope: scope ? `${scope.type}:${scope.id}` : null,
      },
      timestamp: new Date().toISOString(),
    });

    return new Response(null, { status: 200 });
  });

  router.delete("/api/secrets/:key", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("secrets:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "secret", "delete");
    if (roleError) return roleError;

    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const secretRepo = createSecretRepo(db);

    const repoParam = c.req.query("repo");
    const scopeParam = c.req.query("scope");
    let deleteOptions: SecretDeleteOptions | undefined;

    if (repoParam) {
      if (scopeParam) return c.json({ error: "Cannot combine ?repo= with ?scope=" }, 400);
      const parsed = parseRepoSlug(repoParam);
      if (!parsed) {
        return c.json({ error: "Malformed repo parameter. Expected 'owner/name'." }, 400);
      }
      deleteOptions = { repoOwner: parsed[0], repoName: parsed[1] };
    } else if (scopeParam && ["team", "environment", "user"].includes(scopeParam)) {
      const scopeIdParam =
        scopeParam === "team"
          ? c.req.query("teamId")
          : scopeParam === "environment"
            ? c.req.query("environmentProfileId")
            : c.req.query("userId");
      if (!scopeIdParam) {
        return c.json(
          { error: `scope_id (${scopeParam === "team" ? "teamId" : scopeParam === "environment" ? "environmentProfileId" : "userId"}) is required for scope=${scopeParam}` },
          400,
        );
      }
      const orgId = c.get("organizationId");
      if (scopeParam === "team") {
        const t = await db.query.team.findFirst({
          where: and(eq(team.id, scopeIdParam), eq(team.organizationId, orgId)),
        });
        if (!t) return c.json({ error: "team not found in this organization" }, 404);
      } else if (scopeParam === "environment") {
        const conn = c.env.HYPERDRIVE?.connectionString;
        if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
        const e = await withPgDb(conn, (pg) =>
          pg.query.environmentProfile.findFirst({
            where: and(
              eq(environmentProfile.id, scopeIdParam),
              eq(environmentProfile.tenantId, orgId),
            ),
          }),
        );
        if (!e) return c.json({ error: "environment profile not found in this organization" }, 404);
      } else {
        const m = await db.query.member.findFirst({
          where: and(eq(member.userId, scopeIdParam), eq(member.organizationId, orgId)),
        });
        if (!m) return c.json({ error: "user is not a member of this organization" }, 404);
      }
      deleteOptions = { scopeType: scopeParam as ScopeType, scopeScopeId: scopeIdParam };
    }

    const organizationId = c.get("organizationId");
    const userId = c.get("userId");
    const secretKey = c.req.param("key");
    const deleted = await secretRepo.delete(
      {
        userId,
        organizationId,
      },
      secretKey,
      deleteOptions,
    );
    if (!deleted) return c.json({ error: "Secret not found" }, 404);

    // Audit the deletion (key name + scope only). Awaited-but-swallowed: must not
    // fail the delete that already succeeded.
    try {
      await createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId,
        userId,
        action: AuditActions.SECRET_DELETED,
        targetType: "secret",
        targetId: secretKey,
        metadata: JSON.stringify({
          repoOwner: deleteOptions?.repoOwner ?? null,
          repoName: deleteOptions?.repoName ?? null,
          scope: deleteOptions?.scopeType ? `${deleteOptions.scopeType}:${deleteOptions.scopeScopeId}` : null,
        }),
      });
    } catch {
      // audit must not block the secret deletion
    }

    // Live platform event — key NAME + scope only, never the value.
    await pushOrgEvent(c.env, {
      type: EventTypes.SecretDeleted,
      orgId: organizationId,
      data: {
        key: secretKey,
        scope: deleteOptions?.scopeType
          ? `${deleteOptions.scopeType}:${deleteOptions.scopeScopeId}`
          : null,
      },
      timestamp: new Date().toISOString(),
    });

    return new Response(null, { status: 204 });
  });

  return router;
}
