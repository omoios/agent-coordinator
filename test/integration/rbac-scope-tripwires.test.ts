import { describe, it, expect, beforeAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { TestKit, type TestUser } from "../helpers/test-client";
import { withTestDb } from "../helpers/auth";
import { member } from "../../src/db/pg/auth-schema";

/**
 * RBAC / scope enforcement + remaining tripwires.
 *
 * @rule R3, R8 — illegal states unrepresentable, unbounded input rejected
 * Search: .opencode/rules/port-contracts.md
 *
 * Two of the originally-suspected gaps are now CLOSED / were never gaps:
 *   GAP #7  key-mint-not-role-gated  — CLOSED. POST /api/me/api-key now runs
 *           requireCapability("key","create") after the keys:mint scope gate, so a
 *           `member` (whose role lacks key:create) is denied 403 insufficient_role.
 *           These tests pin the ENFORCED behavior (they'd flip RED if the gate were removed).
 *   GAP #6  ws-client-scope-gap      — NOT A GAP. GET /api/sessions/:id/ws enforces
 *           sessions:connect for api-key principals inline (src/index.ts:955), symmetric
 *           with POST .../ws. The cookie/human path is requireCapability("session","read")-
 *           gated; a human is full-scope by design, so role-gating (not scope-gating) the
 *           human stream is correct, not a gap. Pinned here as enforcement regression.
 *
 * Still an open tripwire (NOT closed — deliberately green today, flips RED when fixed):
 *   GAP #8  rbac-gaps-on-sessions-runs — POST/DELETE /api/sessions and GET /api/runs have
 *           no role gate beyond scope. A switched member can create, delete a session, and
 *           read runs. When requireCapability lands on those routes, update the matching
 *           CAVEATS entry in test/fixtures/expected-surface.ts.
 *
 * Assertion discipline: every 403 also asserts the body error CODE (insufficient_scope vs
 * insufficient_role) so a CSRF/origin 403 can't masquerade. 401 = unauthenticated,
 * 403 = authn'd-but-not-authorized.
 */

describe("key minting IS role-gated (member cannot mint) — GAP #7 closed", () => {
  let owner: TestUser;
  let memberOrg: string;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("mint-rolegate");
    // A 2nd org where this human is only a `member`. The member role's statement
    // (src/lib/permissions.ts) does NOT include key:["create"], so the mint route's
    // requireCapability("key","create") gate denies it.
    memberOrg = await owner.joinNewOrg("member", { name: "Mint Member Org" });
    await owner.switchActiveOrg(memberOrg);
  });

  it("a member (cookie human, no key:create capability) is DENIED minting → 403 insufficient_role", async () => {
    const res = await owner.call<{ error: string }>("POST", "/api/me/api-key", {
      scopes: ["sessions:read"],
    });
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_role");
  });

  it("CONTRAST: an owner of their personal org CAN mint → 200 (key:create granted)", async () => {
    const ownerOfOwn = await TestKit.signup("mint-owner");
    const res = await ownerOfOwn.call<{ key: string }>("POST", "/api/me/api-key", {
      scopes: ["sessions:read"],
    });
    expect(res.status).toBe(200);
    expect(typeof res.body?.key).toBe("string");
  });
});

describe("ws stream scope enforcement (api-key path) — GAP #6 was not a gap", () => {
  let owner: TestUser;
  let realSessionId: string;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("ws-scope");
    // resolveSessionAndDo only runs the scope check when the session row EXISTS
    // (src/index.ts:759), so the scope assertion needs a real id.
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", { title: "ws-fixture" });
    expect(created.status).toBe(201);
    realSessionId = created.body!.id;
  });

  it("POST /api/sessions/:id/ws with a key lacking sessions:connect → 403 insufficient_scope", async () => {
    const noConnect = await owner.asKey(["sessions:read"]);
    const res = await noConnect.call<{ error: string }>("POST", `/api/sessions/${realSessionId}/ws`);
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_scope");
  });

  it("GET /api/sessions/:id/ws with a key lacking sessions:connect ALSO → 403 insufficient_scope", async () => {
    // The GET ws inline api-key path enforces sessions:connect (src/index.ts:955) before
    // any upgrade — symmetric with POST. (The cookie/human path is role-gated by design.)
    const noConnect = await owner.asKey(["sessions:read"]);
    const res = await noConnect.call<{ error: string }>("GET", `/api/sessions/${realSessionId}/ws`);
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_scope");
  });
});

describe("DoD GAP #8 — session create/delete/update + run read are role-gated (GAP #8 closed)", () => {
  let owner: TestUser;
  let memberOrg: string;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("tripwire-rbac");
    memberOrg = await owner.joinNewOrg("member", { name: "RBAC Member Org" });
    await owner.switchActiveOrg(memberOrg);
  });

  it("a member CAN create a session → 201 (member role HAS session:create)", async () => {
    const res = await owner.call<{ id: string }>("POST", "/api/sessions", { title: "member-created" });
    expect(res.status).toBe(201);
    expect(typeof res.body?.id).toBe("string");
  });

  it("a member is DENIED deleting a session → 403 insufficient_role (role lacks session:delete)", async () => {
    // requireCapability("session","delete") now runs after the sessions:stop scope gate.
    // The member role does not grant session:delete, so DELETE is refused. Flips RED if
    // the capability gate is removed from src/index.ts.
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", { title: "to-delete" });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    const res = await owner.call<{ error: string }>("DELETE", `/api/sessions/${id}`);
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_role");
  });

  it("a member is DENIED updating a session → 403 insufficient_role (role lacks session:update)", async () => {
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", { title: "to-update" });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    const res = await owner.call<{ error: string }>("PATCH", `/api/sessions/${id}`, { title: "renamed" });
    expect(res.status).toBe(403);
    expect(res.body?.error).toBe("insufficient_role");
  });

  it("a member CAN read runs → 200 or 503 (member role HAS run:read; 503 = no Hyperdrive in CI)", async () => {
    // run:read IS granted to member and the route is run:read-gated, so the role check
    // passes by design; 503 = HYPERDRIVE unbound (CI), 200 = bound.
    const res = await owner.call<{ error?: string }>("GET", "/api/runs");
    expect([200, 503]).toContain(res.status);
  });
});

describe("seed sanity — member role really is `member`", () => {
  // A direct D1 read proving the member's stored role is `member`, so the permissive
  // GAP #8 outcomes above are genuine gaps (not an accidentally-elevated fixture).
  let owner: TestUser;
  let memberOrg: string;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("tripwire-seed");
    memberOrg = await owner.joinNewOrg("member", { name: "Seed Member Org" });
  });

  it("the seeded membership row is role=member", async () => {
    const rows = await withTestDb((db) =>
      db
        .select({ role: member.role })
        .from(member)
        .where(and(eq(member.userId, owner.userId), eq(member.organizationId, memberOrg)))
        .limit(1),
    );
    expect(rows[0]?.role).toBe("member");
  });
});
