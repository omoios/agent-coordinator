import { describe, it, expect, beforeAll } from "vitest";
import { env as cfEnv } from "cloudflare:test";
import { withPgDb } from "../../src/db/pg/client";
import { sql } from "drizzle-orm";
import {
  resetSchema,
  signupPrincipal,
  authFetch,
  keyFetch,
  mintApiKey,
  waitForAudit,
  addOrgMembership,
  sessionTokenFor,
  setActiveOrg,
  type Principal,
} from "../helpers/auth";

/** True when Hyperdrive-backed Postgres (pg0) answers `select 1`. /api/runs needs
 *  it; CI has no Postgres service, so any /api/runs assertion must skip when it's
 *  down (mirrors test/runs-api.test.ts) — otherwise the regression net goes RED
 *  for infra reasons, not code, and "run 100%" stops being portable. */
async function isPgUp(): Promise<boolean> {
  const conn = (cfEnv as unknown as { HYPERDRIVE?: { connectionString?: string } }).HYPERDRIVE
    ?.connectionString;
  if (!conn) return false;
  try {
    await withPgDb(conn, (db) => db.execute(sql`select 1`));
    return true;
  } catch {
    return false;
  }
}

/**
 * Whole-project integration regression net. This is the cross-cutting layer that
 * single-feature test files don't provide: it walks the core tenant flows end to
 * end and guards the invariants that MUST survive any feature work —
 *   1. an owner's happy path across sessions/secrets/environments/runs,
 *   2. API-key scope enforcement (out-of-scope is denied; in-scope is allowed),
 *   3. cross-tenant isolation,
 *   4. the audit trail firing on mutations.
 *
 * It intentionally avoids asserting the exact RBAC role matrix (which is actively
 * evolving) — that belongs in teams-rbac.test.ts / route.test.ts. The point here
 * is to catch the class of cross-agent breakage that slips between feature suites.
 */

describe("Platform regression — owner happy path (sessions → secrets → environments → runs)", () => {
  let p: Principal;
  let pgUp = false;
  beforeAll(async () => {
    await resetSchema();
    p = await signupPrincipal("reg-happy"); // signup makes the user owner of their personal org
    pgUp = await isPgUp();
  });

  let sessionId: string;

  it("creates a session in the resolved org", async () => {
    const res = await authFetch("POST", "/api/sessions", p.cookie, { title: "regression-session" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; organizationId: string };
    expect(body.organizationId).toBe(p.orgId);
    sessionId = body.id;
  });

  it("lists that session back", async () => {
    const res = await authFetch("GET", "/api/sessions", p.cookie);
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ id: string }>;
    expect(list.some((s) => s.id === sessionId)).toBe(true);
  });

  it("writes an org-scoped secret (200)", async () => {
    const res = await authFetch("PUT", "/api/secrets/REGRESSION_DB_URL", p.cookie, { value: "postgres://x" });
    expect(res.status).toBe(200);
  });

  it("creates an environment profile and audits it", async () => {
    const res = await authFetch("POST", "/api/environments", p.cookie, {
      repoOwner: "acme",
      repoName: "regression",
      name: "reg-env",
    });
    expect(res.status).toBe(201);
    const env = (await res.json()) as { id: string };
    expect(await waitForAudit("environment.created", env.id)).toBe(true);
  });

  it("owner can read the runs surface (200)", async (ctx) => {
    // /api/runs reads Postgres (Hyperdrive). CI has no pg service, so skip when
    // pg0 is down rather than fail the regression net for infra reasons.
    if (!pgUp) return ctx.skip();
    const res = await authFetch("GET", "/api/runs", p.cookie);
    expect(res.status).toBe(200);
  });
});

describe("Platform regression — API-key scope enforcement", () => {
  let p: Principal;
  beforeAll(async () => {
    await resetSchema();
    p = await signupPrincipal("reg-scope");
  });

  it("a key scoped to sessions:read is denied on /api/environments (403 insufficient_scope)", async () => {
    const key = await mintApiKey(p.cookie, ["sessions:read"]);
    const res = await keyFetch("GET", "/api/environments", key);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("insufficient_scope");
  });

  it("the same key IS allowed on its in-scope route /api/sessions (200)", async () => {
    const key = await mintApiKey(p.cookie, ["sessions:read"]);
    const res = await keyFetch("GET", "/api/sessions", key);
    expect(res.status).toBe(200);
  });

  it("a key scoped to environments:read is allowed on /api/environments (200)", async () => {
    const key = await mintApiKey(p.cookie, ["environments:read"]);
    const res = await keyFetch("GET", "/api/environments", key);
    expect(res.status).toBe(200);
  });
});

describe("Platform regression — cross-tenant isolation", () => {
  let a: Principal;
  let b: Principal;
  let envId: string;

  beforeAll(async () => {
    await resetSchema();
    a = await signupPrincipal("reg-iso-a");
    b = await signupPrincipal("reg-iso-b");
    const res = await authFetch("POST", "/api/environments", a.cookie, {
      repoOwner: "acme",
      repoName: "iso",
      name: "iso-env",
    });
    expect(res.status).toBe(201);
    envId = ((await res.json()) as { id: string }).id;
  });

  it("org B cannot GET org A's environment (404)", async () => {
    const res = await authFetch("GET", `/api/environments/${envId}`, b.cookie);
    expect(res.status).toBe(404);
  });

  it("org B's environment list excludes org A's profile", async () => {
    const res = await authFetch("GET", "/api/environments", b.cookie);
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ id: string }>;
    expect(list.some((e) => e.id === envId)).toBe(false);
  });

  it("org A still sees its own environment (control)", async () => {
    const res = await authFetch("GET", `/api/environments/${envId}`, a.cookie);
    expect(res.status).toBe(200);
  });
});

describe("Platform regression — cross-tenant SESSION isolation (body, not just status)", () => {
  // The env block above checks isolation by BODY; sessions were only checked by
  // status elsewhere. Assert the body so a leak that still returns 200 is caught.
  let a: Principal;
  let b: Principal;
  let aSessionId: string;

  beforeAll(async () => {
    await resetSchema();
    a = await signupPrincipal("reg-sess-a");
    b = await signupPrincipal("reg-sess-b");
    const res = await authFetch("POST", "/api/sessions", a.cookie, { title: "a-only" });
    expect(res.status).toBe(201);
    aSessionId = ((await res.json()) as { id: string }).id;
  });

  it("org B's session list does NOT contain org A's session", async () => {
    const res = await authFetch("GET", "/api/sessions", b.cookie);
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ id: string }>;
    expect(list.some((s) => s.id === aSessionId)).toBe(false);
  });

  it("org B cannot GET org A's session by id (no cross-tenant read)", async () => {
    const res = await authFetch("GET", `/api/sessions/${aSessionId}`, b.cookie);
    expect([403, 404]).toContain(res.status);
  });

  it("org A still sees its own session (control)", async () => {
    const res = await authFetch("GET", `/api/sessions/${aSessionId}`, a.cookie);
    expect(res.status).toBe(200);
  });
});

describe("Platform regression — member RBAC in a switched active org", () => {
  // The exact chaos-day regression: a MEMBER (not owner) of a SWITCHED active org
  // must still be able to create a session. route.test.ts pins this too, but the
  // regression net is the cross-agent tripwire — prove it here so a future
  // quarantine of route.test.ts can't silently drop the guard.
  let p: Principal;
  let secondOrgId: string;

  beforeAll(async () => {
    await resetSchema();
    p = await signupPrincipal("reg-member-switch"); // owner of personal org
    secondOrgId = await addOrgMembership(p.userId, "member", { name: "Member Org" });
    const token = await sessionTokenFor(p.userId, /* activeOrgIsNull */ true);
    await setActiveOrg(token, secondOrgId);
  });

  it("a MEMBER of the switched active org can POST /api/sessions (201)", async () => {
    const res = await authFetch("POST", "/api/sessions", p.cookie, { title: "member-switched-session" });
    expect(res.status).toBe(201); // RED if requireCapability 403s a member in the active org
    const body = (await res.json()) as { organizationId: string };
    expect(body.organizationId).toBe(secondOrgId); // ran as the switched org, not personal
  });
});
