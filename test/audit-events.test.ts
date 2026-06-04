import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { auditLog } from "../src/db/pg/app-schema";
import { AuditActions } from "../src/lib/audit";
import {
  signupPrincipal,
  auditCount,
  withTestDb,
  resetSchema,
  setRole,
  type Principal,
} from "./helpers/auth";

/**
 * Phase 0.2 — audit event wiring. The well-known AuditActions constants for
 * run.created and api_key.created are now emitted from the worker handlers; we
 * assert the audit_log (PG) row appears for each, and that the api-key mint
 * NEVER leaks the secret key material into the audit metadata.
 *
 * sandbox.started fires inside the DO during a real Modal spawn and approval
 * grants need Postgres (covered, PG-gated, in runs-api.test.ts) — so those two
 * are pinned here only at the constant-contract level.
 */
const SFX = "audit-" + crypto.randomUUID().slice(0, 8);
let cookie: string;

describe("audit event wiring (Phase 0.2)", () => {
  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal(`audit-${SFX}`);
    cookie = principal.cookie;
  });

  it("defines the four new audit action constants with stable names", () => {
    expect(AuditActions.RUN_CREATED).toBe("run.created");
    expect(AuditActions.SANDBOX_STARTED).toBe("sandbox.started");
    expect(AuditActions.KEY_CREATED).toBe("api_key.created");
    expect(AuditActions.APPROVAL_GRANTED).toBe("run.approval_granted");
  });

  it("writes a run.created audit row on POST /api/sessions", async () => {
    const res = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: `t-${SFX}` }),
    });
    expect(res.status).toBe(201);
    const row = (await res.json()) as { id: string };
    expect(await auditCount(AuditActions.RUN_CREATED, row.id)).toBe(1);
  });

  it("writes an api_key.created audit row and NEVER logs the key value", async () => {
    const res = await SELF.fetch("http://localhost/api/me/api-key", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: `k-${SFX}` }),
    });
    expect(res.status).toBe(200);
    const minted = (await res.json()) as { id: string; key: string };
    expect(minted.key).toBeTruthy();
    expect(await auditCount(AuditActions.KEY_CREATED, minted.id)).toBe(1);

    // Security: the audit metadata must never contain the raw key material.
    const rows = await withTestDb((db) =>
      db
        .select({ metadata: auditLog.metadata })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, AuditActions.KEY_CREATED),
            eq(auditLog.targetId, minted.id),
          ),
        ),
    );
    expect(rows.length).toBe(1);
    for (const r of rows) {
      expect(r.metadata ?? "").not.toContain(minted.key);
    }
  });
});

/**
 * GET /api/audit — actorName resolution (LEFT JOIN user) + server-side filters.
 * Gaps: audit-actor-names, audit-filters.
 */
describe("GET /api/audit · actorName + filters", () => {
  let principal: Principal;
  const F = "afx-" + crypto.randomUUID().slice(0, 8);

  function audit(query = ""): Promise<Response> {
    return SELF.fetch(`http://localhost/api/audit${query}`, {
      headers: { Cookie: principal.cookie },
    });
  }

  beforeAll(async () => {
    principal = await signupPrincipal(`auditflt-${F}`);
    // Seed three audit rows for this org: two secret events + one session event,
    // all attributed to the principal user (whose name is "Test User").
    const now = Date.now();
    await withTestDb((db) =>
      db.insert(auditLog).values([
        {
          id: `al-${F}-1`,
          organizationId: principal.orgId,
          userId: principal.userId,
          action: AuditActions.SECRET_UPDATED,
          targetType: "secret",
          targetId: `OPENAI_API_KEY-${F}`,
          metadata: JSON.stringify({ scope: "org" }),
          createdAt: new Date(now - 3000),
        },
        {
          id: `al-${F}-2`,
          organizationId: principal.orgId,
          userId: principal.userId,
          action: AuditActions.SECRET_CREATED,
          targetType: "secret",
          targetId: `ANTHROPIC_API_KEY-${F}`,
          metadata: null,
          createdAt: new Date(now - 2000),
        },
        {
          id: `al-${F}-3`,
          organizationId: principal.orgId,
          userId: principal.userId,
          action: AuditActions.RUN_CREATED,
          targetType: "session",
          targetId: `sess-${F}`,
          metadata: null,
          createdAt: new Date(now - 1000),
        },
      ]),
    );
  });

  it("resolves actorName from the user table alongside the raw userId", async () => {
    const res = await audit();
    expect(res.status).toBe(200);
    const rows = (await res.json()) as {
      userId: string;
      actorName: string | null;
      targetId: string;
    }[];
    const mine = rows.filter((r) => r.targetId.endsWith(F));
    expect(mine.length).toBe(3);
    for (const r of mine) {
      expect(r.userId).toBe(principal.userId); // raw UUID still present
      expect(r.actorName).toBe("Test User"); // human-readable, from LEFT JOIN
    }
  });

  it("filters by event (action) server-side", async () => {
    const res = await audit(`?event=${encodeURIComponent(AuditActions.SECRET_CREATED)}`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { action: string; targetId: string }[];
    const mine = rows.filter((r) => r.targetId.endsWith(F));
    expect(mine.length).toBe(1);
    expect(mine[0].action).toBe(AuditActions.SECRET_CREATED);
  });

  it("filters by resource (targetType) server-side", async () => {
    const res = await audit("?resource=session");
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { targetType: string; targetId: string }[];
    const mine = rows.filter((r) => r.targetId.endsWith(F));
    expect(mine.length).toBe(1);
    expect(mine[0].targetType).toBe("session");
  });

  it("filters by actor (userId) server-side", async () => {
    const res = await audit(`?actor=${encodeURIComponent(principal.userId)}`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { userId: string; targetId: string }[];
    const mine = rows.filter((r) => r.targetId.endsWith(F));
    expect(mine.length).toBe(3);
    expect(mine.every((r) => r.userId === principal.userId)).toBe(true);
  });

  it("free-text search matches a targetId fragment", async () => {
    const res = await audit(`?search=${encodeURIComponent(`OPENAI_API_KEY-${F}`)}`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { targetId: string }[];
    const mine = rows.filter((r) => r.targetId.endsWith(F));
    expect(mine.length).toBe(1);
    expect(mine[0].targetId).toBe(`OPENAI_API_KEY-${F}`);
  });

  it("keeps the owner-only authorization gate (non-owner -> 403)", async () => {
    // A fresh principal, demoted to member in their own (personal) org.
    const demoted = await signupPrincipal(`auditflt-member-${F}`);
    await setRole(demoted.userId, demoted.orgId, "member");
    const res = await SELF.fetch("http://localhost/api/audit", {
      headers: { Cookie: demoted.cookie },
    });
    expect(res.status).toBe(403);
  });

  it("does not leak another org's audit rows (tenant isolation)", async () => {
    const other = await signupPrincipal(`auditflt-other-${F}`);
    const res = await SELF.fetch("http://localhost/api/audit", {
      headers: { Cookie: other.cookie },
    });
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { targetId: string }[];
    expect(rows.some((r) => r.targetId.endsWith(F))).toBe(false);
  });
});
