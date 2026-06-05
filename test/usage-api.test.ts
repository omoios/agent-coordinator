import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withPgDb } from "../src/db/pg/client";
import { agentRuns } from "../src/db/pg/schema";
import { eq, sql } from "drizzle-orm";

/**
 * Usage aggregation API — GET /api/usage.
 *
 * Two layers under test:
 *  - Scope enforcement (no Postgres needed): a scoped key lacking `runs:read`
 *    is rejected before any DB access (usage is a read view of runs).
 *  - Data path (needs the acdev pg0 stack): aggregates are tenant-scoped — the
 *    caller only ever sees roll-ups of their own org's runs, never another
 *    tenant's. Totals, per-repo and per-key sums match the seeded rows. These
 *    skip when pg0 is unreachable.
 */

const SFX = "usage-" + crypto.randomUUID().slice(0, 8);
const MINE_A = `${SFX}-a`;
const MINE_B = `${SFX}-b`;
const MINE_C = `${SFX}-c`;
const FOREIGN = `${SFX}-foreign`;
const FOREIGN_ORG = `${SFX}-other-org`;

const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;

let cookie: string;
let orgId: string;
let defaultKey: string;
let pgUp = false;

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
  const email = `usage-${SFX}@example.com`;
  const signupRes = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Usage Tester" }),
  });
  expect(signupRes.status).toBe(200);
  let setCookie = signupRes.headers.get("Set-Cookie");
  if (!setCookie && "getSetCookie" in signupRes.headers) {
    const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!setCookie) throw new Error("no signup cookie");
  cookie = setCookie;

  const m = await mint();
  defaultKey = ((await m.json()) as { key: string }).key;
  const meRes = await withKey("GET", "/api/me", defaultKey);
  orgId = ((await meRes.json()) as { organizationId: string }).organizationId;

  if (conn) {
    try {
      await withPgDb(conn, (db) => db.execute(sql`select 1`));
      pgUp = true;
      // Seed three runs for this org (two repos) and one foreign-tenant run.
      await withPgDb(conn, async (db) => {
        for (const id of [MINE_A, MINE_B, MINE_C, FOREIGN]) {
          await db.delete(agentRuns).where(eq(agentRuns.runId, id));
        }
        await db.insert(agentRuns).values([
          { runId: MINE_A, tenantId: orgId, status: "completed", repoOwner: "octo", repoName: "demo", modelSpendUsd: 1.5, runtimeMs: 60000 },
          { runId: MINE_B, tenantId: orgId, status: "completed", repoOwner: "octo", repoName: "demo", modelSpendUsd: 2.5, runtimeMs: 120000 },
          { runId: MINE_C, tenantId: orgId, status: "failed", repoOwner: "octo", repoName: "other", modelSpendUsd: 4.0, runtimeMs: 30000 },
          { runId: FOREIGN, tenantId: FOREIGN_ORG, status: "completed", repoOwner: "x", repoName: "y", modelSpendUsd: 99.0, runtimeMs: 999999 },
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
    for (const id of [MINE_A, MINE_B, MINE_C, FOREIGN]) {
      await db.delete(agentRuns).where(eq(agentRuns.runId, id));
    }
  });
});

describe("Usage API — scope enforcement", () => {
  it("rejects a scoped key without runs:read (403 insufficient_scope)", async () => {
    const m = await mint({ scopes: ["sessions:read"] });
    const { key } = (await m.json()) as { key: string };
    const res = await withKey("GET", "/api/usage", key);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; required: string[] };
    expect(body.error).toBe("insufficient_scope");
    expect(body.required).toContain("runs:read");
  });
});

describe("Usage API — tenant-scoped aggregates", () => {
  it("aggregates only the caller's org runs, never another tenant's", async (ctx) => {
    if (!pgUp) return ctx.skip();
    const res = await withKey("GET", "/api/usage", defaultKey);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      organizationId: string;
      totals: { runs: number; runtimeMs: number; modelSpendUsd: number };
      byRepo: { repo: string; runs: number; modelSpendUsd: number; runtimeMs: number }[];
      byKey: { apiKeyId: string | null; name: string | null; runs: number; modelSpendUsd: number }[];
    };

    expect(body.organizationId).toBe(orgId);
    // 3 seeded org runs (foreign run excluded). Other suites may share the org,
    // so assert at-least semantics for counts and exact for the seeded repos.
    expect(body.totals.runs).toBeGreaterThanOrEqual(3);
    expect(body.totals.modelSpendUsd).toBeGreaterThanOrEqual(8.0 - 1e-6);
    // Foreign tenant's $99 must never appear.
    expect(body.totals.modelSpendUsd).toBeLessThan(99.0);

    const demoRepo = body.byRepo.find((r) => r.repo === "octo/demo");
    expect(demoRepo).toBeTruthy();
    expect(demoRepo!.runs).toBe(2);
    expect(demoRepo!.modelSpendUsd).toBeCloseTo(4.0, 5);
    expect(demoRepo!.runtimeMs).toBe(180000);

    const otherRepo = body.byRepo.find((r) => r.repo === "octo/other");
    expect(otherRepo).toBeTruthy();
    expect(otherRepo!.runs).toBe(1);
    expect(otherRepo!.modelSpendUsd).toBeCloseTo(4.0, 5);

    // No foreign repo leaks in.
    expect(body.byRepo.some((r) => r.repo === "x/y")).toBe(false);

    // The seeded runs had no api_key_id → they roll into a null-key bucket.
    const nullKey = body.byKey.find((k) => k.apiKeyId === null);
    expect(nullKey).toBeTruthy();
    expect(nullKey!.runs).toBeGreaterThanOrEqual(3);
  });
});
