/**
 * Me domain router (extracted from the index.ts monolith — slice W4).
 *
 * GET    /api/me                             — authenticated principal info.
 * POST   /api/me/api-key                     — mint a long-lived api-key.
 * GET    /api/me/github                      — GitHub account link status + org install.
 * GET    /api/me/github/installations        — org-level GitHub App installations.
 * GET    /api/me/github/token                — decrypted GitHub OAuth token (human only).
 * GET    /api/me/github/repos                — signed-in user's GitHub repos (human only).
 * POST   /api/me/github/repos                — create a repo for signed-in user (human only).
 *
 * Behavior is byte-identical to the inlined routes. The helpers buildAuth /
 * resolveGithubToken are module-private here instead of file-private in index.ts.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { eq, and } from "drizzle-orm";
import { createAuth } from "../lib/auth";
import { createAuditLogger, AuditActions } from "../lib/audit";
import { withPgDb } from "../db/pg/client";
import { getPgDb } from "../db/pg/pool";
import { account, apikey } from "../db/pg/auth-schema";
import { listUserRepos, createUserRepo, GithubApiError } from "../lib/github-user";
import { listOrgInstallations } from "../lib/installation-repos";
import { listInstallationRepositories } from "../lib/github-app-client";
import {
  requireAuth,
  requireCapability,
  callerRoleGrants,
  type Bindings,
  type Variables,
} from "../lib/route-auth";
import {
  requireScope,
  isKnownScope,
  scopesToPermissions,
  DEFAULT_SCOPES,
  APP_BOOTSTRAP_KEY_NAME,
  APP_BOOTSTRAP_SCOPES,
  hasScopes,
  scopeGrantableByRole,
} from "../lib/require-scope";
import {
  validateSelfMintRestrictions,
  normalizeRestrictions,
  normalizeLimits,
} from "../lib/api-key-restrictions";
import { createApiKeyPolicyRepo } from "../lib/api-key-policy-repo";

// ── Helpers (moved verbatim from index.ts) ──────────────────────────────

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

// ── Router ──────────────────────────────────────────────────────────────

export function createMeRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  router.get("/api/me", async (c) => {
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
  router.post("/api/me/api-key", async (c) => {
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

    // Resolve the requested scope set. The SPA's bootstrap key (APP_BOOTSTRAP_KEY_NAME,
    // minted without explicit scopes) gets the full app-working set so a fresh login
    // drives every Settings page out of the box; every OTHER self-minted key defaults
    // to least-privilege (run create/manage/stream — NOT secrets/audit/keys). Either
    // way the set is validated against the taxonomy and bounded by the minter's role
    // below, so this grants nothing the minter could not request explicitly.
    let requestedScopes: string[] =
      body.scopes ??
      (body.name === APP_BOOTSTRAP_KEY_NAME ? APP_BOOTSTRAP_SCOPES : DEFAULT_SCOPES);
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

  // GET /api/me/github — is a GitHub account linked? Never returns the token.
  router.get("/api/me/github", async (c) => {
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
  // repositories they grant. Org-scoped (caller's resolved organizationId).
  //
  // Repos are read from the control-plane's own tables (materialized at install
  // time + kept fresh by the webhook). For `repository_selection = "all"`
  // installations the Setup flow never enumerates repos (the table is empty), so
  // we fill them in LIVE via the App installation token — no per-user OAuth. The
  // live call is best-effort: a GitHub failure leaves the (empty) materialized
  // set untouched rather than failing the whole request.
  router.get("/api/me/github/installations", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const installations = await listOrgInstallations(db, c.get("organizationId"));
    const creds =
      c.env.GITHUB_APP_ID && c.env.GITHUB_APP_PRIVATE_KEY
        ? { appId: c.env.GITHUB_APP_ID, privateKey: c.env.GITHUB_APP_PRIVATE_KEY }
        : null;
    if (creds) {
      for (const inst of installations) {
        if (inst.repos.length > 0 || inst.suspended) continue;
        try {
          const live = await listInstallationRepositories(creds, inst.installationId);
          inst.repos = live.map((r) => ({
            owner: r.owner,
            name: r.name,
            fullName: `${r.owner}/${r.name}`,
            githubRepoId: r.githubRepoId,
            defaultBranch: r.defaultBranch,
          }));
        } catch (err) {
          c.get("log").warn("me.github.installations.live_list_failed", {
            installation_id: inst.installationId,
            error: String(err),
          });
        }
      }
    }
    return c.json({ installations });
  });

  // GET /api/me/github/token — the decrypted GitHub token, for the owner to
  // confirm it was stored. Human-only: an api-key principal is refused.
  router.get("/api/me/github/token", async (c) => {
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
  router.get("/api/me/github/repos", async (c) => {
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
  router.post("/api/me/github/repos", async (c) => {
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

  return router;
}
