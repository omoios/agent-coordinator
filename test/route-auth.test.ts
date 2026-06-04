import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { session as sessionTable, user as userTable } from "../src/db/pg/auth-schema";
import {
  signupPrincipal,
  sessionTokenFor,
  withTestDb,
  resetSchema,
} from "./helpers/auth";

/**
 * requireAuth (src/lib/route-auth.ts) hardening — gap require-auth-fallthrough.
 *
 * Covers:
 *  - happy paths still authenticate (cookie principal + scoped api-key)
 *  - the Bearer fast-path rejects a REVOKED (deleted) session — a revoked token
 *    cannot ride its expiresAt TTL
 *  - the Bearer fast-path rejects a BANNED user whose session row still exists
 *  - a bogus x-api-key with no other credential fails closed (401, not silent pass)
 *  - a bogus (invalid, non-throwing) x-api-key with a valid cookie still falls
 *    through to the cookie path — invalid != thrown
 *
 * The thrown-error -> 503 branch (verifyApiKey throwing on a transient DB fault)
 * cannot be exercised deterministically through SELF.fetch in this isolate
 * harness (no in-isolate fault injection of the shared PG binding), so it is
 * asserted at the code level via the catch-block contract rather than here.
 */
let cookie: string;
let userId: string;

function bearer(method: string, path: string, token: string): Promise<Response> {
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
}

function withKey(method: string, path: string, key: string): Promise<Response> {
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers: { "x-api-key": key },
  });
}

async function mintKey(scopes: string[]): Promise<string> {
  const res = await SELF.fetch("http://localhost/api/me/api-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ scopes }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { key: string }).key;
}

describe("requireAuth · hardening", () => {
  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal("rauth");
    cookie = principal.cookie;
    userId = principal.userId;
  });

  it("happy path: a valid cookie authenticates (GET /api/me)", async () => {
    const res = await SELF.fetch("http://localhost/api/me", {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string };
    expect(body.userId).toBe(userId);
  });

  it("happy path: a valid scoped api-key authenticates (GET /api/sessions)", async () => {
    const key = await mintKey(["sessions:read"]);
    const res = await withKey("GET", "/api/sessions", key);
    expect(res.status).toBe(200);
  });

  it("Bearer fast-path: a REVOKED (deleted) session token is rejected (401)", async () => {
    // A fresh principal so deleting its session can't affect the shared cookie.
    const victim = await signupPrincipal("rauth-revoke");
    const token = await sessionTokenFor(victim.userId, false);

    // Sanity: the token authenticates while the session row exists.
    const ok = await bearer("GET", "/api/me", token);
    expect(ok.status).toBe(200);

    // Revoke == delete the session row (mirrors Better Auth revokeSession).
    await withTestDb((db) =>
      db.delete(sessionTable).where(eq(sessionTable.token, token)),
    );

    const res = await bearer("GET", "/api/me", token);
    expect(res.status).toBe(401);
  });

  it("Bearer fast-path: a BANNED user's still-present session is rejected (401)", async () => {
    const victim = await signupPrincipal("rauth-ban");
    const token = await sessionTokenFor(victim.userId, false);

    const ok = await bearer("GET", "/api/me", token);
    expect(ok.status).toBe(200);

    // Ban the user WITHOUT deleting the session row (ban doesn't delete sessions).
    await withTestDb((db) =>
      db
        .update(userTable)
        .set({ banned: true, banExpires: null })
        .where(eq(userTable.id, victim.userId)),
    );

    const res = await bearer("GET", "/api/me", token);
    expect(res.status).toBe(401);
  });

  it("a bogus x-api-key with no other credential fails closed (401)", async () => {
    const res = await withKey("GET", "/api/me", "ac_not_a_real_key_value");
    expect(res.status).toBe(401);
  });

  it("an invalid (non-throwing) x-api-key with a valid cookie falls through to the cookie", async () => {
    // verifyApiKey returns {valid:false} for an unknown key (it does NOT throw),
    // so the request correctly falls through to the cookie principal.
    const res = await SELF.fetch("http://localhost/api/me", {
      headers: { "x-api-key": "ac_definitely_invalid", Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string };
    expect(body.userId).toBe(userId);
  });
});
