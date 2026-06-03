import { describe, it, expect, beforeAll } from "vitest";
import { TestKit, type TestUser } from "../helpers/test-client";
import { hasScopes } from "../../src/lib/require-scope";

/**
 * API-key authorization is TWO independent layers — proving each, and their
 * interaction, is what catches the bug where a narrow key silently inherits its
 * owner's broad org role:
 *
 *   Layer 1 — the key's intrinsic scope. Source of truth: verifyApiKey's stored
 *     permissions, AND-checked at the route by requireScope() / the pure hasScopes().
 *   Layer 2 — the OWNER's org role. requireCapability() reads member.role and knows
 *     nothing about how narrowly the key was scoped.
 *
 * "Is the service actually blocking?" is answered over the wire: every request below
 * goes through SELF.fetch — a real HTTP request through the full worker (routing,
 * requireAuth, requireScope, requireCapability), so the STATUS CODE is the signal.
 * And because a bare 403 can also mean origin/CSRF, the assertions read the ERROR
 * CODE (insufficient_scope vs insufficient_role) to prove authorization fired for the
 * right reason. The ladder: 401 = unauthenticated, 403 = authn'd-but-not-authorized.
 */

describe("api-key authz — Layer 1: scope containment (the repo's source of truth)", () => {
  // hasScopes() is the function requireAuth feeds with verifyApiKey's permissions and
  // that requireScope() enforces — the faithful equivalent of a verifyApiKey matrix.
  const matrix: Array<[Record<string, string[]>, string[], boolean]> = [
    [{ sessions: ["read"] }, ["sessions:read"], true],
    [{ sessions: ["read"] }, ["sessions:write"], false],
    [{ sessions: ["read", "write"], environments: ["read"] }, ["sessions:write", "environments:read"], true],
    [{ environments: ["read"] }, ["environments:write"], false],
  ];

  it.each(matrix)("scopes %o cover %o → %s", (scopes, required, expected) => {
    expect(hasScopes(scopes, required)).toBe(expected);
  });

  it("a null-permissions (grandfathered) key is full access", () => {
    expect(hasScopes(null, ["secrets:write"])).toBe(true);
  });
});

describe("api-key authz — Layer 1 over the wire: the 401/403/200 ladder", () => {
  let owner: TestUser;
  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("authz-l1");
  });

  it("invalid credential → 401 (unauthenticated)", async () => {
    const res = await owner.withKey("not-a-real-key").call("GET", "/api/environments");
    expect(res.status).toBe(401);
  });

  it("authenticated but out-of-scope → 403 insufficient_scope (authz fired, not CSRF)", async () => {
    const k = await owner.asKey(["sessions:read"]);
    const res = await k.call<{ error: string }>("GET", "/api/environments");
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_scope");
  });

  it("in-scope → 200", async () => {
    const k = await owner.asKey(["environments:read"]);
    expect((await k.call("GET", "/api/environments")).status).toBe(200);
  });
});

describe("api-key authz — the interaction: key scope ≠ owner's role", () => {
  let owner: TestUser;
  beforeAll(async () => {
    await TestKit.setup();
    // signup makes this user the `owner` of their personal org — a role whose
    // statement INCLUDES session:create. So a sessions:read-only key is the exact
    // trap case: does the narrow key inherit the owner's session:create capability?
    owner = await TestKit.signup("authz-interaction");
  });

  it("TRAP CLOSED: a sessions:read key is denied POST /api/sessions by SCOPE, not role", async () => {
    const narrow = await owner.asKey(["sessions:read"]);
    const res = await narrow.call<{ error: string }>("POST", "/api/sessions", { title: "denied" });
    expect(res.status).toBe(403);
    // insufficient_SCOPE (the key gate), NOT insufficient_role — requireScope runs
    // first, so the key's own scope bounded it independently of the owner's broad role.
    expect(res.body?.error).toBe("insufficient_scope");
  });

  it("the SAME owner over cookie (full-scope human) CAN create — so the key scope was the limiter", async () => {
    const res = await owner.call("POST", "/api/sessions", { title: "owner-can" });
    expect(res.status).toBe(201);
  });

  it("an in-scope (sessions:write) key of the same owner CAN create", async () => {
    const k = await owner.asKey(["sessions:write"]);
    expect((await k.call("POST", "/api/sessions", { title: "scoped-can" })).status).toBe(201);
  });
});

describe("api-key minting — no scope escalation (subset filter, src/index.ts:482)", () => {
  let owner: TestUser;
  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("authz-mint");
  });

  it("an api-key minter cannot grant a child a scope it does not itself hold", async () => {
    const parent = owner.withKey(await owner.mintKey(["keys:mint", "sessions:read"]));
    const minted = await parent.call<{ key: string }>("POST", "/api/me/api-key", {
      scopes: ["keys:mint", "sessions:read", "environments:read"], // environments:read NOT held by parent
    });
    expect(minted.status).toBe(200);

    const child = owner.withKey(minted.body!.key);
    // environments:read was trimmed at mint → child denied
    const denied = await child.call<{ error: string }>("GET", "/api/environments");
    expect(denied.status).toBe(403);
    expect(denied.body?.error).toBe("insufficient_scope");
    // sessions:read survived → child allowed
    expect((await child.call("GET", "/api/sessions")).status).toBe(200);
  });

  it("key management is role-gated: a member cannot mint a key at all → 403 insufficient_role", async () => {
    // POST /api/me/api-key runs requireCapability("key","create") after the keys:mint
    // scope gate (src/index.ts). The member role's statement lacks key:create, so a member
    // is denied at the mint route — closing the prior gap where any human could mint. A
    // member therefore cannot obtain a key to over-reach with in the first place.
    const memberOrg = await owner.joinNewOrg("member", { name: "Authz Member Org" });
    await owner.switchActiveOrg(memberOrg);

    const res = await owner.call<{ error: string }>("POST", "/api/me/api-key", { scopes: ["sessions:read"] });
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_role");
  });
});
