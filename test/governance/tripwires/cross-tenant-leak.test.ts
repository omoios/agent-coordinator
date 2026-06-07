import { describe, it, expect, beforeAll } from "vitest";
import { TestKit, type TestUser } from "../../helpers/test-client";

/**
 * Tier 3 cross-tenant isolation tripwire.
 *
 * @rule R30 — resolveSessionAndDo MUST reject cross-tenant session access with 404
 * @rule R31 — resolveSessionAndDo MUST NOT reject same-tenant session access
 *
 * Guards src/lib/resolve-context.ts:151-153 — the orgId comparison in
 * resolveSessionAndDo:
 *
 *   const userOrgId = c.get("organizationId");
 *   if (userOrgId !== sessionRow.organizationId) {
 *     return { …, response: c.json({ error: "Session not found" }, 404) };
 *   }
 *
 * If that check were removed, tenant B could address tenant A's Durable
 * Object by guessing or leaking the session id — the tripwire would fire.
 *
 * The tripwire pattern: two independent tenants, one session, two accesses.
 *   - Cross-tenant access (B → A's session) → 404 (guard is active)
 *   - Same-tenant access (A → own session) → 200 (guard is selective,
 *     not a blanket always-reject)
 */
describe("cross-tenant session isolation — Tier 3 tripwire (R30, R31)", () => {
  let tenantA: TestUser;
  let tenantB: TestUser;
  let sessionId: string;

  beforeAll(async () => {
    await TestKit.setup();
    tenantA = await TestKit.signup("tripwire-cross-tenant-a");
    tenantB = await TestKit.signup("tripwire-cross-tenant-b");

    // Tenant A creates a session via the HTTP API (SELF.fetch under the
    // hood — TestUser.call routes through authFetch which calls SELF.fetch).
    const created = await tenantA.call<{ id: string; organizationId: string }>(
      "POST",
      "/api/sessions",
      { title: "tripwire-session" },
    );
    expect(created.status).toBe(201);
    expect(created.body?.organizationId).toBe(tenantA.orgId);
    sessionId = created.body!.id;
  });

  it("tenant B accessing tenant A's session returns 404 (R30 — cross-tenant isolation)", async () => {
    // Routes through resolveSessionAndDo which compares the caller's orgId
    // against the session's orgId. Tenant B's org !== session's org → 404.
    // If someone removes the orgId check at resolve-context.ts:152, the DO
    // stub would be reached and the response would NOT be 404.
    const res = await tenantB.call<{ error: string }>(
      "POST",
      `/api/sessions/${sessionId}/start`,
      {},
    );
    expect(res.status).toBe(404);
    expect(res.body?.error).toBe("Session not found");
  });

  it("tenant A accessing their own session returns 200 (R31 — same-tenant allowed)", async () => {
    // Proves the guard is selective: tenant A's own session is reachable.
    // If this returned 404 too, the system would be always-rejecting rather
    // than enforcing tenant isolation.
    const res = await tenantA.call("GET", `/api/sessions/${sessionId}`);
    expect(res.status).toBe(200);
  });
});
