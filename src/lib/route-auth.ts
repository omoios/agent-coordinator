// Shared route-auth primitives, extracted from src/index.ts so both the Hono
// monolith and the migrated Void file-routes (routes/api/runs/*) gate identically.
// `requireAuth`/`requireCapability` take a plain Hono Context — Void's
// defineHandler hands the same Context, so the gates transfer unchanged.
import type { Context } from "hono";
import { and, eq } from "drizzle-orm";
import { createAuth } from "./auth";
import { resolveContext } from "./resolve-context";
import { getPgDb } from "../db/pg/pool";
import { member, session as sessionTable, user as userTable } from "../db/pg/auth-schema";
import { owner as ownerRole, admin as adminRole, member as memberRole } from "./permissions";
import type { Scopes, PrincipalKind } from "./require-scope";
import type { CorrelationContext } from "./correlation";
import type { Logger } from "./logger";

export type Bindings = {
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  RESEND_API_KEY: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  SESSION_DO: DurableObjectNamespace;
  /** Per-org platform-events hub (OrgEventsDO). Optional in some test/deploy envs. */
  ORG_EVENTS?: DurableObjectNamespace;
  ENCRYPTION_KEY: string;
  ALLOW_LOCAL_ORIGIN?: string;
  /** Comma-separated list of origins allowed by the browser-facing CORS layer. */
  ALLOWED_ORIGINS?: string;
  /** Cloudflare Hyperdrive -> Postgres (pg0 locally, Neon in prod). */
  HYPERDRIVE: Hyperdrive;
  /** Modal data-plane base URL + shared HMAC secret — environment validation job. */
  MODAL_API_URL?: string;
  MODAL_API_SECRET?: string;
  /** LiteLLM proxy base URL (local: http://localhost:4000; prod: hosted). */
  LITELLM_BASE_URL?: string;
  /** LiteLLM admin key used to mint run-scoped virtual keys. */
  LITELLM_MASTER_KEY?: string;
  /** "1" → strip raw BYOK provider keys from the sandbox (gateway end-state). */
  LITELLM_STRIP_BYOK?: string;
  // GitHub App — used by the entitlement Setup + webhook routes (Worker-side).
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  /** Hardcoded clone PAT (pre-App path); bypasses the App resolver in doSpawn. */
  GITHUB_CLONE_TOKEN?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  /** Shadow ("log-only") vs hard "enforce" for repo entitlement. Default shadow. */
  ENTITLEMENT_ENFORCE?: string;
  /** "enforce" → boot middleware fails closed on missing required env; else
   *  shadow (log-only). Mirrors ENTITLEMENT_ENFORCE. See src/lib/env-validator.ts. */
  ENV_VALIDATION_ENFORCE?: string;
  /** Autumn (Stripe-proxy) billing secret. Optional — when unset the Autumn
   *  Better Auth plugin is not registered (billing endpoints off). */
  AUTUMN_SECRET_KEY?: string;
  /** Billing feature flag. "1" = on. Anything else (incl. unset) keeps the
   *  Autumn billing plugin OFF even if AUTUMN_SECRET_KEY is present. */
  BILLING_ENABLED?: string;
};

export type Variables = {
  userId: string;
  organizationId: string;
  // The active team for the request. Populated by requireAuth from the auth
  // session's activeTeamId (wired at both the Bearer fast-path and the
  // full-session resolveContext call sites); null when the principal has no
  // active team. Flows into team-scoped secret resolution. A stale/revoked
  // activeTeamId fail-closes (403) on the full-session path. See
  // docs/design/secrets-and-environments.
  teamId?: string | null;
  correlation: CorrelationContext;
  log: Logger;
  // Set by requireAuth: the principal kind and (for api-key principals) the
  // verified scopes. requireScope() reads these. null scopes = grandfathered.
  principalKind: PrincipalKind;
  scopes: Scopes;
  // The verified api-key id when the principal is an api-key, else null. Threaded
  // into the run record so cost/attribution resolves to the key, not just the org.
  // Also the lookup key for the key's policy (api_key_policy in Postgres), loaded
  // lazily at the spawn gate — see enforceKeyPolicy in the session-create handler.
  apiKeyId: string | null;
};

export type RouteContext = Context<{ Bindings: Bindings; Variables: Variables }>;

export async function requireAuth(c: RouteContext): Promise<Response | undefined> {
  // One Better Auth instance per request — reused by the api-key, Bearer-revocation,
  // and cookie/session paths below. Constructing it reinitializes the whole plugin
  // set, so it must NOT be rebuilt per auth attempt (previously done twice).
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

  // Try API key first (x-api-key header). API keys carry a referenceId (userId)
  // and optional metadata.organizationId so service callers can target a specific org.
  const apiKeyHeader = c.req.header("x-api-key");
  if (apiKeyHeader) {
    try {
      const verify = (auth.api as unknown as {
        verifyApiKey(p: { body: { key: string } }): Promise<{
          valid: boolean;
          error: { code: string; message?: string } | null;
          key: {
            id: string;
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
        let resolvedOrgId: string | undefined = orgIdFromKey;
        if (resolvedOrgId) {
          const m = await db.query.member.findFirst({
            where: and(eq(member.userId, userId), eq(member.organizationId, resolvedOrgId)),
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
          resolvedOrgId = fallback.organizationId;
        }
        // Verified key scopes (null/absent → grandfathered full access).
        let scopes: Scopes = null;
        if (result.key.permissions) {
          scopes =
            typeof result.key.permissions === "string"
              ? (JSON.parse(result.key.permissions) as Record<string, string[]>)
              : result.key.permissions;
        }
        c.set("userId", userId);
        c.set("organizationId", resolvedOrgId);
        c.set("principalKind", "apiKey");
        c.set("scopes", scopes);
        c.set("apiKeyId", result.key.id);
        // Key restrictions/limits are NOT read here — they live in Postgres
        // (api_key_policy) and are loaded lazily at the spawn gate, only when a
        // run actually targets a repo/environment. Keeps this per-request path
        // free of a PG round-trip.
        return;
      }
    } catch (e) {
      // verifyApiKey threw — a transient infra error (PG pool exhaustion, D1
      // timeout) must NOT silently downgrade to a weaker credential path. Fail
      // closed with 503 so the caller retries, and log the error NAME only
      // (never the key material). This closes the privilege-downgrade hole where
      // a request carrying BOTH an x-api-key and a Bearer/cookie could succeed
      // as the weaker principal when the api-key path errored.
      const msg = e instanceof Error ? e.message : String(e);
      c.get("log")?.error("auth.apiKey.error", { error: msg });
      return c.json(
        { error: "Authentication service unavailable. Retry your request." },
        503,
      );
    }
  }

  // Bearer fast-path (CLI / service callers presenting `Authorization: Bearer`).
  // The Better Auth `bearer` plugin is NOT registered, so auth.api.getSession()
  // only reads the session cookie and would return null for a Bearer-token-only
  // request — hence the raw `session.token` lookup here.
  //
  // Revocation safety: Better Auth's revoke-session/sign-out DELETE the session
  // row (internalAdapter.deleteSession), so a revoked token's row no longer
  // exists and findFirst returns null — a revoked session cannot ride the TTL.
  // We additionally LEFT-JOIN the user to reject a BANNED account whose session
  // row still exists (ban does not delete sessions), closing the
  // account-disabled hole the bare token lookup left open.
  const authorization = c.req.header("Authorization");
  if (authorization?.startsWith("Bearer ")) {
    try {
      const tokenValue = authorization.slice(7);
      const db = getPgDb(c.env.HYPERDRIVE.connectionString);
      const rows = await db
        .select({
          userId: sessionTable.userId,
          expiresAt: sessionTable.expiresAt,
          activeOrganizationId: sessionTable.activeOrganizationId,
          activeTeamId: sessionTable.activeTeamId,
          banned: userTable.banned,
          banExpires: userTable.banExpires,
        })
        .from(sessionTable)
        .leftJoin(userTable, eq(sessionTable.userId, userTable.id))
        .where(eq(sessionTable.token, tokenValue))
        .limit(1);
      const sessionRow = rows[0];
      const now = new Date();
      const isBanned =
        !!sessionRow?.banned && (!sessionRow.banExpires || sessionRow.banExpires > now);
      if (sessionRow && sessionRow.expiresAt > now && !isBanned) {
        try {
          const ctx = await resolveContext(
            c.env,
            sessionRow.userId,
            sessionRow.activeOrganizationId,
            sessionRow.activeTeamId,
          );
          c.set("userId", ctx.userId);
          c.set("organizationId", ctx.organizationId);
          c.set("teamId", ctx.teamId ?? null);
          c.set("principalKind", "user");
          c.set("scopes", null);
          c.set("apiKeyId", null);
          return;
        } catch { /* fall through to full auth */ }
      }
    } catch {
      // Token lookup failed — fall through to full auth
    }
  }

  // Cookie / full-session path. The Bearer fast-path above already fully handles
  // `Authorization: Bearer` tokens (revocation + ban checked), so we do NOT
  // re-add a raw token fallback here — doing so would re-open the ban bypass the
  // fast-path closes. getSession() reads the session cookie; a Bearer-only
  // request that fell through here has already failed the fast-path and is
  // rejected as Unauthorized.
  type AuthSessionData = {
    user: { id: string };
    session: Record<string, unknown>;
  };
  const authSession: AuthSessionData | null = await auth.api.getSession({
    headers: c.req.raw.headers,
  });
  if (!authSession) return c.json({ error: "Unauthorized" }, 401);

  try {
    const ctx = await resolveContext(
      c.env,
      authSession.user.id,
      (authSession.session as { activeOrganizationId?: string | null }).activeOrganizationId,
      (authSession.session as { activeTeamId?: string | null }).activeTeamId,
    );
    c.set("userId", ctx.userId);
    c.set("organizationId", ctx.organizationId);
    c.set("teamId", ctx.teamId ?? null);
    c.set("principalKind", "user");
    c.set("scopes", null);
    c.set("apiKeyId", null);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    c.get("log")?.error("auth.resolve.error", { error: msg });
    return c.json(
      { error: "Organization context invalid. Membership may have been revoked." },
      403,
    );
  }
}

// Capability gate derived from the RBAC roles in lib/permissions.ts (single source
// of truth). Runs AFTER requireAuth. Fails closed: no membership, unknown role, or a
// role whose grant lacks `resource:action` => 403. Mirrors Better Auth role.authorize
// (target-architecture.md §3.3) rather than a hardcoded per-route role list.
export const ROLE_STATEMENTS: Record<string, Record<string, readonly string[]>> = {
  owner: ownerRole.statements,
  admin: adminRole.statements,
  member: memberRole.statements,
};

export async function requireCapability(
  c: RouteContext,
  resource: string,
  action: string,
): Promise<Response | undefined> {
  const organizationId = c.get("organizationId");
  const userId = c.get("userId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const membership = await db.query.member.findFirst({
    where: and(eq(member.organizationId, organizationId), eq(member.userId, userId)),
  });
  const grants = membership ? ROLE_STATEMENTS[membership.role] : undefined;
  if (!grants || !grants[resource]?.includes(action)) {
    return c.json({ error: "insufficient_role", required: `${resource}:${action}` }, 403);
  }
  return undefined;
}

/** The caller's resolved org-role statement map (or undefined if no membership).
 *  Used to bound a human's minted-key scope by their role. */
export async function callerRoleGrants(
  c: RouteContext,
): Promise<Record<string, readonly string[]> | undefined> {
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const membership = await db.query.member.findFirst({
    where: and(eq(member.organizationId, c.get("organizationId")), eq(member.userId, c.get("userId"))),
  });
  return membership ? ROLE_STATEMENTS[membership.role] : undefined;
}
