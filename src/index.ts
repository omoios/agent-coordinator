import { Hono } from "hono";
import type { Context, Handler } from "hono";
import { cors } from "hono/cors";
import { eq, and, desc, sql, gte, lte, ilike, or } from "drizzle-orm";
import { createAuth } from "./lib/auth";
import { resolveContext, resolveSessionAndDo } from "./lib/resolve-context";
import { createSessionRepo } from "./lib/session-repo";
import { createAuditLogger, AuditActions } from "./lib/audit";
import { isLocalDevEnvironment } from "./lib/debug-action-gate";
import { withPgDb } from "./db/pg/client";
import { getPgDb } from "./db/pg/pool";
import { environmentProfile, agentRuns } from "./db/pg/schema";
import { user, organization, member, team, session as sessionTable, invitation, account, apikey } from "./db/pg/auth-schema";
import { listUserRepos, createUserRepo, GithubApiError } from "./lib/github-user";
import { auditLog, githubInstallation, installationRepository, providerUsage } from "./db/pg/app-schema";
import { SessionDO } from "./do/session-do";
import { handleRepoImageCron } from "./cron/repo-image-build";
import type { Env as CronEnv } from "./env";
import { OrgEventsDO } from "./do/org-events-do";
import { pushOrgEvent } from "./lib/push-org-event";
import { EventTypes } from "./schemas/platform-event";
import { createSecretRepo, parseRepoSlug, parseExcludedRepos, type ScopeType } from "./lib/secret-repo";
import {
  requireAuth,
  requireCapability,
  callerRoleGrants,
  type Bindings,
  type Variables,
} from "./lib/route-auth";
// Migrated /api/runs handlers (Void file-routes). Bodies live in routes/api/runs/*;
// mounted onto the Hono app below since wrangler's entry is still this file.
import { GET as runsList } from "../routes/api/runs/index";
import { GET as runGet } from "../routes/api/runs/[id]";
import { POST as runApproval } from "../routes/api/runs/[id]/approval";
// Domain routers extracted from this monolith (slice W1+). Plain Hono routers
// mounted via app.route(); global middleware below still wraps them.
import { createModelsRouter } from "./routes/models";
import { createProviderKeysRouter } from "./routes/provider-keys";
import { createSecretsRouter } from "./routes/secrets";
import { createUsageAuditRouter } from "./routes/usage-audit";
import { createGithubRouter } from "./routes/github";
import { createEnvironmentsRouter } from "./routes/environments";
import { createMeRouter } from "./routes/me";
import { createSessionsRouter } from "./routes/sessions";
import { MODEL_DEFAULT_SECRET_KEY } from "./lib/provider-key-names";
import {
  createEnvironmentRepo,
  EnvironmentConflictError,
  type EnvironmentProfileInput,
  type EnvironmentProfilePatch,
} from "./lib/environment-repo";
import { createEnvironmentSetupRepo } from "./lib/environment-setup-repo";
import type { ValidationReport } from "./lib/environment-confidence";
import { generateModalToken, verifyModalToken } from "./lib/modal-auth";
import { modalEndpointUrl } from "./lib/modal";
import { isRepoEntitled } from "./lib/repo-entitlement";
import { listOrgInstallations } from "./lib/installation-repos";
import { getInstallation, listInstallationRepositories } from "./lib/github-app-client";
import { verifyGithubSignature, handleGithubWebhookEvent } from "./lib/github-webhook";
import {
  requireScope,
  isKnownScope,
  scopesToPermissions,
  DEFAULT_SCOPES,
  hasScopes,
  scopeGrantableByRole,
  type Scopes,
} from "./lib/require-scope";
import {
  validateSelfMintRestrictions,
  normalizeRestrictions,
  normalizeLimits,
  enforceKeyPolicy,
} from "./lib/api-key-restrictions";
import { createApiKeyPolicyRepo } from "./lib/api-key-policy-repo";
import { createLogger, type Logger } from "./lib/logger";
import {
  correlationFromHeaders,
  correlationHeaderRecord,
  withCorrelationHeaders,
  type CorrelationContext,
} from "./lib/correlation";
import { buildOpenApiDocument, docsHtml } from "./openapi-document";

export { SessionDO, OrgEventsDO };

// Bindings + Variables now live in ./lib/route-auth (shared with the migrated
// Void file-routes). Imported above. The ORG_EVENTS binding (OrgEventsDO hub,
// added for goal 1) is declared there.

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const rootLog = createLogger("router");

// Whole-stack tracing: mint or adopt a trace_id at the edge, expose it on the
// context for downstream forwards, echo it back to the caller, and emit one
// wide `http.request` event per request. See src/lib/correlation.ts.
app.use("*", async (c, next) => {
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

// Browser CORS — opt-in by listing origins in ALLOWED_ORIGINS (wrangler.jsonc
// vars; comma-separated, cumulative across dev + prod). Server-to-server
// callers (no Origin header) are unaffected. The default keeps the Vite dev
// servers working out of the box; production origins MUST be added to the
// ALLOWED_ORIGINS var (see wrangler.jsonc) or the deployed frontend is blocked.
app.use("*", async (c, next) => {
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
  // Don't mutate a WebSocket-upgrade (101) response — c.header() re-creates the
  // Response, which can drop the upgrade. Mirror the trace-id middleware guard.
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    c.header("Vary", "Origin", { append: true });
  }
});

app.get("/", (c) => {
  return c.text("agent-coordinator");
});

app.get("/health", (c) => {
  return c.json({ status: "ok" });
});

// Schema-first OpenAPI document, generated from the Zod contracts in
// src/contracts/ (the same source the generated SDK types come from). The
// server URL is derived from the request so the spec is correct in any env.
app.get("/openapi.json", (c) => {
  const url = new URL(c.req.url);
  const serverUrl = `${url.protocol}//${url.host}`;
  return c.json(buildOpenApiDocument(serverUrl));
});

// Scalar-rendered reference UI for the spec above (CDN, no build step).
app.get("/docs", (c) => c.html(docsHtml("/openapi.json")));

// Public, unauthenticated capability probe. The frontend reads this on load to
// decide which sign-in options to surface, so the sign-in page stays usable
// (email/password "Workz" auth) even before GitHub OAuth credentials are set.
app.get("/api/config", (c) => {
  const clientId = c.env.GITHUB_CLIENT_ID?.trim();
  const githubConfigured = Boolean(clientId) && clientId !== "stub";
  return c.json({
    emailPassword: true,
    githubConfigured,
    githubAppConfigured: Boolean(c.env.GITHUB_APP_ID && c.env.GITHUB_APP_PRIVATE_KEY),
  });
});

// Local-dev-only connectivity probe: proves Worker -> Hyperdrive -> Postgres.
// Gated exactly like /api/inject-test-session (404 in prod). Fold into a real
// health surface (or drop) once the Postgres metadata store lands (Slice 4).
app.get("/health/db", async (c) => {
  if (!isLocalDevEnvironment(c.env)) {
    return c.json({ error: "not found" }, 404);
  }
  const hyperdrive = c.env.HYPERDRIVE;
  if (!hyperdrive) {
    return c.json({ ok: false, error: "HYPERDRIVE binding not configured" }, 503);
  }
  try {
    const result = await withPgDb(hyperdrive.connectionString, (db) =>
      db.execute(sql`select 1 as ok`),
    );
    return c.json({ ok: true, via: "hyperdrive", rows: result.rows });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      502,
    );
  }
});

app.all("/api/auth/*", async (c) => {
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

  return auth.handler(c.req.raw);
});

// requireAuth / requireCapability / callerRoleGrants / ROLE_STATEMENTS moved to
// ./lib/route-auth so the migrated Void file-routes (routes/api/runs/*) share them.

// ── Me / account / GitHub (per-user) ──────────────────────────────────────────
// Extracted into src/routes/me.ts (slice W4): /api/me, /api/me/api-key, and the
// /api/me/github/* routes (+ the moved buildAuth + resolveGithubToken helpers).
app.route("/", createMeRouter());

// ── Sessions (CRUD + WS + forwarders) ─────────────────────────────────────────
// Extracted into src/routes/sessions.ts (slice W6): /api/sessions* (incl. the
// inline-auth GET :id/ws + the sandbox-error report) + the sessionCorrelation
// helper. NOT /api/events/ws (that is the OrgEventsDO stream, below).
app.route("/", createSessionsRouter());

// Platform-events stream. A browser tab (or service caller) opens this to
// receive live, org-scoped events (run.status_changed, session.created, …). The
// connection is read-only: the OrgEventsDO only ever pushes to clients. Auth is
// resolved INLINE (the requireAuth middleware conflicts with the WS upgrade),
// matching the session-WS precedence: x-api-key (or ?key=) → Bearer → cookie.
// The route's sole job is to resolve the caller's authoritative org and forward
// the upgrade to that org's OrgEventsDO — addressing by `org:${orgId}` is what
// gives tenant isolation (a caller can never reach another org's hub).
app.get("/api/events/ws", async (c) => {
  if (!c.env.ORG_EVENTS) {
    return c.json({ error: "Platform events not available" }, 503);
  }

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

  let resolvedOrgId: string | undefined;

  // 1. x-api-key (service callers) or ?key= (browsers can't set headers on the
  //    WS upgrade). Header wins when both are present. Membership is re-checked
  //    every connect so a revoked key/org can't keep streaming.
  const apiKeyValue = c.req.header("x-api-key") ?? c.req.query("key");
  if (apiKeyValue) {
    try {
      const verify = (auth.api as unknown as {
        verifyApiKey(p: { body: { key: string } }): Promise<{
          valid: boolean;
          error: { code: string; message?: string } | null;
          key: {
            referenceId: string;
            metadata: Record<string, unknown> | string | null;
          } | null;
        }>;
      }).verifyApiKey;
      const result = await verify({ body: { key: apiKeyValue } });
      if (result?.valid && result.key) {
        const userId = result.key.referenceId;
        let metadata: Record<string, unknown> = {};
        if (result.key.metadata) {
          metadata =
            typeof result.key.metadata === "string"
              ? JSON.parse(result.key.metadata)
              : result.key.metadata;
        }
        const orgIdFromKey =
          typeof metadata.organizationId === "string"
            ? metadata.organizationId
            : undefined;

        const db = getPgDb(c.env.HYPERDRIVE.connectionString);
        if (orgIdFromKey) {
          const m = await db.query.member.findFirst({
            where: and(eq(member.userId, userId), eq(member.organizationId, orgIdFromKey)),
          });
          if (!m) {
            return c.json({ error: "API key org membership revoked" }, 403);
          }
          resolvedOrgId = orgIdFromKey;
        } else {
          const fallback = await db.query.member.findFirst({
            where: eq(member.userId, userId),
          });
          if (!fallback) {
            return c.json({ error: "API key has no associated organization" }, 403);
          }
          resolvedOrgId = fallback.organizationId;
        }
      }
    } catch (e) {
      // verifyApiKey threw — a transient infra error must NOT silently downgrade
      // to a weaker credential path (cookie/Bearer resolves a different org).
      // Fail closed (503, retryable) and log the error NAME only (never the key
      // material). Mirrors the session-WS path below and requireAuth in
      // src/lib/route-auth.ts.
      const msg = e instanceof Error ? e.message : String(e);
      c.get("log")?.error("auth.apiKey.error", { error: msg });
      return c.json(
        { error: "Authentication service unavailable. Retry your request." },
        503,
      );
    }
  }

  // 2. Bearer / cookie fallback when x-api-key didn't resolve.
  if (!resolvedOrgId) {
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

    const organizationId = (authSession.session as { activeOrganizationId?: string | null })
      .activeOrganizationId;
    try {
      const ctx = await resolveContext(c.env, authSession.user.id, organizationId);
      resolvedOrgId = ctx.organizationId;
    } catch {
      return c.json(
        { error: "Organization context invalid. Membership may have been revoked." },
        403,
      );
    }
  }

  if (!resolvedOrgId) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  // Forward the upgrade to the per-org events DO.
  const doStub = c.env.ORG_EVENTS.get(c.env.ORG_EVENTS.idFromName(`org:${resolvedOrgId}`));
  return doStub.fetch(c.req.raw);
});



// ── Run History (T2) ────────────────────────────────────────────────────────
// The /api/runs handlers were migrated to Void file-routes (routes/api/runs/*,
// Phase 2 of the Void migration). The control-plane entry is still this Hono app
// (wrangler main = src/index.ts), so the Void exports are mounted here — the
// handler bodies live in routes/, this file only wires them. defineHandler
// returns a Hono-compatible (c) => Response handler, so registration is direct.
// defineHandler returns a (c) => Response|unknown callable typed against Void's
// CloudContext; cast to a plain Hono handler so it registers on this app (the
// handlers re-narrow the context internally).
type AppHandler = Handler<{ Bindings: Bindings; Variables: Variables }>;
app.get("/api/runs", runsList as unknown as AppHandler);
app.get("/api/runs/:id", runGet as unknown as AppHandler);
app.post("/api/runs/:id/approval", runApproval as unknown as AppHandler);

// ── Usage + audit ─────────────────────────────────────────────────────────────
// Extracted into src/routes/usage-audit.ts (slice W7). /api/usage + /api/audit.
app.route("/", createUsageAuditRouter());


// ── Models & provider keys ───────────────────────────────────────────────────
// Extracted into domain routers (src/routes/{models,provider-keys}.ts).
// MODEL_DEFAULT_SECRET_KEY (imported at top) is still used by the secrets routes
// below until slice W2 moves them too.
app.route("/", createModelsRouter());
app.route("/", createProviderKeysRouter());

// ── Secrets ───────────────────────────────────────────────────────────────────
// Extracted into src/routes/secrets.ts (slice W2).
app.route("/", createSecretsRouter());

// ── Environments ──────────────────────────────────────────────────────────────
// Extracted into src/routes/environments.ts (slice W3): /api/environments* + the
// Modal /internal/environment-validation-callback.
app.route("/", createEnvironmentsRouter());

app.get("/accept-invitation/:id", async (c) => {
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

  const id = c.req.param("id");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);

  const htmlPage = (title: string, message: string, isSuccess: boolean) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex; justify-content: center; align-items: center;
      min-height: 100vh; background: #f5f5f5; color: #333;
    }
    .card {
      background: white; border-radius: 12px; padding: 40px;
      max-width: 480px; width: 90%; box-shadow: 0 2px 8px rgba(0,0,0,0.1);
      text-align: center;
    }
    h1 { font-size: 24px; margin-bottom: 16px; }
    p { font-size: 16px; line-height: 1.5; color: #666; margin-bottom: 24px; }
    .success { border-top: 4px solid #22c55e; }
    .error { border-top: 4px solid #ef4444; }
    a { color: #6366f1; text-decoration: none; font-weight: 500; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="card ${isSuccess ? 'success' : 'error'}">
    <h1>${title}</h1>
    <p>${message}</p>
    ${isSuccess ? '<p><a href="' + c.env.BETTER_AUTH_URL + '">Go to Agent Coordinator</a></p>' : ''}
  </div>
</body>
</html>`;

  try {
    const sessionResult = await auth.api.getSession({
      headers: c.req.raw.headers,
    });

    if (!sessionResult || !sessionResult.user) {
      return c.html(htmlPage(
        "Invalid Invitation",
        "You must be logged in to accept an invitation. Please sign in first.",
        false,
      ));
    }

    const user = sessionResult.user;

    const invite = await db.query.invitation.findFirst({
      where: eq(invitation.id, id),
    });

    if (!invite) {
      return c.html(htmlPage(
        "Invalid Invitation",
        "This invitation could not be processed. It may be invalid or you may not have access.",
        false,
      ));
    }

    if (invite.email !== user.email) {
      return c.html(htmlPage(
        "Invalid Invitation",
        "This invitation was sent to a different email address.",
        false,
      ));
    }

    if (invite.status !== "pending") {
      if (invite.status === "accepted") {
        return c.html(htmlPage(
          "Already Accepted",
          "This invitation has already been accepted. You may already have access to the organization.",
          false,
        ));
      }
      if (invite.status === "canceled") {
        return c.html(htmlPage(
          "Invalid Invitation",
          "This invitation has been canceled.",
          false,
        ));
      }
      return c.html(htmlPage(
        "Invalid Invitation",
        "This invitation could not be processed. It may be invalid or you may not have access.",
        false,
      ));
    }

    const now = Date.now();
    if (invite.expiresAt.getTime() < now) {
      return c.html(htmlPage(
        "Invitation Expired",
        "This invitation has expired. Please ask the sender to send a new invitation.",
        false,
      ));
    }

    const existingMember = await db.query.member.findFirst({
      where: and(
        eq(member.organizationId, invite.organizationId),
        eq(member.userId, user.id),
      ),
    });

    if (existingMember) {
      return c.html(htmlPage(
        "Already Accepted",
        "You are already a member of this organization.",
        false,
      ));
    }

    await db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: invite.organizationId,
      userId: user.id,
      role: invite.role || "member",
      createdAt: new Date(),
    });

    await db.update(invitation).set({
      status: "accepted",
    }).where(eq(invitation.id, id));

    try {
      const api = auth.api as unknown as {
        setActiveOrganization(params: {
          body: { organizationId: string };
          headers: Headers;
        }): Promise<unknown>;
      };
      await api.setActiveOrganization({
        body: { organizationId: invite.organizationId },
        headers: c.req.raw.headers,
      });
    } catch {
      // Non-blocking: acceptance succeeds even if setting active org fails
    }

    return c.html(htmlPage(
      "Invitation Accepted!",
      "You've successfully joined the organization. You can now access the app.",
      true,
    ));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const lower = message.toLowerCase();

    c.get("log")?.error("invitation.accept.error", { error: message });

    if (lower.includes("expired")) {
      return c.html(htmlPage(
        "Invitation Expired",
        "This invitation has expired. Please ask the sender to send a new invitation.",
        false,
      ));
    }

    if (lower.includes("already") || lower.includes("accepted")) {
      return c.html(htmlPage(
        "Already Accepted",
        "This invitation has already been accepted. You may already have access to the organization.",
        false,
      ));
    }

    return c.html(htmlPage(
      "Invalid Invitation",
      `Error: ${message}`,
      false,
    ));
  }
});

// ── GitHub App: entitlement Setup + inbound webhook ──────────────────────────
// Extracted into src/routes/github.ts (slice W5).
app.route("/", createGithubRouter());

// ── Test / Smoke-Test Helper Endpoint ────────────────────────────────────────
// Creates a test user + session token in Postgres for smoke testing.
// Hard-gated to local/dev: ALLOW_LOCAL_ORIGIN is set in dev/test and is ABSENT
// from production wrangler.jsonc vars, so this endpoint returns 404 in production.
app.post("/api/inject-test-session", async (c) => {
  if (!isLocalDevEnvironment(c.env)) {
    return c.json({ error: "not found" }, 404);
  }
  try {
    const body: {
      email?: string;
      // Optionally seed a GitHub App installation + repos for this session's org,
      // so /account and /repos render real (seeded) GitHub data without an OAuth
      // handshake. `repos` are "owner/name" slugs; selection defaults to 'selected'.
      seedGithub?: {
        accountLogin?: string;
        accountType?: string;
        repositorySelection?: "all" | "selected";
        installationId?: number;
        repos?: string[];
      };
    } = await c.req
      .json<{ email?: string; seedGithub?: Record<string, unknown> }>()
      .catch(() => ({}));
    const email = body.email || `smoke-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const userId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const token = crypto.randomUUID();
    const nowDate = new Date();

    const db = getPgDb(c.env.HYPERDRIVE.connectionString);

    await db.insert(user).values({
      id: userId,
      email,
      name: "Smoke Test User",
      emailVerified: true,
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    await db.insert(organization).values({
      id: orgId,
      name: "Smoke Test Workspace",
      slug: `smoke-${userId.slice(0, 8)}`,
      createdAt: nowDate,
    });

    await db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId,
      role: "owner",
      createdAt: nowDate,
    });

    await db.insert(sessionTable).values({
      id: sessionId,
      userId,
      token,
      expiresAt: new Date(nowDate.getTime() + 86400000),
      activeOrganizationId: orgId,
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    // Optional: seed a GitHub App installation + repos bound to this org so the
    // account/repos pages render real (seeded) data with no OAuth round-trip.
    let seededInstallation: { installationId: number; repos: string[] } | undefined;
    const seed = body.seedGithub;
    if (seed) {
      const accountLogin = seed.accountLogin || `acme-${userId.slice(0, 6)}`;
      const selection = seed.repositorySelection === "all" ? "all" : "selected";
      const installationId =
        Number.isInteger(seed.installationId) && (seed.installationId as number) > 0
          ? (seed.installationId as number)
          : Math.floor(900_000 + Math.random() * 99_999);
      await db.insert(githubInstallation).values({
        id: crypto.randomUUID(),
        organizationId: orgId,
        installationId,
        accountLogin,
        accountType: seed.accountType || "Organization",
        repositorySelection: selection,
        createdByUserId: userId,
        createdAt: nowDate,
        updatedAt: nowDate,
      });
      const slugs = Array.isArray(seed.repos) && seed.repos.length > 0
        ? seed.repos
        : [`${accountLogin}/demo-repo`];
      const repoSlugs: string[] = [];
      for (const slug of slugs) {
        const [owner, name] = String(slug).split("/");
        if (!owner || !name) continue;
        await db.insert(installationRepository).values({
          id: crypto.randomUUID(),
          installationId,
          repoOwner: owner,
          repoName: name,
          createdAt: nowDate,
        });
        repoSlugs.push(`${owner}/${name}`);
      }
      seededInstallation = { installationId, repos: repoSlugs };
    }

    return c.json({
      success: true,
      userId,
      token,
      sessionId,
      organizationId: orgId,
      ...(seededInstallation ? { installation: seededInstallation } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 500);
  }
});

export default {
  fetch: app.fetch,
  scheduled: (
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): void => {
    // The handler is typed against src/env.ts's Env, which narrows SESSION_DO to
    // DurableObjectNamespace<undefined>; the runtime/global Env types it as
    // DurableObjectNamespace<SessionDO>. The cron never touches SESSION_DO, so
    // bridge the (invariant) generic mismatch with a structural cast.
    ctx.waitUntil(handleRepoImageCron(controller, env as unknown as CronEnv));
  },
} satisfies ExportedHandler<Env>;
