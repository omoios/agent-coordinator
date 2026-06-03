import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { auditLog } from "../src/db/pg/app-schema";
import { AuditActions } from "../src/lib/audit";
import { signupPrincipal, auditCount, withTestDb, resetSchema } from "./helpers/auth";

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
