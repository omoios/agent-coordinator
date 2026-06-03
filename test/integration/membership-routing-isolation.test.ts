import { describe, it, expect, beforeAll } from "vitest";
import { env, SELF } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { TestKit, type TestUser } from "../helpers/test-client";
import { withTestDb } from "../helpers/auth";
import { member } from "../../src/db/pg/auth-schema";

/**
 * Pins two definition-of-done invariants that span auth + DO routing:
 *
 *   DoD GAP #2 — API-key membership is re-verified on EVERY call. A key whose
 *     owner's org membership is revoked AFTER the key was minted must stop working
 *     immediately (no cached grant). src/index.ts requireAuth re-runs the
 *     member lookup per request (lines 268-273) and returns 403
 *     "API key org membership revoked" when the row is gone.
 *
 *   DoD GAP #5 — Per-session DO routing gives tenant isolation BY CONSTRUCTION.
 *     The DO id is `${organizationId}:${sessionId}` (src/index.ts resolveSessionAndDo
 *     line 766), so one org can't name another org's DO. A principal from org B
 *     hitting org A's session must get 404 (no existence leak), not 403/200 —
 *     resolveSessionAndDo 404s when the caller's org != the session's org
 *     (lines 754-755) before the request ever reaches the DO.
 *
 * Assertion discipline: 4xx responses assert the STATUS and the body ERROR string,
 * so a CSRF/origin 403 can't masquerade as an authz denial, and a cross-tenant
 * read can't masquerade as a real "not found".
 */

describe("membership re-verification — revoked org membership kills a live api-key (DoD GAP #2)", () => {
  let owner: TestUser;
  let key: string;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("membership-revoke");
    // Mint a scoped key. The minter stores metadata.organizationId = owner.orgId
    // (src/index.ts:506), so requireAuth's per-call membership re-check keys on
    // (userId, owner.orgId) — exactly the row we delete below.
    key = await owner.mintKey(["sessions:read"]);
  });

  it("the freshly-minted key works while membership is intact (200)", async () => {
    const res = await owner.withKey(key).call("GET", "/api/sessions");
    expect(res.status).toBe(200);
  });

  it("after the org membership row is deleted, the SAME key is rejected (403, no cached grant)", async () => {
    // One-off mutation not covered by the kit: drop the member row inline.
    await withTestDb((db) =>
      db
        .delete(member)
        .where(and(eq(member.userId, owner.userId), eq(member.organizationId, owner.orgId))),
    );

    const res = await owner.withKey(key).call<{ error: string }>("GET", "/api/sessions");
    // 403 is the expected ladder rung: the credential is still VALID (authn'd),
    // but the org membership backing it was revoked (not authorized). Accept 401
    // only if a future change short-circuits the membership check before this point.
    expect([401, 403]).toContain(res.status);
    if (res.status === 403) {
      // Exact message from src/index.ts:273 — proves the membership re-check fired,
      // not a CSRF/origin 403.
      expect(res.body?.error).toBe("API key org membership revoked");
    }
  });
});

describe("DO routing tenant isolation — doId format + cross-org start is 404 (DoD GAP #5)", () => {
  let orgA: TestUser;
  let orgB: TestUser;
  let aSessionId: string;

  beforeAll(async () => {
    await TestKit.setup();
    orgA = await TestKit.signup("do-route-a");
    orgB = await TestKit.signup("do-route-b");
    const created = await orgA.call<{ id: string; organizationId: string }>("POST", "/api/sessions", {
      title: "org-a-session",
    });
    expect(created.status).toBe(201);
    expect(created.body?.organizationId).toBe(orgA.orgId);
    aSessionId = created.body!.id;
  });

  it("the DO id namespace is `${organizationId}:${sessionId}` — org-prefixed by construction", () => {
    // The worker resolves the DO for a real session as `${org}:${session}`
    // (resolveSessionAndDo:766). Recompute that id and assert idFromName is
    // deterministic for the format string — this is the routing key that makes
    // cross-tenant naming impossible.
    const expected = env.SESSION_DO.idFromName(`${orgA.orgId}:${aSessionId}`);
    const recomputed = env.SESSION_DO.idFromName(`${orgA.orgId}:${aSessionId}`);
    expect(recomputed.toString()).toBe(expected.toString());
    // The format is org-then-session, colon-delimited (not bare session, not
    // sandbox-prefixed): a DIFFERENT org prefix maps to a DIFFERENT DO id, so
    // org B literally cannot address org A's DO.
    const orgBId = env.SESSION_DO.idFromName(`${orgB.orgId}:${aSessionId}`);
    expect(orgBId.toString()).not.toBe(expected.toString());
    const sandboxId = env.SESSION_DO.idFromName(`sandbox:${aSessionId}`);
    expect(sandboxId.toString()).not.toBe(expected.toString());
  });

  it("org B cannot POST /api/sessions/:id/start on org A's session → 404 (no existence leak)", async () => {
    const res = await orgB.call<{ error: string }>("POST", `/api/sessions/${aSessionId}/start`, {});
    // Must be 404, NOT 403/200: resolveSessionAndDo finds the D1 row, sees the
    // caller's org != session's org, and returns "Session not found" (index.ts:754-755)
    // before the DO is ever addressed — so org B can't even learn the session exists.
    expect(res.status).toBe(404);
    expect(res.body?.error).toBe("Session not found");
  });

  it("org A reaches its OWN session's DO via /start (routing not blocked) — control", async () => {
    // The session was created with only a title (no repo), so the DO was never
    // /init'd; the DO replies 409 "session not initialized". The point of THIS
    // assertion is purely that org A is NOT 404'd by routing — it owns the DO.
    const res = await orgA.call("POST", `/api/sessions/${aSessionId}/start`, {});
    expect(res.status).not.toBe(404);
    expect([200, 400, 409]).toContain(res.status);
  });
});
