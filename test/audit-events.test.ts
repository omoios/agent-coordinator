import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";
import { AuditActions } from "../src/lib/audit";

/**
 * Phase 0.2 — audit event wiring. The well-known AuditActions constants for
 * run.created and api_key.created are now emitted from the worker handlers; we
 * assert the audit_log (D1) row appears for each, and that the api-key mint
 * NEVER leaks the secret key material into the audit metadata.
 *
 * sandbox.started fires inside the DO during a real Modal spawn and approval
 * grants need Postgres (covered, PG-gated, in runs-api.test.ts) — so those two
 * are pinned here only at the constant-contract level.
 */
const SFX = "audit-" + crypto.randomUUID().slice(0, 8);
let cookie: string;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function auditCount(action: string, targetId: string): Promise<number> {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND target_id = ?",
  )
    .bind(action, targetId)
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
}

describe("audit event wiring (Phase 0.2)", () => {
  beforeAll(async () => {
    await applySchema();
    const email = `audit-${SFX}@example.com`;
    const signupRes = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "testpass123", name: "Audit Tester" }),
    });
    expect(signupRes.status).toBe(200);
    let setCookie = signupRes.headers.get("Set-Cookie");
    if (!setCookie && "getSetCookie" in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
    }
    if (!setCookie) throw new Error("no signup cookie");
    cookie = setCookie;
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
    const rows = await env.DB.prepare(
      "SELECT metadata FROM audit_log WHERE action = ? AND target_id = ?",
    )
      .bind(AuditActions.KEY_CREATED, minted.id)
      .all<{ metadata: string | null }>();
    expect(rows.results.length).toBe(1);
    for (const r of rows.results) {
      expect(r.metadata ?? "").not.toContain(minted.key);
    }
  });
});
