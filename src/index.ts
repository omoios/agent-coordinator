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

app.get("/api/me", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  return c.json({
    userId: c.get("userId"),
    organizationId: c.get("organizationId"),
  });
});

// Mint an api-key for the authenticated principal. Convenience endpoint
// so callers that hold a Bearer/cookie/x-api-key (anything requireAuth
// accepts) can hand themselves a long-lived api-key without doing the
// `/api/auth/api-key/create` cookie dance. Calls Better Auth's internal
// createApiKey server-side, scoped to the resolved user + org.
app.post("/api/me/api-key", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("keys:mint")(c);
  if (scopeError) return scopeError;
  // Key MANAGEMENT is role-gated: only a role whose statement grants key:create may
  // mint (owner/admin — not member). Gates humans AND api-key principals (on the
  // api-key's owner role). Complements the keys:mint scope gate above.
  const keyRoleError = await requireCapability(c, "key", "create");
  if (keyRoleError) return keyRoleError;

  const userId = c.get("userId");
  const organizationId = c.get("organizationId");

  type CreateApiKeyBody = {
    body: {
      name?: string;
      userId: string;
      metadata?: Record<string, unknown>;
      expiresIn?: number | null;
      permissions?: Record<string, string[]>;
    };
  };
  type CreateApiKeyResult = { id: string; key: string; name?: string | null };

  const body: {
    name?: string;
    expiresIn?: number | null;
    scopes?: string[];
    restrictions?: Record<string, unknown>;
    limits?: Record<string, unknown>;
  } = await c.req
    .json<{
      name?: string;
      expiresIn?: number | null;
      scopes?: string[];
      restrictions?: Record<string, unknown>;
      limits?: Record<string, unknown>;
    }>()
    .catch(() => ({}));

  // Resolve the requested scope set. Default to least-privilege (run create/manage/
  // stream — NOT secrets/audit/keys). Validate against the taxonomy.
  let requestedScopes: string[] = body.scopes ?? DEFAULT_SCOPES;
  if (!Array.isArray(requestedScopes) || requestedScopes.some((s) => typeof s !== "string" || !isKnownScope(s))) {
    return c.json({ error: "invalid scopes; must be a subset of the known scope taxonomy" }, 400);
  }
  // No privilege escalation. An api-key principal cannot mint a key broader than its
  // own grant. A human cannot mint a key broader than their ORG ROLE permits — each
  // scope maps to a capability (SCOPE_CAPABILITY) and scopes the role lacks are
  // dropped. Defense in depth: inert for the built-in owner/admin roles (both hold
  // every capability), but it bounds any narrower custom role that still carries
  // key:create.
  if (c.get("principalKind") === "apiKey") {
    const own = c.get("scopes");
    requestedScopes = requestedScopes.filter((s) => hasScopes(own, [s]));
  } else {
    const grants = await callerRoleGrants(c);
    requestedScopes = requestedScopes.filter((s) => scopeGrantableByRole(grants, s));
  }

  // Default to a 90-day expiry (was: never). Caller may override; reject >365d as
  // 400. An explicit null means never-expire; a non-positive value (incl. 0) is
  // NOT a valid "forever" backdoor — it falls back to the default (review SCOPE-2).
  const DEFAULT_EXPIRES_IN = 90 * 24 * 3600; // seconds
  const expiresIn =
    body.expiresIn === null
      ? null
      : typeof body.expiresIn === "number" && body.expiresIn > 0
        ? body.expiresIn
        : DEFAULT_EXPIRES_IN;

  // Validate restrictions/limits before proceeding
  const validationError = validateSelfMintRestrictions(
    body.restrictions,
    body.limits,
  );
  if (validationError) {
    return c.json({ error: validationError }, 400);
  }

  // Identity metadata only — the key's POLICY (restrictions/limits) is NOT stored
  // here. It lives in Postgres (api_key_policy), written below after the key id
  // is known, so enforcement reads it beside agent_runs. See d1→pg direction.
  const metadata: Record<string, unknown> = { organizationId };
  const restrictions = normalizeRestrictions(body.restrictions);
  const limits = normalizeLimits(body.limits);

  const hasRestrictions =
    restrictions.repos.length > 0 ||
    restrictions.environments.length > 0 ||
    restrictions.modelRoutes.length > 0 ||
    restrictions.agentMode !== "full_access" ||
    restrictions.productionSecrets ||
    restrictions.approvalBypass;

  const hasLimits =
    limits.perRunBudget !== null ||
    limits.concurrency !== null ||
    limits.maxRunsPerDay !== null;

  // Fail closed: if the caller asked for a policy but the Postgres store is
  // unavailable, refuse to mint rather than silently issue an unrestricted key.
  const policyConn = c.env.HYPERDRIVE?.connectionString;
  if ((hasRestrictions || hasLimits) && !policyConn) {
    return c.json({ error: "policy store unavailable; cannot persist key restrictions/limits" }, 503);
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

  try {
    const create = (auth.api as unknown as { createApiKey: (p: CreateApiKeyBody) => Promise<CreateApiKeyResult> }).createApiKey;
    const result = await create({
      body: {
        name: body.name ?? "self-minted",
        userId,
        metadata,
        expiresIn,
        permissions: scopesToPermissions(requestedScopes),
      },
    });

    // Persist the key's POLICY to Postgres (api_key_policy), keyed by the new
    // key id. Atomic-or-revoke: a key whose policy write fails would be silently
    // unrestricted, so on failure we delete the just-minted key and 503.
    if (hasRestrictions || hasLimits) {
      try {
        await withPgDb(policyConn!, (pg) =>
          createApiKeyPolicyRepo(pg).upsert({
            apiKeyId: result.id,
            tenantId: organizationId,
            restrictions: hasRestrictions ? restrictions : null,
            limits: hasLimits ? limits : null,
          }),
        );
      } catch (policyErr) {
        c.get("log")?.error("api_key.policy.persist_failed", {
          api_key_id: result.id,
          error: policyErr instanceof Error ? policyErr.message : String(policyErr),
        });
        // Roll back the orphaned (policy-less) key so it can never be used unrestricted.
        try {
          await getPgDb(c.env.HYPERDRIVE.connectionString).delete(apikey).where(eq(apikey.id, result.id));
        } catch {
          // best-effort; the error response below tells the caller the key is unusable
        }
        return c.json({ error: "failed to persist key policy; key was not issued" }, 503);
      }
    }

    // Build audit and response metadata with restrictions/limits
    const auditMeta: Record<string, unknown> = {
      name: result.name ?? body.name ?? "self-minted",
      scopes: requestedScopes,
    };
    if (hasRestrictions) auditMeta.restrictions = restrictions;
    if (hasLimits) auditMeta.limits = limits;

    // Audit the mint (key id + granted scopes only — NEVER the key value).
    // Awaited-but-swallowed so a logging failure cannot fail a successful mint.
    try {
      await createAuditLogger(getPgDb(c.env.HYPERDRIVE.connectionString), c.get("correlation")?.trace_id).log({
        organizationId,
        userId,
        action: AuditActions.KEY_CREATED,
        targetType: "api_key",
        targetId: result.id,
        metadata: JSON.stringify(auditMeta),
      });
    } catch {
      // audit must not block the key mint
    }

    const response: Record<string, unknown> = {
      id: result.id,
      key: result.key,
      name: result.name ?? null,
      organizationId,
      scopes: requestedScopes,
    };
    if (hasRestrictions) response.restrictions = restrictions;
    if (hasLimits) response.limits = limits;

    return c.json(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Better Auth throws EXPIRES_IN_IS_TOO_LARGE for >365d — surface as 400, not 500.
    if (/EXPIRES_IN_IS_TOO_LARGE|expires/i.test(message)) {
      return c.json({ error: "expiresIn too large (max 365 days)" }, 400);
    }
    return c.json({ error: `Failed to mint api-key: ${message}` }, 500);
  }
});

// ── GitHub account: link status, token confirmation, and repo create/view ────
// These act on behalf of the signed-in user using their stored (encrypted)
// GitHub OAuth token. The token-bearing endpoints are human-only (cookie /
// Bearer) — a least-privilege machine api-key must not be able to read a user's
// raw GitHub token or mint repos (mirrors the /api/github/setup precedent).

function buildAuth(c: Context<{ Bindings: Bindings; Variables: Variables }>) {
  return createAuth({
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
}

/** Decrypt + (if needed) refresh the user's stored GitHub token. null = not linked. */
async function resolveGithubToken(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  userId: string,
): Promise<{ accessToken: string; expiresAt: string | null } | null> {
  const auth = buildAuth(c);
  try {
    const getAccessToken = (auth.api as unknown as {
      getAccessToken(p: { body: { providerId: string; userId: string } }): Promise<{
        accessToken?: string;
        accessTokenExpiresAt?: Date | string | null;
      }>;
    }).getAccessToken;
    const res = await getAccessToken({ body: { providerId: "github", userId } });
    if (!res.accessToken) return null;
    const exp = res.accessTokenExpiresAt;
    return {
      accessToken: res.accessToken,
      expiresAt: exp instanceof Date ? exp.toISOString() : (exp ?? null),
    };
  } catch {
    // No github account linked (or token unavailable) — treat as not linked.
    return null;
  }
}

// GET /api/me/github — is a GitHub account linked? Never returns the token.
app.get("/api/me/github", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const userId = c.get("userId");
  const organizationId = c.get("organizationId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const rows = await db
    .select({
      accountId: account.accountId,
      scope: account.scope,
      expiresAt: account.accessTokenExpiresAt,
    })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "github")))
    .limit(1);

  // Org-scoped GitHub App installation summary. This is the control-plane's own
  // source of truth (not the user's OAuth token), so the account page can show
  // the org's GitHub connection even when no per-user OAuth link exists yet.
  const installations = await listOrgInstallations(db, organizationId);
  const installation =
    installations.length > 0
      ? {
          installationId: installations[0].installationId,
          accountLogin: installations[0].accountLogin,
          repositorySelection: installations[0].repositorySelection,
          repoCount: installations.reduce((n, i) => n + i.repos.length, 0),
        }
      : null;

  if (rows.length === 0) return c.json({ linked: false, installation });
  const row = rows[0];
  return c.json({
    linked: true,
    accountId: row.accountId,
    scope: row.scope,
    expiresAt: row.expiresAt instanceof Date ? row.expiresAt.toISOString() : null,
    installation,
  });
});

// GET /api/me/github/installations — the org's GitHub App installations and the
// repositories they grant. Org-scoped (caller's resolved organizationId), reads
// only the control-plane's own tables; never touches a user's OAuth token or the
// live GitHub API. This is the seed→render path the /repos page uses to show the
// org's connected repos without a per-user OAuth handshake.
app.get("/api/me/github/installations", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const installations = await listOrgInstallations(db, c.get("organizationId"));
  return c.json({ installations });
});

// GET /api/me/github/token — the decrypted GitHub token, for the owner to
// confirm it was stored. Human-only: an api-key principal is refused.
app.get("/api/me/github/token", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  if (c.get("principalKind") === "apiKey") {
    return c.json({ error: "Reading the raw GitHub token requires a browser session, not an api-key." }, 403);
  }
  const token = await resolveGithubToken(c, c.get("userId"));
  if (!token) return c.json({ error: "No GitHub account linked." }, 404);
  return c.json({ accessToken: token.accessToken, expiresAt: token.expiresAt });
});

// GET /api/me/github/repos — list the signed-in user's repos.
app.get("/api/me/github/repos", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  if (c.get("principalKind") === "apiKey") {
    return c.json({ error: "GitHub repo access requires a browser session, not an api-key." }, 403);
  }
  const token = await resolveGithubToken(c, c.get("userId"));
  if (!token) return c.json({ error: "No GitHub account linked." }, 404);
  try {
    const repos = await listUserRepos(token.accessToken);
    return c.json({ repos });
  } catch (err) {
    const status = err instanceof GithubApiError ? err.status : 502;
    return c.json({ error: err instanceof Error ? err.message : String(err) }, status === 401 ? 401 : 502);
  }
});

// POST /api/me/github/repos — create a repo owned by the signed-in user.
app.post("/api/me/github/repos", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  if (c.get("principalKind") === "apiKey") {
    return c.json({ error: "Creating repos requires a browser session, not an api-key." }, 403);
  }
  const body = await c.req
    .json<{ name?: string; private?: boolean; description?: string }>()
    .catch(() => ({}) as { name?: string; private?: boolean; description?: string });
  const name = (body.name ?? "").trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) {
    return c.json({ error: "Invalid repo name. Use letters, numbers, '.', '_' or '-' (max 100)." }, 400);
  }
  const token = await resolveGithubToken(c, c.get("userId"));
  if (!token) return c.json({ error: "No GitHub account linked." }, 404);
  try {
    const repo = await createUserRepo(token.accessToken, {
      name,
      private: body.private ?? true,
      description: typeof body.description === "string" ? body.description : undefined,
    });
    return c.json({ repo }, 201);
  } catch (err) {
    const status = err instanceof GithubApiError ? err.status : 502;
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      status === 401 || status === 422 ? status : 502,
    );
  }
});

/** Correlation for a session-scoped DO forward — enriches the request's
 *  trace with the session id so DO logs carry session_id. */
function sessionCorrelation(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
): CorrelationContext {
  return { ...c.get("correlation"), session_id: c.req.param("id") };
}

app.post("/api/sessions/:id/ws", async (c) => {
  const sessionId = c.req.param("id");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:connect");
  if (resolved.response) return resolved.response;
  return resolved.doStub.fetch(c.req.raw);
});

app.get("/api/sessions/:id/messages", async (c) => {
  const sessionId = c.req.param("id");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
  if (resolved.response) return resolved.response;
  const url = new URL("http://do/messages");
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

app.get("/api/sessions/:id/messages/:messageId", async (c) => {
  const sessionId = c.req.param("id");
  const messageId = c.req.param("messageId");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
  if (resolved.response) return resolved.response;
  const url = new URL(`http://do/messages/${messageId}`);
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

app.get("/api/sessions/:id/messages/:messageId/events", async (c) => {
  const sessionId = c.req.param("id");
  const messageId = c.req.param("messageId");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
  if (resolved.response) return resolved.response;
  const url = new URL(`http://do/messages/${messageId}/events`);
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

app.post("/api/sessions/:id/stop", async (c) => {
  const sessionId = c.req.param("id");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:stop");
  if (resolved.response) return resolved.response;
  const roleError = await requireCapability(c, "session", "stop");
  if (roleError) return roleError;
  const url = new URL("http://do/stop");
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

app.post("/api/sessions/:id/start", async (c) => {
  const sessionId = c.req.param("id");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:write");
  if (resolved.response) return resolved.response;
  const url = new URL("http://do/start");
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

app.post("/api/sessions/:id/smoke-test", async (c) => {
  const sessionId = c.req.param("id");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:write");
  if (resolved.response) return resolved.response;
  const url = new URL("http://do/smoke-test");
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

app.post("/api/sessions/:id/messages", async (c) => {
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
app.post("/api/sessions/:id/files", async (c) => {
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
app.get("/api/sessions/:id/files", async (c) => {
  const sessionId = c.req.param("id");
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
  if (resolved.response) return resolved.response;
  const url = new URL("http://do/files");
  url.search = new URL(c.req.url).search;
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});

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

app.get("/api/sessions/:id/ws", async (c) => {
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
app.post("/api/sessions/:id/sandbox-error", async (c) => {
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

app.get("/api/sessions", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("sessions:read")(c);
  if (scopeError) return scopeError;

  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const repo = createSessionRepo(db);
  const rows = await repo.listByOrg(c.get("organizationId"));
  return c.json(rows);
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

// ── Usage aggregation ───────────────────────────────────────────────────────
// Org-scoped roll-up of the durable `agent_runs` records: totals + per-repo +
// per-api-key. Read-derived from data that already exists — no billing invented.
// Tenant isolation is enforced in SQL (tenant_id = caller's org) on every
// aggregate, so an out-of-org principal sees nothing. `runs:read` gates scoped
// keys (usage is a read view of runs); human + grandfathered keys pass.
app.get("/api/usage", async (c) => {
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

app.post("/api/sessions", async (c) => {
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
          model: body.model ?? null,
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

app.get("/api/sessions/:id", async (c) => {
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

app.patch("/api/sessions/:id", async (c) => {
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

app.delete("/api/sessions/:id", async (c) => {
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

app.get("/api/audit", async (c) => {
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

// ── Models & provider keys ───────────────────────────────────────────────────
// Provider keys are stored as ordinary tenant secrets (per-tenant AES-GCM via
// the existing secret-repo) under the conventional env-var name a provider's SDK
// reads, e.g. "OPENAI_API_KEY". No new table. The reserved key below holds the
// org's default model id (also a tenant secret, NOT a schema table).
const MODEL_DEFAULT_SECRET_KEY = "__MODEL_DEFAULT__";

// Conventional env-var key name <-> provider id. The key names are exactly the
// ones the sandbox/provider SDKs read (see crypto.PROVIDER_API_KEYS). Provider
// ids are lowercase. This is a mapping table, NOT a default — an unknown
// provider gets a derived "<PROVIDER>_API_KEY" name and is rejected if it does
// not resolve to a known provider key (no silent fallback to any provider).
const PROVIDER_KEY_NAMES: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  fireworks: "FIREWORKS_API_KEY",
  gemini: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  together: "TOGETHER_API_KEY",
  zai: "ZAI_API_KEY",
  ollama: "OLLAMA_API_KEY",
};
const KEY_NAME_TO_PROVIDER: Record<string, string> = Object.fromEntries(
  Object.entries(PROVIDER_KEY_NAMES).map(([provider, keyName]) => [keyName, provider]),
);

// GET /api/models — the models this org has actually used, derived from the
// recorded provider_usage rows. provider = id.split("/")[0]; a bare model id
// (no "/") maps to "unknown" — never a guessed provider. Empty array is fine.
app.get("/api/models", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("secrets:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "secret", "read_metadata");
  if (roleError) return roleError;

  const organizationId = c.get("organizationId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const rows = await db
    .selectDistinct({ model: providerUsage.model })
    .from(providerUsage)
    .where(eq(providerUsage.organizationId, organizationId));

  const models = rows
    .map((r) => r.model)
    .filter((m): m is string => typeof m === "string" && m.length > 0)
    .map((id) => {
      const slash = id.indexOf("/");
      // provider = the segment before the first "/"; bare ids => "unknown".
      const provider = slash > 0 ? id.slice(0, slash) : "unknown";
      return { id, provider };
    });

  return c.json({ models });
});

// GET /api/models/defaults — the org's default model id (reserved tenant
// secret). Returns null when never set. No provider is ever injected.
app.get("/api/models/defaults", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("secrets:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "secret", "read_metadata");
  if (roleError) return roleError;

  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const secretRepo = createSecretRepo(db);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const defaultModel = await secretRepo.get(ctx, c.env.ENCRYPTION_KEY, MODEL_DEFAULT_SECRET_KEY);
  return c.json({ defaultModel: defaultModel ?? null });
});

// PUT /api/models/defaults — persist the org's default model id as a reserved
// tenant secret (round-tripped via the same per-tenant AES-GCM store). The
// value is a model id, not a secret, but reusing the store avoids a new table.
app.put("/api/models/defaults", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("secrets:write")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "secret", "create");
  if (roleError) return roleError;

  let body: { defaultModel?: unknown };
  try {
    body = await c.req.json<{ defaultModel?: unknown }>();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  if (typeof body.defaultModel !== "string" || body.defaultModel.trim().length === 0) {
    return c.json({ error: "defaultModel is required and must be a non-empty string" }, 400);
  }
  const defaultModel = body.defaultModel.trim();
  if (defaultModel.length > 256) {
    return c.json({ error: "defaultModel must be at most 256 characters" }, 400);
  }

  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const secretRepo = createSecretRepo(db);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  await secretRepo.set(ctx, c.env.ENCRYPTION_KEY, {
    key: MODEL_DEFAULT_SECRET_KEY,
    value: defaultModel,
  });
  return c.json({ ok: true });
});

// GET /api/provider-keys — list configured provider keys (metadata only: which
// providers have a key + when it was created). The secret VALUES are never read
// or returned. lastFour is omitted: we never decrypt the key here.
app.get("/api/provider-keys", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("secrets:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "secret", "read_metadata");
  if (roleError) return roleError;

  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const secretRepo = createSecretRepo(db);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const secrets = await secretRepo.list(ctx, { scope: "org" });

  const providerKeys = secrets
    .filter((s) => s.key in KEY_NAME_TO_PROVIDER)
    .map((s) => ({
      provider: KEY_NAME_TO_PROVIDER[s.key],
      createdAt:
        s.createdAt instanceof Date ? s.createdAt.toISOString() : String(s.createdAt),
    }));

  return c.json({ providerKeys });
});

// POST /api/provider-keys { provider, apiKey } — store a provider key under its
// conventional env-var name via the existing per-tenant encrypted secret store.
// The apiKey value is NEVER logged. provider is validated against the known
// mapping table (no silent fallback to any provider).
app.post("/api/provider-keys", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("secrets:write")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "secret", "create");
  if (roleError) return roleError;

  let body: { provider?: unknown; apiKey?: unknown };
  try {
    body = await c.req.json<{ provider?: unknown; apiKey?: unknown }>();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  if (typeof body.provider !== "string" || body.provider.trim().length === 0) {
    return c.json({ error: "provider is required and must be a string" }, 400);
  }
  if (typeof body.apiKey !== "string" || body.apiKey.length === 0) {
    return c.json({ error: "apiKey is required and must be a string" }, 400);
  }
  if (body.apiKey.length > 8192) {
    return c.json({ error: "apiKey must be at most 8192 characters" }, 400);
  }
  const provider = body.provider.trim().toLowerCase();
  const keyName = PROVIDER_KEY_NAMES[provider];
  if (!keyName) {
    return c.json(
      { error: `Unknown provider '${provider}'. Known: ${Object.keys(PROVIDER_KEY_NAMES).join(", ")}` },
      400,
    );
  }

  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const secretRepo = createSecretRepo(db);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  await secretRepo.set(ctx, c.env.ENCRYPTION_KEY, { key: keyName, value: body.apiKey });

  // Audit the mutation (provider + key NAME only — NEVER the apiKey value).
  try {
    await createAuditLogger(db, c.get("correlation")?.trace_id).log({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: AuditActions.SECRET_UPDATED,
      targetType: "secret",
      targetId: keyName,
      metadata: JSON.stringify({ provider, scope: "org" }),
    });
  } catch {
    // audit must not block the provider-key write
  }

  return c.json({ ok: true });
});

app.get("/api/secrets", async (c) => {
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

    let listOptions: Parameters<typeof secretRepo.list>[1] | undefined;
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

app.put("/api/secrets/:key", async (c) => {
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
app.put("/api/secrets/:key/status", async (c) => {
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

app.delete("/api/secrets/:key", async (c) => {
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
  let deleteOptions: Parameters<typeof secretRepo.delete>[2] | undefined;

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

// ── Environments ──────────────────────────────────────────────────────────────
// Tenant-scoped environment profiles. Layered gates: api-key scope AND org role.
// read_metadata (any member) for reads; create/update/delete for owner|admin.
app.get("/api/environments", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "read");
  if (roleError) return roleError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const repoParam = c.req.query("repo");
  let options: { repoOwner?: string; repoName?: string } | undefined;
  if (repoParam) {
    const parsed = parseRepoSlug(repoParam);
    if (!parsed) {
      return c.json({ error: "Malformed repo parameter. Expected 'owner/name'." }, 400);
    }
    options = { repoOwner: parsed[0], repoName: parsed[1] };
  }
  return c.json(await withPgDb(conn, (pg) => createEnvironmentRepo(pg).list(ctx, options)));
});

app.post("/api/environments", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:write")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "create");
  if (roleError) return roleError;

  let body: EnvironmentProfileInput;
  try {
    body = await c.req.json<EnvironmentProfileInput>();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  if (!body.repoOwner || !body.repoName || !body.name) {
    return c.json({ error: "repoOwner, repoName, and name are required" }, 400);
  }

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  // Team binding lives in Postgres (auth DB); validate it belongs to this org.
  if (body.teamId) {
    const t = await db.query.team.findFirst({
      where: and(eq(team.id, body.teamId), eq(team.organizationId, ctx.organizationId)),
    });
    if (!t) return c.json({ error: "teamId does not belong to this organization" }, 400);
  }
  try {
    const created = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).create(ctx, body));
    // Fire-and-forget, but kept alive past the response with waitUntil so the
    // detached insert isn't canceled when the request's IO context tears down
    // (the row would otherwise never land in Postgres).
    c.executionCtx.waitUntil(
      createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: AuditActions.ENVIRONMENT_CREATED,
        targetType: "environment",
        targetId: created.id,
        metadata: JSON.stringify({
          repoOwner: created.repoOwner,
          repoName: created.repoName,
          name: created.name,
        }),
      }).catch(() => {}),
    );
    return c.json(created, 201);
  } catch (e) {
    if (e instanceof EnvironmentConflictError) {
      return c.json({ error: e.message }, 409);
    }
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

app.get("/api/environments/:id", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "read");
  if (roleError) return roleError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const env = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).get(ctx, c.req.param("id")));
  if (!env) return c.json({ error: "Environment not found" }, 404);
  return c.json(env);
});

app.put("/api/environments/:id", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:write")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "update");
  if (roleError) return roleError;

  let body: EnvironmentProfilePatch;
  try {
    body = await c.req.json<EnvironmentProfilePatch>();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  // Team binding lives in Postgres (auth DB); validate it belongs to this org.
  if (body.teamId) {
    const t = await db.query.team.findFirst({
      where: and(eq(team.id, body.teamId), eq(team.organizationId, ctx.organizationId)),
    });
    if (!t) return c.json({ error: "teamId does not belong to this organization" }, 400);
  }
  try {
    const updated = await withPgDb(conn, (pg) =>
      createEnvironmentRepo(pg).update(ctx, c.req.param("id"), body),
    );
    if (!updated) return c.json({ error: "Environment not found" }, 404);
    // waitUntil keeps the detached audit insert alive past the response (see the
    // create route) so the row reliably lands in Postgres.
    c.executionCtx.waitUntil(
      createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: AuditActions.ENVIRONMENT_UPDATED,
        targetType: "environment",
        targetId: updated.id,
        metadata: JSON.stringify({
          repoOwner: updated.repoOwner,
          repoName: updated.repoName,
          name: updated.name,
        }),
      }).catch(() => {}),
    );
    return c.json(updated);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

app.delete("/api/environments/:id", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:write")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "delete");
  if (roleError) return roleError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const ok = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).remove(ctx, c.req.param("id")));
  if (!ok) return c.json({ error: "Environment not found" }, 404);
  // waitUntil keeps the detached audit insert alive past the response (see the
  // create route) so the row reliably lands in Postgres.
  c.executionCtx.waitUntil(
    createAuditLogger(db, c.get("correlation")?.trace_id).log({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: AuditActions.ENVIRONMENT_DELETED,
      targetType: "environment",
      targetId: c.req.param("id"),
    }).catch(() => {}),
  );
  return new Response(null, { status: 204 });
});

// Reconcile an environment's declared required_secrets against what the org
// actually has for that repo (org-level minus exclusions + repo-scoped). Returns
// KEY NAMES only — never values. Requires both env + secret read scopes so it
// can't be used to enumerate secret keys without secrets:read.
app.get("/api/environments/:id/secret-status", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:read", "secrets:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "secret", "read_metadata");
  if (roleError) return roleError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const env = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).get(ctx, c.req.param("id")));
  if (!env) return c.json({ error: "Environment not found" }, 404);

  const all = await createSecretRepo(db).list(ctx);
  const slug = `${env.repoOwner}/${env.repoName}`;
  const available = new Set<string>();
  for (const s of all) {
    if (s.repoOwner === env.repoOwner && s.repoName === env.repoName) {
      available.add(s.key); // repo-scoped to this env's repo
      continue;
    }
    // Only TRUE org-level secrets count as ambient availability. Team/env/user-
    // scoped secrets also have repoOwner == null but must NOT be reported present
    // for an arbitrary repo's clean-sandbox run (they require that scope to resolve).
    if (!s.repoOwner && s.scopeType === "org") {
      let excluded: string[] = [];
      if (s.excludedRepos) {
        try {
          excluded = parseExcludedRepos(s.excludedRepos);
        } catch {
          excluded = [];
        }
      }
      if (!excluded.includes(slug)) available.add(s.key); // org-level, not excluded here
    }
  }
  const required = env.requiredSecrets ?? [];
  return c.json({
    environmentId: env.id,
    required,
    present: required.filter((k) => available.has(k)),
    missing: required.filter((k) => !available.has(k)),
  });
});

// ── Environment validation runs ────────────────────────────────────────────────
// Trigger a clean-sandbox validation (Modal job → HMAC callback) and read the
// run history + normalized event log. Owner|admin (environment:update) to trigger.
app.post("/api/environments/:id/validate", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:write")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "update");
  if (roleError) return roleError;

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  if (!c.env.MODAL_API_URL || !c.env.MODAL_API_SECRET) {
    return c.json({ error: "Validation runner not configured" }, 503);
  }

  let body: { commit?: string; branch?: string } = {};
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };

  // Load the profile and create the run in one connection. A run is recorded
  // BEFORE dispatch so a failed dispatch still leaves an auditable trail.
  const prep = await withPgDb(conn, async (pg) => {
    const envRepo = createEnvironmentRepo(pg);
    const env = await envRepo.get(ctx, c.req.param("id"));
    if (!env) return null;
    const run = await createEnvironmentSetupRepo(pg, envRepo).createRun(ctx, {
      profileId: env.id,
      repoOwner: env.repoOwner,
      repoName: env.repoName,
      commitSha: body.commit ?? null,
      trigger: "manual",
    });
    return { env, run };
  });
  if (!prep) return c.json({ error: "Environment not found" }, 404);
  const { env, run } = prep;

  // Worker is the secret authority — compute which required secrets resolve for
  // this repo (org-level + repo-scoped), and pass that to Modal to echo back.
  const allSecrets = await createSecretRepo(getPgDb(c.env.HYPERDRIVE.connectionString)).list(ctx);
  const slug = `${env.repoOwner}/${env.repoName}`;
  const available = new Set<string>();
  for (const s of allSecrets) {
    if (s.repoOwner === env.repoOwner && s.repoName === env.repoName) {
      available.add(s.key);
      continue;
    }
    if (!s.repoOwner && s.scopeType === "org") {
      let excluded: string[] = [];
      if (s.excludedRepos) {
        try {
          excluded = parseExcludedRepos(s.excludedRepos);
        } catch {
          excluded = [];
        }
      }
      if (!excluded.includes(slug)) available.add(s.key);
    }
  }
  const required = env.requiredSecrets ?? [];
  const dispatch = {
    run_id: run.id,
    tenant_id: ctx.organizationId,
    repo_owner: env.repoOwner,
    repo_name: env.repoName,
    branch: body.branch ?? null,
    base_image: env.baseImage,
    package_manager: env.packageManager,
    install_commands: env.installCommands ?? [],
    setup_commands: env.setupCommands ?? [],
    test_commands: env.testCommands ?? [],
    lint_commands: env.lintCommands ?? [],
    build_commands: env.buildCommands ?? [],
    required_secrets: required,
    present_secrets: required.filter((k) => available.has(k)),
    missing_secrets: required.filter((k) => !available.has(k)),
    callback_url: new URL(c.req.url).origin + "/internal/environment-validation-callback",
  };

  const failDispatch = async (reason: string) => {
    await withPgDb(conn, (pg) =>
      createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).failRun(ctx, run.id, "error", reason),
    );
  };

  try {
    const token = await generateModalToken(c.env.MODAL_API_SECRET);
    const res = await fetch(modalEndpointUrl(c.env.MODAL_API_URL, "api_validate_environment"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: token },
      body: JSON.stringify(dispatch),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      await failDispatch(`dispatch ${res.status}: ${text.slice(0, 200)}`);
      return c.json({ runId: run.id, error: "validation dispatch failed" }, 502);
    }
    const data = (await res.json().catch(() => ({}))) as { sandbox_id?: string };
    if (data.sandbox_id) {
      await withPgDb(conn, (pg) =>
        createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).setSandbox(ctx, run.id, data.sandbox_id!),
      );
    }
    return c.json({ runId: run.id, status: "running" }, 202);
  } catch (e) {
    await failDispatch(e instanceof Error ? e.message : String(e));
    return c.json({ runId: run.id, error: "validation dispatch failed" }, 502);
  }
});

app.get("/api/environments/:id/runs", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "read");
  if (roleError) return roleError;
  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const runs = await withPgDb(conn, (pg) =>
    createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).listRuns(ctx, c.req.param("id")),
  );
  return c.json(runs);
});

app.get("/api/environments/:id/runs/:runId", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("environments:read")(c);
  if (scopeError) return scopeError;
  const roleError = await requireCapability(c, "environment", "read");
  if (roleError) return roleError;
  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
  const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
  const result = await withPgDb(conn, async (pg) => {
    const setupRepo = createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg));
    const run = await setupRepo.getRun(ctx, c.req.param("runId"));
    if (!run) return null;
    const events = await setupRepo.getEvents(ctx, c.req.param("runId"));
    return { run, events };
  });
  if (!result) return c.json({ error: "Run not found" }, 404);
  return c.json(result);
});

// Internal Modal → worker callback that finalizes a validation run. Authenticated
// by the shared Modal HMAC (no user session). The tenant comes from the signed
// payload and is re-scoped on every write, so a wrong tenant → run-not-found.
app.post("/internal/environment-validation-callback", async (c) => {
  if (!c.env.MODAL_API_SECRET) return c.json({ error: "not configured" }, 503);
  const ok = await verifyModalToken(c.env.MODAL_API_SECRET, c.req.header("Authorization"));
  if (!ok) return c.json({ error: "unauthorized" }, 401);

  const conn = c.env.HYPERDRIVE?.connectionString;
  if (!conn) return c.json({ error: "Environment store unavailable" }, 503);

  let body: {
    run_id?: string;
    tenant_id?: string;
    report?: ValidationReport;
    failure?: { status?: "error" | "timed_out" | "cancelled"; error?: string };
    provider_image_id?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }
  if (!body.run_id || !body.tenant_id) {
    return c.json({ error: "run_id and tenant_id are required" }, 400);
  }
  const ctx = { userId: "system:env-validation", organizationId: body.tenant_id };

  const result = await withPgDb(conn, async (pg) => {
    const setupRepo = createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg));
    if (body.failure) {
      return setupRepo.failRun(ctx, body.run_id!, body.failure.status ?? "error", body.failure.error);
    }
    if (!body.report) return undefined;
    return setupRepo.completeRun(ctx, body.run_id!, body.report, body.provider_image_id);
  });
  if (result === undefined) return c.json({ error: "report or failure required" }, 400);
  if (result === null) return c.json({ error: "run not found" }, 404);
  return c.json({ ok: true, status: result.status, confidenceScore: result.confidenceScore });
});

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

// GET /api/github/setup — GitHub App Setup URL redirect target. Cookie-authed:
// binds the installation to the caller's active org (the source of truth for
// repo entitlement). See docs/design/security-designs/github-entitlement.md.
app.get("/api/github/setup", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  // Setup is a browser redirect completed by a human admin (cookie/Bearer
  // session), not an API-key operation — binding org entitlement must not be
  // reachable by a least-privilege machine key (review SCOPE-1).
  if (c.get("principalKind") === "apiKey") {
    return c.json(
      { error: "GitHub App setup must be completed in a browser session, not via API key." },
      403,
    );
  }

  const installationId = Number(c.req.query("installation_id"));
  if (!Number.isInteger(installationId) || installationId <= 0) {
    return c.json({ error: "installation_id query parameter is required" }, 400);
  }
  if (!c.env.GITHUB_APP_ID || !c.env.GITHUB_APP_PRIVATE_KEY) {
    return c.json({ error: "GitHub App is not configured" }, 500);
  }

  const organizationId = c.get("organizationId");
  const userId = c.get("userId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const creds = { appId: c.env.GITHUB_APP_ID, privateKey: c.env.GITHUB_APP_PRIVATE_KEY };

  // A successful read proves our App owns this installation.
  let meta;
  try {
    meta = await getInstallation(creds, installationId);
  } catch (err) {
    c.get("log").warn("github.setup.lookup_failed", { installation_id: installationId, error: String(err) });
    return c.json({ error: "installation not found or not owned by this app" }, 404);
  }

  // Relink guard: installation already bound to a DIFFERENT org → 409 (do not let
  // one tenant claim another's installation by guessing the numeric id).
  const existing = await db
    .select({ organizationId: githubInstallation.organizationId })
    .from(githubInstallation)
    .where(eq(githubInstallation.installationId, installationId))
    .limit(1);
  if (existing.length > 0 && existing[0].organizationId !== organizationId) {
    try {
      await createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId,
        userId,
        action: AuditActions.INSTALLATION_RELINK_BLOCKED,
        targetType: "github_installation",
        targetId: String(installationId),
      });
    } catch {
      /* audit must not block */
    }
    return c.json({ error: "installation is already linked to another organization" }, 409);
  }

  const suspendedAt = meta.suspended ? new Date() : null;
  if (existing.length > 0) {
    await db
      .update(githubInstallation)
      .set({
        accountLogin: meta.accountLogin,
        accountType: meta.accountType,
        repositorySelection: meta.repositorySelection,
        suspendedAt,
      })
      .where(eq(githubInstallation.installationId, installationId));
  } else {
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId,
      installationId,
      accountLogin: meta.accountLogin,
      accountType: meta.accountType,
      repositorySelection: meta.repositorySelection,
      suspendedAt,
      createdByUserId: userId,
    });
  }

  // Materialize the granted repos for 'selected' installations (idempotent).
  if (meta.repositorySelection === "selected") {
    try {
      const repos = await listInstallationRepositories(creds, installationId);
      for (const r of repos) {
        const ex = await db
          .select({ id: installationRepository.id })
          .from(installationRepository)
          .where(
            and(
              eq(installationRepository.installationId, installationId),
              eq(installationRepository.repoOwner, r.owner),
              eq(installationRepository.repoName, r.name),
            ),
          )
          .limit(1);
        if (ex.length === 0) {
          await db.insert(installationRepository).values({
            id: crypto.randomUUID(),
            installationId,
            repoOwner: r.owner,
            repoName: r.name,
            githubRepoId: r.githubRepoId,
          });
        }
      }
    } catch (err) {
      // Non-fatal: the webhook will sync repos. Don't fail the binding.
      c.get("log").warn("github.setup.repo_materialize_failed", { installation_id: installationId, error: String(err) });
    }
  }

  try {
    await createAuditLogger(db, c.get("correlation")?.trace_id).log({
      organizationId,
      userId,
      action: AuditActions.INSTALLATION_LINKED,
      targetType: "github_installation",
      targetId: String(installationId),
      metadata: JSON.stringify({
        accountLogin: meta.accountLogin,
        repositorySelection: meta.repositorySelection,
      }),
    });
  } catch {
    /* audit must not block */
  }

  return c.redirect(c.env.BETTER_AUTH_URL || "/");
});

// POST /api/webhooks/github — inbound GitHub App webhook. Authenticated by the
// GitHub HMAC over the raw body, NOT by requireAuth. Keeps entitlement fresh.
app.post("/api/webhooks/github", async (c) => {
  const secret = c.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return c.json({ error: "webhook not configured" }, 503);

  const raw = await c.req.raw.clone().arrayBuffer();
  const ok = await verifyGithubSignature(secret, raw, c.req.header("x-hub-signature-256"));
  if (!ok) return c.json({ error: "invalid signature" }, 401);

  // Defense in depth: the delivery must target OUR app.
  const targetId = c.req.header("x-github-hook-installation-target-id");
  if (c.env.GITHUB_APP_ID && targetId && targetId !== c.env.GITHUB_APP_ID) {
    return c.json({ error: "unexpected app target" }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }

  const eventType = c.req.header("x-github-event");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  try {
    const outcome = await handleGithubWebhookEvent(
      db,
      eventType,
      payload as Parameters<typeof handleGithubWebhookEvent>[2],
    );
    c.get("log").info("github.webhook", {
      event: eventType ?? null,
      delivery: c.req.header("x-github-delivery") ?? null,
      outcome,
    });
  } catch (err) {
    // Return 200 anyway: GitHub disables endpoints on repeated non-2xx, and the
    // upsert is idempotent so a manual redelivery is safe.
    c.get("log").error("github.webhook.error", { event: eventType ?? null, error: String(err) });
    return c.json({ ok: false }, 200);
  }
  return c.json({ ok: true }, 200);
});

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
