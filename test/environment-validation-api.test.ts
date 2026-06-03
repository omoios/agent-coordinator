import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { withPgDb } from "../src/db/pg/client";
import { member } from "../src/db/pg/auth-schema";
import { createEnvironmentRepo } from "../src/lib/environment-repo";
import { createEnvironmentSetupRepo } from "../src/lib/environment-setup-repo";
import { generateModalToken } from "../src/lib/modal-auth";
import type { ValidationReport } from "../src/lib/environment-confidence";
import type { AppContext } from "../src/lib/resolve-context";

/**
 * Environment validation API (Phase 3). The control-plane surface:
 *  - POST /api/environments/:id/validate  (trigger; gated owner|admin + scope)
 *  - GET  /api/environments/:id/runs[/:runId]  (history + event log)
 *  - POST /internal/environment-validation-callback  (Modal HMAC → finalize)
 *
 * Gates reject before DB access (always run). Data paths need the pg0 stack and
 * skip when unreachable. The validate happy-path needs a live Modal (smoke/E2E);
 * here the configured MODAL_API_URL is unreachable, so we assert the run is
 * recorded and the dispatch failure is handled (502 + run marked error).
 */
const SFX = "valapi-" + crypto.randomUUID().slice(0, 8);
const MODAL_SECRET = "test-modal-secret"; // matches vitest.config.ts binding
const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;
let pgUp = false;

// Schema is pre-migrated on the shared PG test DB; no per-file setup needed.
async function applySchema() {
  return;
}

async function signup(email: string): Promise<string> {
  const res = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Val Tester" }),
  });
  expect(res.status).toBe(200);
  let setCookie = res.headers.get("Set-Cookie");
  if (!setCookie && "getSetCookie" in res.headers) {
    const cookies = (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!setCookie) throw new Error("no signup cookie");
  return setCookie;
}

function withCookie(method: string, path: string, cookie: string, body?: object) {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function userIdFor(cookie: string): Promise<string> {
  const me = await withCookie("GET", "/api/me", cookie);
  return ((await me.json()) as { userId: string }).userId;
}
async function orgIdFor(userId: string): Promise<string> {
  const rows = await withPgDb(conn!, (db) =>
    db
      .select({ org: member.organizationId })
      .from(member)
      .where(eq(member.userId, userId))
      .limit(1),
  );
  if (rows.length === 0) throw new Error("no membership");
  return rows[0].org;
}

const passingReport = (): ValidationReport => ({
  commands: [
    { phase: "install", command: "pnpm install", exitCode: 0, durationMs: 10, outputTail: "" },
    { phase: "test", command: "pnpm test", exitCode: 0, durationMs: 10, outputTail: "" },
    { phase: "build", command: "pnpm build", exitCode: 0, durationMs: 10, outputTail: "" },
  ],
  servicesStarted: true,
  servicesMocked: false,
  secretsPresent: [],
  secretsMissing: [],
  generatedFilesUsed: [],
  testsSkipped: false,
  smokePassed: false,
  partiallyPassed: false,
});

beforeAll(async () => {
  await applySchema();
  if (!conn) return;
  try {
    await withPgDb(conn, (db) => db.execute(sql`select 1`));
    pgUp = true;
  } catch {
    pgUp = false;
  }
});

describe("validate — gates", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    cookie = await signup(`valgate-${SFX}@example.com`);
    userId = await userIdFor(cookie);
    orgId = await orgIdFor(userId);
  });

  it("a member cannot trigger validation (403, before DB access)", async () => {
    await withPgDb(conn!, (db) =>
      db
        .update(member)
        .set({ role: "member" })
        .where(and(eq(member.userId, userId), eq(member.organizationId, orgId))),
    );
    expect((await withCookie("POST", "/api/environments/any/validate", cookie, {})).status).toBe(403);
    await withPgDb(conn!, (db) =>
      db
        .update(member)
        .set({ role: "owner" })
        .where(and(eq(member.userId, userId), eq(member.organizationId, orgId))),
    );
  });

  it("an api-key without environments:write cannot trigger (403 insufficient_scope)", async () => {
    const m = await withCookie("POST", "/api/me/api-key", cookie, { scopes: ["environments:read"] });
    const { key } = (await m.json()) as { key: string };
    const res = await SELF.fetch("http://localhost/api/environments/any/validate", {
      method: "POST",
      headers: { "x-api-key": key, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("insufficient_scope");
  });
});

describe("validate + runs read (Postgres)", () => {
  let cookie: string;
  let envId: string;

  beforeAll(async () => {
    cookie = await signup(`valrun-${SFX}@example.com`);
    if (!pgUp) return;
    const create = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "valrun",
      name: `def-${SFX}`,
      installCommands: ["pnpm install"],
      testCommands: ["pnpm test"],
    });
    expect(create.status).toBe(201);
    envId = ((await create.json()) as { id: string }).id;
  });

  it("404 on validating an unknown environment", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", `/api/environments/nonexistent-${SFX}/validate`, cookie, {});
    expect(res.status).toBe(404);
  });

  it("records a run and handles a failed dispatch (502 + run marked error)", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", `/api/environments/${envId}/validate`, cookie, {
      commit: "abc1234",
    });
    // MODAL_API_URL is unreachable in tests → dispatch fails → 502, but the run
    // was created first.
    expect(res.status).toBe(502);
    const body = (await res.json()) as { runId: string };
    expect(body.runId).toBeTruthy();

    const runs = (await (await withCookie("GET", `/api/environments/${envId}/runs`, cookie)).json()) as {
      id: string;
      status: string;
    }[];
    expect(runs.some((r) => r.id === body.runId)).toBe(true);

    const detail = await withCookie("GET", `/api/environments/${envId}/runs/${body.runId}`, cookie);
    expect(detail.status).toBe(200);
    const d = (await detail.json()) as {
      run: { id: string; status: string };
      events: { eventType: string }[];
    };
    expect(d.run.id).toBe(body.runId);
    expect(d.run.status).toBe("error"); // dispatch failed
    expect(d.events.map((e) => e.eventType)).toContain("environment.setup.started");
    expect(d.events.map((e) => e.eventType)).toContain("environment.setup.failed");
  });

  it("404 on a run id that doesn't exist", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("GET", `/api/environments/${envId}/runs/nope-${SFX}`, cookie);
    expect(res.status).toBe(404);
  });
});

describe("validation callback — HMAC + finalize", () => {
  function cbCtx(): AppContext {
    return { userId: "system:test", organizationId: `cbtenant-${SFX}-${crypto.randomUUID().slice(0, 6)}` };
  }
  async function seedRun(ctx: AppContext) {
    const profile = await withPgDb(conn!, (pg) =>
      createEnvironmentRepo(pg).create(ctx, {
        repoOwner: "acme",
        repoName: "cb",
        name: `def-${crypto.randomUUID().slice(0, 6)}`,
        testCommands: ["pnpm test"],
        buildCommands: ["pnpm build"],
      }),
    );
    const run = await withPgDb(conn!, (pg) =>
      createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).createRun(ctx, {
        profileId: profile.id,
        repoOwner: "acme",
        repoName: "cb",
        commitSha: "sha-cb",
      }),
    );
    return { profile, run };
  }
  function postCallback(token: string | null, body: unknown) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = token;
    return SELF.fetch("http://localhost/internal/environment-validation-callback", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  }

  it("rejects a missing/garbage HMAC token (401)", async () => {
    expect((await postCallback(null, { run_id: "x", tenant_id: "y" })).status).toBe(401);
    expect((await postCallback("Bearer not-a-token", { run_id: "x", tenant_id: "y" })).status).toBe(401);
  });

  it("finalizes a passing run and stamps the profile verified", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = cbCtx();
    const { profile, run } = await seedRun(ctx);
    const token = await generateModalToken(MODAL_SECRET);
    const res = await postCallback(token, {
      run_id: run.id,
      tenant_id: ctx.organizationId,
      report: passingReport(),
    });
    expect(res.status).toBe(200);
    const b = (await res.json()) as { ok: boolean; status: string; confidenceScore: number };
    expect(b.status).toBe("passed");
    expect(b.confidenceScore).toBeGreaterThan(0);

    const p = await withPgDb(conn!, (pg) => createEnvironmentRepo(pg).get(ctx, profile.id));
    expect(p?.validationStatus).toBe("verified");
    expect(p?.lastVerifiedCommit).toBe("sha-cb");
  });

  it("a wrong tenant_id cannot finalize another tenant's run (404)", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = cbCtx();
    const { run } = await seedRun(ctx);
    const token = await generateModalToken(MODAL_SECRET);
    const res = await postCallback(token, {
      run_id: run.id,
      tenant_id: `intruder-${SFX}`,
      report: passingReport(),
    });
    expect(res.status).toBe(404);
    // The real owner's run is untouched (still running).
    const owner = await postCallback(token, {
      run_id: run.id,
      tenant_id: ctx.organizationId,
      report: passingReport(),
    });
    expect(((await owner.json()) as { status: string }).status).toBe("passed");
  });

  it("is idempotent — a duplicate callback is a no-op", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = cbCtx();
    const { run } = await seedRun(ctx);
    const token = await generateModalToken(MODAL_SECRET);
    await postCallback(token, { run_id: run.id, tenant_id: ctx.organizationId, report: passingReport() });
    const second = await postCallback(token, {
      run_id: run.id,
      tenant_id: ctx.organizationId,
      // a different (failing) report must NOT override the terminal result
      report: { ...passingReport(), commands: [] },
    });
    expect(((await second.json()) as { status: string }).status).toBe("passed");
  });

  it("a failure callback marks the run errored without verifying the profile", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = cbCtx();
    const { profile, run } = await seedRun(ctx);
    const token = await generateModalToken(MODAL_SECRET);
    const res = await postCallback(token, {
      run_id: run.id,
      tenant_id: ctx.organizationId,
      failure: { status: "error", error: "sandbox crashed" },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("error");
    const p = await withPgDb(conn!, (pg) => createEnvironmentRepo(pg).get(ctx, profile.id));
    expect(p?.validationStatus).toBe("unverified");
  });
});
