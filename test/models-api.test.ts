import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { providerUsage } from "../src/db/pg/app-schema";
import { signupPrincipal, withTestDb, resetSchema } from "./helpers/auth";

/**
 * Models & provider-keys API — gap model-provider-api.
 *
 * Contract:
 *  - GET  /api/models        -> { models: { id, provider }[] }  (provider = id.split("/")[0]; bare -> "unknown")
 *  - GET  /api/provider-keys -> { providerKeys: { provider, createdAt }[] }
 *  - POST /api/provider-keys { provider, apiKey } -> { ok: true }  (stored via tenant_secret; value never logged)
 *  - GET  /api/models/defaults        -> { defaultModel: string | null }
 *  - PUT  /api/models/defaults { defaultModel } -> { ok: true }
 *
 * All endpoints require auth + scope to the resolveContext() org.
 */
let cookie: string;
let orgId: string;

function get(path: string): Promise<Response> {
  return SELF.fetch(`http://localhost${path}`, { headers: { Cookie: cookie } });
}
function send(method: string, path: string, body: unknown): Promise<Response> {
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  });
}

describe("models & provider-keys API", () => {
  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal("models");
    cookie = principal.cookie;
    orgId = principal.orgId;
  });

  it("GET /api/models requires auth (401 without credential)", async () => {
    const res = await SELF.fetch("http://localhost/api/models");
    expect(res.status).toBe(401);
  });

  it("GET /api/models derives provider from id.split('/')[0]; bare id -> 'unknown'", async () => {
    // Seed two usage rows for THIS org: one provider-prefixed model, one bare.
    await withTestDb((db) =>
      db.insert(providerUsage).values([
        {
          id: crypto.randomUUID(),
          organizationId: orgId,
          provider: "ignored-stored-value",
          model: "openai/gpt-5.5",
          amount: 0.01,
        },
        {
          id: crypto.randomUUID(),
          organizationId: orgId,
          provider: "ignored-stored-value",
          model: "bare-model-no-slash",
          amount: 0.02,
        },
      ]),
    );

    const res = await get("/api/models");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { models: { id: string; provider: string }[] };
    const byId = Object.fromEntries(body.models.map((m) => [m.id, m.provider]));
    expect(byId["openai/gpt-5.5"]).toBe("openai");
    // A bare model id (no "/") maps to "unknown" — NEVER a guessed provider.
    expect(byId["bare-model-no-slash"]).toBe("unknown");
    // Provider neutrality: nothing is silently labeled "anthropic".
    expect(body.models.every((m) => m.provider !== "anthropic")).toBe(true);
  });

  it("GET /api/models scopes to the caller's org (no cross-tenant leak)", async () => {
    // A different org's usage rows must not appear for this caller.
    const other = await signupPrincipal("models-other");
    await withTestDb((db) =>
      db.insert(providerUsage).values({
        id: crypto.randomUUID(),
        organizationId: other.orgId,
        provider: "x",
        model: "secret-provider/leak-model",
        amount: 9.99,
      }),
    );
    const res = await get("/api/models");
    const body = (await res.json()) as { models: { id: string }[] };
    expect(body.models.some((m) => m.id === "secret-provider/leak-model")).toBe(false);
  });

  it("provider-keys: list is empty before any create, then reflects a created key", async () => {
    const before = await get("/api/provider-keys");
    expect(before.status).toBe(200);
    const beforeBody = (await before.json()) as {
      providerKeys: { provider: string; createdAt: string }[];
    };
    expect(beforeBody.providerKeys.some((k) => k.provider === "openai")).toBe(false);

    const created = await send("POST", "/api/provider-keys", {
      provider: "openai",
      apiKey: "sk-test-secret-value-do-not-log",
    });
    expect(created.status).toBe(200);
    expect((await created.json()) as { ok: boolean }).toEqual({ ok: true });

    const after = await get("/api/provider-keys");
    const afterBody = (await after.json()) as {
      providerKeys: { provider: string; createdAt: string }[];
    };
    const openaiKey = afterBody.providerKeys.find((k) => k.provider === "openai");
    expect(openaiKey).toBeTruthy();
    expect(typeof openaiKey!.createdAt).toBe("string");
    // The raw key value must NEVER be returned by the list endpoint.
    expect(JSON.stringify(afterBody)).not.toContain("sk-test-secret-value-do-not-log");
  });

  it("POST /api/provider-keys rejects an unknown provider (400, no fallback)", async () => {
    const res = await send("POST", "/api/provider-keys", {
      provider: "not-a-real-provider",
      apiKey: "whatever",
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/provider-keys validates required fields", async () => {
    expect((await send("POST", "/api/provider-keys", { provider: "openai" })).status).toBe(400);
    expect((await send("POST", "/api/provider-keys", { apiKey: "x" })).status).toBe(400);
  });

  it("model defaults round-trip: null before set, then the persisted value", async () => {
    const before = await get("/api/models/defaults");
    expect(before.status).toBe(200);
    expect((await before.json()) as { defaultModel: string | null }).toEqual({
      defaultModel: null,
    });

    const put = await send("PUT", "/api/models/defaults", { defaultModel: "openai/gpt-5.5" });
    expect(put.status).toBe(200);
    expect((await put.json()) as { ok: boolean }).toEqual({ ok: true });

    const after = await get("/api/models/defaults");
    expect((await after.json()) as { defaultModel: string | null }).toEqual({
      defaultModel: "openai/gpt-5.5",
    });
  });

  it("PUT /api/models/defaults rejects a missing/blank defaultModel (400)", async () => {
    expect((await send("PUT", "/api/models/defaults", {})).status).toBe(400);
    expect((await send("PUT", "/api/models/defaults", { defaultModel: "   " })).status).toBe(400);
  });
});
