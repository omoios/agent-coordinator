import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { signupPrincipal, withTestDb, resetSchema } from "./helpers/auth";
import { apikey } from "../src/db/pg/auth-schema";

/**
 * API-key least-privilege scopes. Scoped keys can only be minted via the server
 * route /api/me/api-key (the Better Auth client route can't set permissions).
 */
let cookie: string;

async function mint(opts: { scopes?: string[]; expiresIn?: number | null; name?: string } = {}) {
  const res = await SELF.fetch("http://localhost/api/me/api-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(opts),
  });
  return res;
}

async function withKey(method: string, path: string, key: string, body?: object) {
  const headers: Record<string, string> = { "x-api-key": key };
  if (body) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe("API-key scopes", () => {
  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal("scope");
    cookie = principal.cookie;
  });

  it("allows a route covered by the key's scope", async () => {
    const m = await mint({ scopes: ["sessions:read"] });
    expect(m.status).toBe(200);
    const { key } = (await m.json()) as { key: string };
    const res = await withKey("GET", "/api/sessions", key);
    expect(res.status).toBe(200);
  });

  it("denies a route the key's scope does not cover (403 insufficient_scope)", async () => {
    const m = await mint({ scopes: ["sessions:read"] });
    const { key } = (await m.json()) as { key: string };
    const res = await withKey("POST", "/api/sessions", key, { title: "nope" });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; required: string[] };
    expect(body.error).toBe("insufficient_scope");
    expect(body.required).toContain("sessions:write");
  });

  it("default-scope mint covers sessions but not secrets/audit", async () => {
    const m = await mint(); // no scopes → least-privilege default
    expect(m.status).toBe(200);
    const { key, scopes } = (await m.json()) as { key: string; scopes: string[] };
    expect(scopes).toContain("sessions:write");
    expect(scopes).not.toContain("secrets:read");

    expect((await withKey("POST", "/api/sessions", key, { title: "ok" })).status).toBe(201);
    expect((await withKey("GET", "/api/secrets", key)).status).toBe(403);
    expect((await withKey("GET", "/api/audit", key)).status).toBe(403);
  });

  it("bootstrap mint (name 'chat-spa') grants the full app-working set", async () => {
    const m = await mint({ name: "chat-spa" }); // bootstrap name, no explicit scopes
    expect(m.status).toBe(200);
    const { key, scopes } = (await m.json()) as { key: string; scopes: string[] };
    // Broad: secrets + audit + key-minting + environments — NOT the narrow default.
    expect(scopes).toContain("secrets:read");
    expect(scopes).toContain("secrets:write");
    expect(scopes).toContain("audit:read");
    expect(scopes).toContain("keys:mint");
    expect(scopes).toContain("environments:write");
    // Functionally reaches the Settings routes the default key is denied (see above).
    expect((await withKey("GET", "/api/secrets", key)).status).toBe(200);
    expect((await withKey("GET", "/api/audit", key)).status).toBe(200);
  });

  it("explicit scopes override the bootstrap name (no silent broadening)", async () => {
    const m = await mint({ name: "chat-spa", scopes: ["sessions:read"] });
    expect(m.status).toBe(200);
    const { scopes } = (await m.json()) as { scopes: string[] };
    expect(scopes).toEqual(["sessions:read"]);
  });

  it("rejects an unknown scope with 400", async () => {
    const res = await mint({ scopes: ["sessions:delete_everything"] });
    expect(res.status).toBe(400);
  });

  // Grandfathering (permissions == null → full access) is proven end-to-end by
  // test/route.test.ts: every api-key test there mints via the Better Auth client
  // route /api/auth/api-key/create (which cannot set permissions → null), and
  // those keys successfully hit scoped routes (GET /api/me, POST /api/sessions,
  // the full consumer flow). The pure-logic guarantee is pinned in
  // test/require-scope.test.ts (hasScopes(null) === true). We don't re-mint via
  // the client route here because it is session-finicky in isolation.

  it("defaults to a ~90-day expiry", async () => {
    const m = await mint({ scopes: ["sessions:read"] });
    const { id } = (await m.json()) as { id: string };
    const rows = await withTestDb((db) =>
      db.select({ expiresAt: apikey.expiresAt }).from(apikey).where(eq(apikey.id, id)).limit(1),
    );
    const expiresAt = rows[0]?.expiresAt;
    expect(expiresAt).not.toBeNull();
    const days = (expiresAt!.getTime() - Date.now()) / (24 * 3600 * 1000);
    expect(days).toBeGreaterThan(80);
    expect(days).toBeLessThan(100);
  });

  it("rejects an over-max expiry with 400 (not 500)", async () => {
    const res = await mint({ expiresIn: 400 * 24 * 3600 });
    expect(res.status).toBe(400);
  });

  it("treats expiresIn:0 as the 90d default, not never-expire (SCOPE-2)", async () => {
    const m = await mint({ expiresIn: 0 });
    expect(m.status).toBe(200);
    const { id } = (await m.json()) as { id: string };
    const rows = await withTestDb((db) =>
      db.select({ expiresAt: apikey.expiresAt }).from(apikey).where(eq(apikey.id, id)).limit(1),
    );
    const expiresAt = rows[0]?.expiresAt;
    expect(expiresAt).not.toBeNull();
    const days = (expiresAt!.getTime() - Date.now()) / (24 * 3600 * 1000);
    expect(days).toBeGreaterThan(80);
    expect(days).toBeLessThan(100);
  });

  it("rejects api-key principals on GET /api/github/setup (SCOPE-1)", async () => {
    const m = await mint(); // default-scope key (no keys:mint, but any key is rejected here)
    const { key } = (await m.json()) as { key: string };
    const res = await withKey("GET", "/api/github/setup?installation_id=12345", key);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/browser session/i);
  });
});
