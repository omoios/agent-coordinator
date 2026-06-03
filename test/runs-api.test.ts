import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";
import { withPgDb } from "../src/db/pg/client";
import { agentRuns, agentRunEvents, agentRunApprovals } from "../src/db/pg/schema";
import { eq, sql } from "drizzle-orm";

/**
 * T2 — Run History read API. GET /api/runs (list) + /api/runs/:id (detail).
 *
 * Two layers under test:
 *  - Scope + tenant isolation (no Postgres needed): a scoped key lacking
 *    `runs:read` is rejected before any DB access.
 *  - Data path (needs the acdev pg0 stack): rows are tenant-scoped — the caller
 *    only ever sees their own org's runs, never another tenant's, and the detail
 *    view returns the ordered event log. These skip when pg0 is unreachable.
 */

const SFX = "runs-" + crypto.randomUUID().slice(0, 8);
const MINE = `${SFX}-mine`;
const FOREIGN = `${SFX}-foreign`;
const FOREIGN_ORG = `${SFX}-other-org`;

const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;

let cookie: string;
let orgId: string;
let defaultKey: string;
let pgUp = false;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function mint(opts: { scopes?: string[] } = {}) {
  return SELF.fetch("http://localhost/api/me/api-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(opts),
  });
}

async function withKey(method: string, path: string, key: string) {
  return SELF.fetch(`http://localhost${path}`, { method, headers: { "x-api-key": key } });
}

beforeAll(async () => {
  await applySchema();
  const email = `runs-${SFX}@example.com`;
  const signupRes = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Runs Tester" }),
  });
  expect(signupRes.status).toBe(200);
  let setCookie = signupRes.headers.get("Set-Cookie");
  if (!setCookie && "getSetCookie" in signupRes.headers) {
    const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!setCookie) throw new Error("no signup cookie");
  cookie = setCookie;

  // A default-scoped key now includes runs:read; resolve its org via /api/me.
  const m = await mint();
  defaultKey = ((await m.json()) as { key: string }).key;
  const meRes = await withKey("GET", "/api/me", defaultKey);
  orgId = ((await meRes.json()) as { organizationId: string }).organizationId;

  if (conn) {
    try {
      await withPgDb(conn, (db) => db.execute(sql`select 1`));
      pgUp = true;
      // Seed one run for this org and one for a foreign tenant.
      await withPgDb(conn, async (db) => {
        await db.delete(agentRunEvents).where(eq(agentRunEvents.runId, MINE));
        await db.delete(agentRuns).where(eq(agentRuns.runId, MINE));
        await db.delete(agentRuns).where(eq(agentRuns.runId, FOREIGN));
        await db.insert(agentRuns).values([
          { runId: MINE, tenantId: orgId, status: "completed", repoOwner: "octo", repoName: "demo", modelSpendUsd: 1.5 },
          { runId: FOREIGN, tenantId: FOREIGN_ORG, status: "completed", modelSpendUsd: 9.9 },
        ]);
        await db.insert(agentRunEvents).values([
          { runId: MINE, tenantId: orgId, type: "step_finish", seq: 0, data: "{}" },
          { runId: MINE, tenantId: orgId, type: "execution_complete", seq: 1, data: "{}" },
        ]);
      });
    } catch {
      pgUp = false;
    }
  }
});

afterAll(async () => {
  if (!pgUp || !conn) return;
  await withPgDb(conn, async (db) => {
    await db.delete(agentRunApprovals).where(eq(agentRunApprovals.runId, MINE));
    await db.delete(agentRunEvents).where(eq(agentRunEvents.runId, MINE));
    await db.delete(agentRuns).where(eq(agentRuns.runId, MINE));
    await db.delete(agentRuns).where(eq(agentRuns.runId, FOREIGN));
  });
});

describe("Run History API — scope enforcement", () => {
  it("rejects a scoped key without runs:read (403 insufficient_scope)", async () => {
    const m = await mint({ scopes: ["sessions:read"] });
    const { key } = (await m.json()) as { key: string };
    const res = await withKey("GET", "/api/runs", key);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; required: string[] };
    expect(body.error).toBe("insufficient_scope");
    expect(body.required).toContain("runs:read");
  });

  it("a default-scoped key carries runs:read", async () => {
    const m = await mint();
    const { scopes } = (await m.json()) as { scopes: string[] };
    expect(scopes).toContain("runs:read");
  });
});

describe("Run History API — tenant-scoped data", () => {
  it("lists only the caller's org runs, never another tenant's", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const res = await withKey("GET", "/api/runs", defaultKey);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { runId: string; tenantId: string; modelSpendUsd: number }[];
    const ids = rows.map((r) => r.runId);
    expect(ids).toContain(MINE);
    expect(ids).not.toContain(FOREIGN);
    for (const r of rows) expect(r.tenantId).toBe(orgId);
    const mine = rows.find((r) => r.runId === MINE)!;
    expect(mine.modelSpendUsd).toBeCloseTo(1.5, 6);
  });

  it("returns a run detail with its ordered event log", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const res = await withKey("GET", `/api/runs/${MINE}`, defaultKey);
    expect(res.status).toBe(200);
    const detail = (await res.json()) as {
      runId: string;
      events: { type: string; seq: number }[];
    };
    expect(detail.runId).toBe(MINE);
    expect(detail.events.map((e) => e.seq)).toEqual([0, 1]);
    expect(detail.events.map((e) => e.type)).toEqual(["step_finish", "execution_complete"]);
  });

  it("404s on a run owned by a different tenant (no cross-org read)", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const res = await withKey("GET", `/api/runs/${FOREIGN}`, defaultKey);
    expect(res.status).toBe(404);
  });
});

describe("Run History API — approval checkpoint (T6)", () => {
  function postApproval(key: string, runId: string, body: unknown) {
    return SELF.fetch(`http://localhost/api/runs/${runId}/approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key },
      body: JSON.stringify(body),
    });
  }

  it("rejects a key without runs:write (403)", async () => {
    const m = await mint({ scopes: ["runs:read"] });
    const { key } = (await m.json()) as { key: string };
    const res = await postApproval(key, MINE, { decision: "approved" });
    expect(res.status).toBe(403);
    const b = (await res.json()) as { error: string; required: string[] };
    expect(b.error).toBe("insufficient_scope");
    expect(b.required).toContain("runs:write");
  });

  it("rejects an invalid decision (400)", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const res = await postApproval(defaultKey, MINE, { decision: "nope" });
    expect(res.status).toBe(400);
  });

  it("records decisions and surfaces them in the run detail (newest first)", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const r1 = await postApproval(defaultKey, MINE, {
      decision: "changes_requested",
      comment: "fix tests",
    });
    expect(r1.status).toBe(201);
    const created = (await r1.json()) as { decision: string; runId: string };
    expect(created.decision).toBe("changes_requested");
    expect(created.runId).toBe(MINE);

    const r2 = await postApproval(defaultKey, MINE, { decision: "approved" });
    expect(r2.status).toBe(201);

    const detail = await withKey("GET", `/api/runs/${MINE}`, defaultKey);
    const d = (await detail.json()) as {
      approvals: { decision: string; comment: string | null }[];
    };
    expect(d.approvals.length).toBeGreaterThanOrEqual(2);
    expect(d.approvals[0].decision).toBe("approved"); // newest first
    expect(
      d.approvals.some((a) => a.decision === "changes_requested" && a.comment === "fix tests"),
    ).toBe(true);
  });

  it("404s when approving a run in another tenant (no cross-org write)", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const res = await postApproval(defaultKey, FOREIGN, { decision: "approved" });
    expect(res.status).toBe(404);
  });

  it("audits run.approval_granted ONLY for an 'approved' decision", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const grantCount = async () => {
      const r = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'run.approval_granted' AND target_id = ?",
      )
        .bind(MINE)
        .first<{ n: number }>();
      return Number(r?.n ?? 0);
    };

    const before = await grantCount();

    // A non-grant decision must NOT write an approval_granted audit row.
    const cr = await postApproval(defaultKey, MINE, { decision: "changes_requested" });
    expect(cr.status).toBe(201);
    expect(await grantCount()).toBe(before);

    // An actual grant writes exactly one row.
    const ap = await postApproval(defaultKey, MINE, { decision: "approved" });
    expect(ap.status).toBe(201);
    expect(await grantCount()).toBe(before + 1);
  });
});
