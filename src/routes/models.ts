/**
 * Models domain router (extracted from the index.ts monolith — slice W1).
 *
 * GET /api/models           — models the org has actually used (from provider_usage).
 * GET /api/models/defaults  — the org's default model id (reserved tenant secret).
 * PUT /api/models/defaults  — persist the org's default model id.
 *
 * Behavior is byte-identical to the inlined routes; the global tracing + CORS
 * middleware in index.ts still wraps these via app.route().
 */
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { requireAuth, requireCapability, type Bindings, type Variables } from "../lib/route-auth";
import { requireScope } from "../lib/require-scope";
import { getPgDb } from "../db/pg/pool";
import { createSecretRepo } from "../lib/secret-repo";
import { providerUsage } from "../db/pg/app-schema";
import { MODEL_DEFAULT_SECRET_KEY } from "../lib/provider-key-names";

export function createModelsRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  // GET /api/models — the models this org has actually used, derived from the
  // recorded provider_usage rows. provider = id.split("/")[0]; a bare model id
  // (no "/") maps to "unknown" — never a guessed provider. Empty array is fine.
  router.get("/api/models", async (c) => {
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
  router.get("/api/models/defaults", async (c) => {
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
  router.put("/api/models/defaults", async (c) => {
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

  return router;
}
