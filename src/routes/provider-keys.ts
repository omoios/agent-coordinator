/**
 * Provider-keys domain router (extracted from the index.ts monolith — slice W1).
 *
 * GET  /api/provider-keys — list configured provider keys (metadata only).
 * POST /api/provider-keys — store a provider key under its conventional env-var name.
 *
 * The secret VALUES are never read, returned, or logged. Behavior is byte-identical
 * to the inlined routes; global tracing + CORS still wrap these via app.route().
 */
import { Hono } from "hono";
import { requireAuth, requireCapability, type Bindings, type Variables } from "../lib/route-auth";
import { requireScope } from "../lib/require-scope";
import { getPgDb } from "../db/pg/pool";
import { createSecretRepo } from "../lib/secret-repo";
import { createAuditLogger, AuditActions } from "../lib/audit";
import { PROVIDER_KEY_NAMES, KEY_NAME_TO_PROVIDER } from "../lib/provider-key-names";

export function createProviderKeysRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  // GET /api/provider-keys — list configured provider keys (metadata only: which
  // providers have a key + when it was created). The secret VALUES are never read
  // or returned. lastFour is omitted: we never decrypt the key here.
  router.get("/api/provider-keys", async (c) => {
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
  router.post("/api/provider-keys", async (c) => {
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

  return router;
}
