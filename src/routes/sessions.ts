/**
 * Sessions domain router (extracted from the index.ts monolith — slice W6).
 *
 * All /api/sessions* routes (17 routes + the sessionCorrelation helper), moved
 * VERBATIM from the index.ts inlines. No refactoring, no renames, no logic
 * changes.
 *
 * Global tracing + CORS still wrap these via app.route().
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { eq, and } from "drizzle-orm";
import { createAuth } from "../lib/auth";
import { resolveContext, resolveSessionAndDo } from "../lib/resolve-context";
import { createSessionRepo } from "../lib/session-repo";
import { createAuditLogger, AuditActions } from "../lib/audit";
import { withPgDb } from "../db/pg/client";
import { getPgDb } from "../db/pg/pool";
import { member, session as sessionTable } from "../db/pg/auth-schema";
import { pushOrgEvent } from "../lib/push-org-event";
import { EventTypes } from "../schemas/platform-event";
import {
  requireAuth,
  requireCapability,
  type Bindings,
  type Variables,
} from "../lib/route-auth";
import {
  requireScope,
  hasScopes,
  type Scopes,
} from "../lib/require-scope";
import {
  withCorrelationHeaders,
  correlationHeaderRecord,
  type CorrelationContext,
} from "../lib/correlation";
import { isRepoEntitled } from "../lib/repo-entitlement";
import { createApiKeyPolicyRepo } from "../lib/api-key-policy-repo";
import { enforceKeyPolicy } from "../lib/api-key-restrictions";
import { createSecretRepo } from "../lib/secret-repo";
import { MODEL_DEFAULT_SECRET_KEY } from "../lib/provider-key-names";

// ── Helper (moved verbatim from index.ts) ──────────────────────────────────

/** Correlation for a session-scoped DO forward — enriches the request's
 *  trace with the session id so DO logs carry session_id. */
function sessionCorrelation(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
): CorrelationContext {
  return { ...c.get("correlation"), session_id: c.req.param("id") };
}

// ── Router ─────────────────────────────────────────────────────────────────

export function createSessionsRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  router.post("/api/sessions/:id/ws", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:connect");
    if (resolved.response) return resolved.response;
    return resolved.doStub.fetch(c.req.raw);
  });

  router.get("/api/sessions/:id/messages", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
    if (resolved.response) return resolved.response;
    const url = new URL("http://do/messages");
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.get("/api/sessions/:id/messages/:messageId", async (c) => {
    const sessionId = c.req.param("id");
    const messageId = c.req.param("messageId");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
    if (resolved.response) return resolved.response;
    const url = new URL(`http://do/messages/${messageId}`);
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.get("/api/sessions/:id/messages/:messageId/events", async (c) => {
    const sessionId = c.req.param("id");
    const messageId = c.req.param("messageId");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
    if (resolved.response) return resolved.response;
    const url = new URL(`http://do/messages/${messageId}/events`);
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.post("/api/sessions/:id/stop", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:stop");
    if (resolved.response) return resolved.response;
    const roleError = await requireCapability(c, "session", "stop");
    if (roleError) return roleError;
    const url = new URL("http://do/stop");
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.post("/api/sessions/:id/start", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:write");
    if (resolved.response) return resolved.response;
    const url = new URL("http://do/start");
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.post("/api/sessions/:id/smoke-test", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:write");
    if (resolved.response) return resolved.response;
    const url = new URL("http://do/smoke-test");
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.post("/api/sessions/:id/messages", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:write");
    if (resolved.response) return resolved.response;
    const url = new URL(`http://do/messages`);
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  // Drop a file into the running sandbox's /workspace tree.
  // Body: { path, content, encoding? }. Path must resolve under /workspace/.
  // Returns 200 with { success: true, bytes, path } on success, 502 on bridge
  // failure, 409 if no sandbox is currently connected.
  router.post("/api/sessions/:id/files", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:write");
    if (resolved.response) return resolved.response;
    const url = new URL("http://do/files");
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  // Read a file from the running sandbox's /workspace tree.
  // Query: ?path=<sandbox-relative path>. Returns 200 with { success, content }
  // (content null when the file is missing), 502 on bridge failure, 409 if no
  // sandbox is currently connected. The read twin of POST .../files.
  router.get("/api/sessions/:id/files", async (c) => {
    const sessionId = c.req.param("id");
    const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
    if (resolved.response) return resolved.response;
    const url = new URL("http://do/files");
    url.search = new URL(c.req.url).search;
    const forwardReq = new Request(url, c.req.raw);
    return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
  });

  router.get("/api/sessions/:id/ws", async (c) => {
    const sessionId = c.req.param("id");

    // Sandbox connections are identified by X-Sandbox-ID header.
    // They authenticate through the SessionDO (token hash check), not the worker.
    const isSandbox = !!c.req.header("X-Sandbox-ID");
    if (isSandbox) {
      // Look up the session in Postgres to find the org ID so we route to the
      // same DO as the client (ensuring messages can flow client → sandbox).
      const db = getPgDb(c.env.HYPERDRIVE.connectionString);
      const repo = createSessionRepo(db);
      const sessionRow = await repo.getOrgBySessionId(sessionId);
      if (sessionRow) {
        const doId = `${sessionRow.organizationId}:${sessionId}`;
        const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
        return doStub.fetch(c.req.raw);
      }
      // Fallback: route to sandbox:{sessionId} DO if no Postgres session row
      const doId = `sandbox:${sessionId}`;
      const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
      return doStub.fetch(c.req.raw);
    }

    // 1. Resolve auth inline (NOT via requireAuth — it conflicts with WS upgrade).
    //    Precedence matches requireAuth: x-api-key → Bearer → cookie session.
    const auth = createAuth({
      HYPERDRIVE: c.env.HYPERDRIVE,
      BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: c.env.BETTER_AUTH_URL,
      RESEND_API_KEY: c.env.RESEND_API_KEY,
      GITHUB_CLIENT_ID: c.env.GITHUB_CLIENT_ID,
      GITHUB_CLIENT_SECRET: c.env.GITHUB_CLIENT_SECRET,
      ALLOW_LOCAL_ORIGIN: c.env.ALLOW_LOCAL_ORIGIN,
      ALLOWED_ORIGINS: c.env.ALLOWED_ORIGINS,
      AUTUMN_SECRET_KEY: c.env.AUTUMN_SECRET_KEY,
      BILLING_ENABLED: c.env.BILLING_ENABLED,
    });

    let resolvedUserId: string | undefined;
    let resolvedOrgId: string | undefined;

    // 1a. x-api-key (the streaming-CLI / service-caller path). Browsers
    //     can't set custom headers on the WS upgrade, so we also accept the
    //     key as a `?key=` query parameter. Header wins when both are present.
    const apiKeyHeader = c.req.header("x-api-key") ?? c.req.query("key");
    if (apiKeyHeader) {
      try {
        const verify = (auth.api as unknown as {
          verifyApiKey(p: { body: { key: string } }): Promise<{
            valid: boolean;
            error: { code: string; message?: string } | null;
            key: {
              referenceId: string;
              metadata: Record<string, unknown> | string | null;
              permissions?: Record<string, string[]> | string | null;
            } | null;
          }>;
        }).verifyApiKey;
        const result = await verify({ body: { key: apiKeyHeader } });
        if (result?.valid && result.key) {
          const userId = result.key.referenceId;
          let metadata: Record<string, unknown> = {};
          if (result.key.metadata) {
            metadata = typeof result.key.metadata === "string"
              ? JSON.parse(result.key.metadata)
              : result.key.metadata;
          }
          const orgIdFromKey = typeof metadata.organizationId === "string"
            ? metadata.organizationId
            : undefined;

          const db = getPgDb(c.env.HYPERDRIVE.connectionString);
          let candidateOrgId: string | undefined = orgIdFromKey;
          if (candidateOrgId) {
            const m = await db.query.member.findFirst({
              where: and(eq(member.userId, userId), eq(member.organizationId, candidateOrgId)),
            });
            if (!m) {
              return c.json({ error: "API key org membership revoked" }, 403);
            }
          } else {
            const fallback = await db.query.member.findFirst({
              where: eq(member.userId, userId),
            });
            if (!fallback) {
              return c.json({ error: "API key has no associated organization" }, 403);
            }
            candidateOrgId = fallback.organizationId;
          }
          // api-key principals need sessions:connect to open the stream.
          // (Scope-less keys are grandfathered to full access by hasScopes.)
          let keyScopes: Scopes = null;
          if (result.key.permissions) {
            keyScopes =
              typeof result.key.permissions === "string"
                ? (JSON.parse(result.key.permissions) as Record<string, string[]>)
                : result.key.permissions;
          }
          if (!hasScopes(keyScopes, ["sessions:connect"])) {
            return c.json({ error: "insufficient_scope", required: ["sessions:connect"] }, 403);
          }
          resolvedUserId = userId;
          resolvedOrgId = candidateOrgId;
        }
      } catch (e) {
        // verifyApiKey threw — a transient infra error must NOT silently downgrade
        // to a weaker credential path. Fail closed (503, retryable) and log the
        // error NAME only (never the key material). Mirrors requireAuth in
        // src/lib/route-auth.ts.
        const msg = e instanceof Error ? e.message : String(e);
        c.get("log")?.error("auth.apiKey.error", { error: msg });
        return c.json(
          { error: "Authentication service unavailable. Retry your request." },
          503,
        );
      }
    }

    // 1b. Bearer / cookie fallback when x-api-key didn't resolve.
    if (!resolvedUserId) {
      type AuthSessionData = {
        user: { id: string };
        session: Record<string, unknown>;
      };
      let authSession: AuthSessionData | null = await auth.api.getSession({
        headers: c.req.raw.headers,
      });
      if (!authSession) {
        const authorization = c.req.header("Authorization");
        if (authorization?.startsWith("Bearer ")) {
          const tokenValue = authorization.slice(7);
          const db = getPgDb(c.env.HYPERDRIVE.connectionString);
          const sessionRow = await db.query.session.findFirst({
            where: eq(sessionTable.token, tokenValue),
          });
          if (sessionRow && sessionRow.expiresAt > new Date()) {
            authSession = { user: { id: sessionRow.userId }, session: sessionRow };
          }
        }
      }
      if (!authSession) return c.json({ error: "Unauthorized" }, 401);

      const organizationId = (authSession.session as { activeOrganizationId?: string | null }).activeOrganizationId;
      try {
        const ctx = await resolveContext(c.env, authSession.user.id, organizationId);
        resolvedUserId = ctx.userId;
        resolvedOrgId = ctx.organizationId;
      } catch {
        return c.json(
          { error: "Organization context invalid. Membership may have been revoked." },
          403,
        );
      }
    }

    if (!resolvedOrgId || !resolvedUserId) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    // Set context variables so requireCapability can read them (inline auth path
    // does not use the requireAuth middleware).
    c.set("userId", resolvedUserId);
    c.set("organizationId", resolvedOrgId);
    c.set("principalKind", "user");

    // RBAC gate: only roles with session:read may connect.
    const roleError = await requireCapability(c, "session", "read");
    if (roleError) return roleError;

    // 2. Verify session exists and belongs to org (defense in depth / cross-org protection).
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const sessionRow = await repo.getById(sessionId, resolvedOrgId);
    if (!sessionRow) return c.json({ error: "Session not found" }, 404);

    // 3. Route to SessionDO and forward (preserves WS upgrade header).
    const doId = `${resolvedOrgId}:${sessionId}`;
    const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
    return doStub.fetch(c.req.raw);
  });

  // Fatal-error report from the in-sandbox supervisor. Sandbox-authenticated: the
  // DO verifies the bridge token hash (same as the sandbox WS). Routed to the same
  // DO as the sandbox WS (org from session_index, fallback sandbox:{id}).
  router.post("/api/sessions/:id/sandbox-error", async (c) => {
    const sessionId = c.req.param("id");
    const auth = c.req.header("Authorization") ?? "";
    const bodyText = await c.req.text();
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const sessionRow = await repo.getOrgBySessionId(sessionId);
    const doId = sessionRow
      ? `${sessionRow.organizationId}:${sessionId}`
      : `sandbox:${sessionId}`;
    const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
    return doStub.fetch("http://do/sandbox-error", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth },
      body: bodyText,
    });
  });

  // Sandbox media upload (the `upload-media` tool). Sandbox-authenticated: the DO
  // verifies the bridge token hash. Forwards the raw multipart body to the DO,
  // which stores it as a session artifact. Routed like /sandbox-error.
  router.post("/api/sessions/:id/media", async (c) => {
    const sessionId = c.req.param("id");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const sessionRow = await repo.getOrgBySessionId(sessionId);
    const doId = sessionRow
      ? `${sessionRow.organizationId}:${sessionId}`
      : `sandbox:${sessionId}`;
    const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
    return doStub.fetch(new Request("http://do/media", c.req.raw));
  });

  // Create a GitHub PR (the `create-pull-request` tool). Sandbox-authenticated;
  // the DO opens the PR via the session's GitHub App installation token.
  router.post("/api/sessions/:id/pr", async (c) => {
    const sessionId = c.req.param("id");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const sessionRow = await repo.getOrgBySessionId(sessionId);
    const doId = sessionRow
      ? `${sessionRow.organizationId}:${sessionId}`
      : `sandbox:${sessionId}`;
    const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
    return doStub.fetch(new Request("http://do/pr", c.req.raw));
  });

  // OpenAI/ChatGPT OAuth token refresh (the `codex-auth` plugin). Sandbox-
  // authenticated; the DO returns an honest capability boundary (501) — this
  // platform uses gateway-minted model keys, not refreshable user OAuth.
  router.post("/api/sessions/:id/openai-token-refresh", async (c) => {
    const sessionId = c.req.param("id");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const sessionRow = await repo.getOrgBySessionId(sessionId);
    const doId = sessionRow
      ? `${sessionRow.organizationId}:${sessionId}`
      : `sandbox:${sessionId}`;
    const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
    return doStub.fetch(new Request("http://do/openai-token-refresh", c.req.raw));
  });

  router.get("/api/sessions", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("sessions:read")(c);
    if (scopeError) return scopeError;

    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const rows = await repo.listByOrg(c.get("organizationId"));
    return c.json(rows);
  });

  router.post("/api/sessions", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("sessions:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "session", "create");
    if (roleError) return roleError;

    type SessionCreateBody = {
      title?: string;
      repo_owner?: string;
      repo_name?: string;
      base_branch?: string;
      model?: string;
      reasoning_effort?: string;
      /** Optional environment_profile.id to resolve environment-scoped secrets for the run. */
      environment_profile_id?: string;
    };

    let body: SessionCreateBody;
    try {
      body = await c.req.json<SessionCreateBody>();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    if (!body.title || typeof body.title !== "string") {
      return c.json({ error: "title is required" }, 400);
    }

    // repo_owner + repo_name are optional at create time, but both must appear
    // together — partial repo info would silently break sandbox spawn later.
    const hasOwner = typeof body.repo_owner === "string" && body.repo_owner.length > 0;
    const hasName = typeof body.repo_name === "string" && body.repo_name.length > 0;
    if (hasOwner !== hasName) {
      return c.json({ error: "repo_owner and repo_name must be provided together" }, 400);
    }

    let entitledInstallationId: number | undefined;
    try {
      const db = getPgDb(c.env.HYPERDRIVE.connectionString);

      // Repo entitlement: the org must have a GitHub App installation covering this
      // repo (source of truth that "this is the dev's own code"). Shadow mode
      // (default) logs the would-be denial but allows; ENTITLEMENT_ENFORCE=enforce
      // hard-denies. Shadow is the default because no installations are bound until
      // tenants complete the Setup flow — hard-enforcing immediately would block all
      // repo sessions.
      if (hasOwner && hasName) {
        const ent = await isRepoEntitled(
          db,
          c.get("organizationId"),
          body.repo_owner!,
          body.repo_name!,
        );
        entitledInstallationId = ent.installationId;
        if (!ent.allowed) {
          try {
            await createAuditLogger(db, c.get("correlation")?.trace_id).log({
              organizationId: c.get("organizationId"),
              userId: c.get("userId"),
              action: AuditActions.ENTITLEMENT_DENIED,
              targetType: "repo",
              targetId: `${body.repo_owner}/${body.repo_name}`,
              metadata: JSON.stringify({ enforced: c.env.ENTITLEMENT_ENFORCE === "enforce" }),
            });
          } catch {
            /* audit must not block */
          }
          if (c.env.ENTITLEMENT_ENFORCE === "enforce") {
            return c.json(
              {
                error:
                  "Organization is not entitled to this repository. Install the GitHub App on it.",
              },
              403,
            );
          }
          c.get("log").warn("entitlement.shadow_allow", {
            organization_id: c.get("organizationId"),
            repo: `${body.repo_owner}/${body.repo_name}`,
          });
        }
      }

      // API-key spawn gate: enforce the key's repo + environment allowlists. The
      // policy lives in Postgres (api_key_policy) and is loaded lazily here, ONLY
      // when the run targets a restrictable resource (a repo or an environment) —
      // chat-only api-key sessions never touch PG. Fail closed: if the policy
      // store is unreachable we cannot prove the run is in-policy, so we deny.
      const spawnKeyId = c.get("apiKeyId");
      const targetsRestrictable =
        (hasOwner && hasName) || !!body.environment_profile_id;
      if (spawnKeyId && targetsRestrictable) {
        const conn = c.env.HYPERDRIVE?.connectionString;
        if (!conn) {
          return c.json({ error: "policy store unavailable" }, 503);
        }
        const policy = await withPgDb(conn, (pg) =>
          createApiKeyPolicyRepo(pg).load(spawnKeyId, c.get("organizationId")),
        );
        const restrictionError = enforceKeyPolicy(policy?.restrictions, {
          repoOwner: body.repo_owner,
          repoName: body.repo_name,
          environmentProfileId: body.environment_profile_id ?? null,
        });
        if (restrictionError) {
          try {
            await createAuditLogger(db, c.get("correlation")?.trace_id).log({
              organizationId: c.get("organizationId"),
              userId: c.get("userId"),
              action: AuditActions.KEY_RESTRICTION_DENIED,
              targetType: "repo",
              targetId:
                hasOwner && hasName
                  ? `${body.repo_owner}/${body.repo_name}`
                  : `env:${body.environment_profile_id}`,
              metadata: JSON.stringify({
                reason: restrictionError,
                apiKeyId: spawnKeyId,
              }),
            });
          } catch {
            /* audit must not block */
          }
          return c.json({ error: restrictionError }, 403);
        }
      }

      const repo = createSessionRepo(db);
      const row = await repo.create(
        { userId: c.get("userId"), organizationId: c.get("organizationId") },
        { title: body.title },
      );

      // Seed the per-session DO with repo + agent config so spawnSandbox has
      // what it needs when /start is later called.
      if (hasOwner && hasName) {
        // Resolve the run's model: an explicit body.model wins; otherwise fall
        // back to the org's configured default (the reserved MODEL_DEFAULT
        // tenant secret). Without this, a model-less run lets OpenCode fall back
        // to its own invalid baked-in default → an opaque provider error. The
        // read is best-effort: a failure leaves it null, and the DO's prompt
        // dispatch fails loudly rather than running an unconfigured model.
        let resolvedModel = body.model ?? null;
        if (!resolvedModel) {
          try {
            resolvedModel = await createSecretRepo(db).get(
              { userId: c.get("userId"), organizationId: c.get("organizationId") },
              c.env.ENCRYPTION_KEY,
              MODEL_DEFAULT_SECRET_KEY,
            );
          } catch {
            // org-default read is best-effort — fall through with null
          }
        }
        const doStub = c.env.SESSION_DO.get(
          c.env.SESSION_DO.idFromName(`${c.get("organizationId")}:${row.id}`),
        );
        const initRes = await doStub.fetch("http://do/init", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...correlationHeaderRecord({ ...c.get("correlation"), session_id: row.id }),
          },
          body: JSON.stringify({
            session_id: row.id,
            organization_id: c.get("organizationId"),
            title: body.title,
            repo_owner: body.repo_owner,
            repo_name: body.repo_name,
            base_branch: body.base_branch ?? "main",
            model: resolvedModel,
            reasoning_effort: body.reasoning_effort ?? null,
            installation_id: entitledInstallationId ?? null,
            actor_user_id: c.get("userId"),
            api_key_id: c.get("apiKeyId"),
            team_id: c.get("teamId") ?? null,
            environment_profile_id: body.environment_profile_id ?? null,
          }),
        });
        if (!initRes.ok) {
          const detail = await initRes.text();
          c.get("log")?.error("session.init.error", { error: detail });
          return c.json({ error: "Failed to initialize session" }, 500);
        }
      }

      try {
        const audit = createAuditLogger(db, c.get("correlation")?.trace_id);
        await audit.log({
          organizationId: c.get("organizationId"),
          userId: c.get("userId"),
          action: AuditActions.RUN_CREATED,
          targetType: "session",
          targetId: row.id,
        });
      } catch (auditErr) {
        // Audit is a secondary concern — don't fail session creation
      }

      // Live platform event so other tabs/clients see the new session in real
      // time. The data carries the full session row (matching the SDK's SessionRow
      // shape the chat's EventsClient handler consumes) plus a `sessionId` alias.
      // Fire-and-forget: never blocks or fails the create.
      await pushOrgEvent(c.env, {
        type: EventTypes.SessionCreated,
        orgId: c.get("organizationId"),
        data: { ...row, sessionId: row.id },
        timestamp: new Date().toISOString(),
      });

      return c.json(row, 201);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      c.get("log")?.error("session.create.error", { error: msg });
      return c.json({ error: msg }, 500);
    }
  });

  router.get("/api/sessions/:id", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("sessions:read")(c);
    if (scopeError) return scopeError;
    const id = c.req.param("id");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const row = await repo.getById(id, c.get("organizationId"));
    if (!row) return c.json({ error: "Session not found" }, 404);
    return c.json(row);
  });

  router.patch("/api/sessions/:id", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("sessions:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "session", "update");
    if (roleError) return roleError;
    const id = c.req.param("id");

    let body: { title?: string; status?: string };
    try {
      body = await c.req.json<{ title?: string; status?: string }>();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    if (Object.keys(body).length === 0) {
      return c.json({ error: "No fields to update" }, 400);
    }

    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const row = await repo.updateById(
      { userId: c.get("userId"), organizationId: c.get("organizationId") },
      id,
      body,
    );
    if (!row) return c.json({ error: "Session not found" }, 404);
    return c.json(row);
  });

  router.delete("/api/sessions/:id", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("sessions:stop")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "session", "delete");
    if (roleError) return roleError;
    const id = c.req.param("id");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const repo = createSessionRepo(db);
    const deleted = await repo.deleteById(
      { userId: c.get("userId"), organizationId: c.get("organizationId") },
      id,
    );
    if (!deleted) return c.json({ error: "Session not found" }, 404);

    // Best-effort final durable snapshot before the row is gone. Never blocks or
    // fails the delete — the run already happened; durability is opportunistic.
    try {
      const doStub = c.env.SESSION_DO.get(
        c.env.SESSION_DO.idFromName(`${c.get("organizationId")}:${id}`),
      );
      await doStub.fetch("http://do/flush", {
        method: "POST",
        headers: correlationHeaderRecord({ ...c.get("correlation"), session_id: id }),
      });
    } catch {
      /* flush is best-effort — deletion proceeds regardless */
    }

    try {
      const audit = createAuditLogger(db, c.get("correlation")?.trace_id);
      await audit.log({
        organizationId: c.get("organizationId"),
        userId: c.get("userId"),
        action: "session.delete",
        targetType: "session",
        targetId: id,
      });
    } catch {
      // Audit is secondary — don't fail session delete
    }

    // Live platform event so other tabs/clients drop the deleted session.
    await pushOrgEvent(c.env, {
      type: EventTypes.SessionDeleted,
      orgId: c.get("organizationId"),
      data: { sessionId: id },
      timestamp: new Date().toISOString(),
    });

    return new Response(null, { status: 204 });
  });

  return router;
}
