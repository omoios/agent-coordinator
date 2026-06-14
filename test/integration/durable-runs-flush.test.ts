/**
 * Integration test: the durable-run flush WRITES agent_runs + agent_run_events
 * to Postgres on a terminal transition, with correct tenant/cost attribution and
 * an ordered event log — and is idempotent on re-flush.
 *
 * This closes the sole CI gap flagged in docs/PORTFOLIO-CLOSEOUT.md (Block 3 /
 * T3.1). The existing run-flush.test.ts proves the record BUILDER (buildRunRecord)
 * via __flush_preview but never touches PG, because RUN_FLUSH_DISABLED=1 is set in
 * the vitest pool (a real per-flush pg connection on every terminal transition
 * across the suite would exhaust ephemeral ports). This test drives the real
 * terminal transition, then forces the REAL producer write through the
 * prod-gated __flush_now seam and asserts the rows the PRODUCER landed.
 *
 * Production lines under test (deleting any turns this RED):
 *   - src/do/session-do.ts:667-668       terminal handler calls flushRunToPostgres
 *   - src/do/session/run-record.ts:96-179 buildRunRecord (the attributed snapshot)
 *   - src/do/session/run-record.ts:210-240 the real transaction + upsert + event-replace
 *   - src/db/pg/schema.ts                 agentRuns / agentRunEvents definitions
 *
 * Constraint: TEST-ONLY. __flush_now is hard-gated to local by the __-prefix
 * debug-action gate (session-do.ts:1057) — unreachable in production.
 */

import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { signupPrincipal, authFetch } from "../helpers/auth";
import { withPgDb } from "../../src/db/pg/client";
import { agentRuns, agentRunEvents } from "../../src/db/pg/schema";
import { eq } from "drizzle-orm";

const SFX = "flush-" + crypto.randomUUID().slice(0, 8);
// handleInit (__init) hardcodes the session id to "test-session" and getSession()
// is SELECT ... LIMIT 1, so the run id is fixed. Both init writers must target it
// for attribution (api_key_id) to land on the row buildRunRecord reads. Isolation
// comes from the global TRUNCATE + afterAll cleanup; __flush_now is the suite's
// only real agent_runs writer (RUN_FLUSH_DISABLED=1 disables all others).
const RUN_ID = "test-session";
const ACTOR_USER = `${SFX}-actor`;
const API_KEY_ID = `${SFX}-apikey`;
const REPO_OWNER = "test-owner";
const REPO_NAME = "test-repo";
const BASE_BRANCH = "main";
const MODEL = "testprovider/test-model";
const TEST_COST = 0.0123;

const CONN = (env as unknown as { HYPERDRIVE: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

describe("T3.1 -- durable-run flush writes agent_runs + agent_run_events to Postgres", () => {
  let cookie: string;
  let orgId: string;
  let sessionId: string;

  beforeAll(async () => {
    // A real signup => a PG-backed org (the tenant the run is attributed to).
    const principal = await signupPrincipal(`flush-${SFX}`);
    cookie = principal.cookie;
    orgId = principal.orgId;

    const createRes = await authFetch("POST", "/api/sessions", cookie, {
      title: "Durable Flush Test Session",
    });
    expect(createRes.status).toBe(201);
    sessionId = ((await createRes.json()) as { id: string }).id;
  });

  afterAll(async () => {
    // Keep the shared test PG clean even if an assertion fails mid-test.
    if (!CONN) return;
    await withPgDb(CONN, async (db) => {
      await db.delete(agentRunEvents).where(eq(agentRunEvents.runId, RUN_ID));
      await db.delete(agentRuns).where(eq(agentRuns.runId, RUN_ID));
    });
  });

  it("lands an attributed run + ordered event log via the real flush, idempotently", async () => {
    expect(CONN).toBeTruthy();

    const stub = env.SESSION_DO.get(
      env.SESSION_DO.idFromName(`${orgId}:${sessionId}`),
    );

    // Seed the sandbox auth hash (test-only) and capture the bridge token.
    const initRes = await stub.fetch("http://do/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: REPO_OWNER,
        repo_name: REPO_NAME,
        base_branch: BASE_BRANCH,
        organization_id: orgId,
        model: MODEL,
        actor_user_id: ACTOR_USER,
      }),
    });
    expect(initRes.status).toBe(200);
    const TOKEN = ((await initRes.json()) as { raw_token: string }).raw_token;

    // Production init path => the session row carries real tenant/actor/api-key
    // attribution. session_id becomes agent_runs.run_id, so make it unique.
    const prodInitRes = await stub.fetch("http://do/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: RUN_ID,
        organization_id: orgId,
        title: "Durable Flush Test Session",
        repo_owner: REPO_OWNER,
        repo_name: REPO_NAME,
        base_branch: BASE_BRANCH,
        model: MODEL,
        actor_user_id: ACTOR_USER,
        api_key_id: API_KEY_ID,
      }),
    });
    expect(prodInitRes.status).toBe(200);

    // Real sandbox WebSocket => the production event-delivery path.
    const wsRes = await stub.fetch("http://do/?type=sandbox", {
      headers: {
        Upgrade: "websocket",
        Authorization: `Bearer ${TOKEN}`,
        "X-Sandbox-ID": "sb-" + SFX,
      },
    });
    expect(wsRes.status).toBe(101);
    expect(wsRes.webSocket).toBeTruthy();
    const ws = wsRes.webSocket!;
    ws.accept();

    // step_finish accumulates cost; execution_complete is the terminal
    // transition that invokes flushRunToPostgres (session-do.ts:667-668).
    ws.send(
      JSON.stringify({
        type: "step_finish",
        cost: TEST_COST,
        provider: "test",
        model: MODEL,
        messageId: "msg-1",
      }),
    );
    ws.send(
      JSON.stringify({ type: "execution_complete", success: true, messageId: "msg-1" }),
    );
    // ts-no-test-timers exception: the flush is dispatched via workerd's
    // ctx.waitUntil (platform background work) after the DO asynchronously
    // processes the WS execution_complete frame. There is no in-test promise or
    // event the handler exposes to await, and vi.useFakeTimers() cannot advance
    // workerd's real background-work clock — a small real settle is required.
    await delay(500);

    // The terminal transition must have INVOKED the flush. RED if the
    // execution_complete handler stops calling flushRunToPostgres.
    const statsRes = await stub.fetch("http://do/?action=__flush_stats", {
      method: "POST",
    });
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      flushAttempts: number;
      lastFlushStatus: string | null;
    };
    expect(stats.flushAttempts).toBeGreaterThanOrEqual(1);
    expect(stats.lastFlushStatus).toBe("completed");

    // Force the REAL flush against the test PG (the pool disables it suite-wide).
    // Exercises run-record.ts:210-240 -- the actual transaction/upsert/event-replace
    // against the DO's real SQLite state. RED if that write block is removed.
    const flushRes = await stub.fetch(
      "http://do/?action=__flush_now&status=completed",
      { method: "POST" },
    );
    expect(flushRes.status).toBe(200);
    const fb = (await flushRes.json()) as {
      flushed: boolean;
      hasConn: boolean;
      runId: string | null;
      events: number;
    };
    expect(fb).toMatchObject({ flushed: true, hasConn: true, runId: RUN_ID });
    expect(fb.events).toBeGreaterThanOrEqual(2);

    // Assert the rows the PRODUCER wrote (not the test).
    await withPgDb(CONN, async (db) => {
      const runRows = await db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.runId, RUN_ID));
      expect(runRows).toHaveLength(1);
      const row = runRows[0];

      // Tenant attribution: the real signup org, never a placeholder/default.
      expect(row.tenantId).toBe(orgId);
      expect(row.tenantId).not.toBe("");

      // Identity + attribution carried from the production /init path.
      expect(row.runId).toBe(RUN_ID);
      expect(row.repoOwner).toBe(REPO_OWNER);
      expect(row.repoName).toBe(REPO_NAME);
      expect(row.baseBranch).toBe(BASE_BRANCH);
      expect(row.actorUserId).toBe(ACTOR_USER);
      expect(row.apiKeyId).toBe(API_KEY_ID);

      // Terminal status + provider + accumulated spend.
      expect(row.status).toBe("completed");
      expect(row.sandboxProvider).toBe("modal");
      expect(row.modelSpendUsd).toBeCloseTo(TEST_COST, 6);
      expect(Number(row.runtimeMs)).toBeGreaterThanOrEqual(0);

      // Ordered, typed, tenant-tagged event log.
      const events = await db
        .select()
        .from(agentRunEvents)
        .where(eq(agentRunEvents.runId, RUN_ID))
        .orderBy(agentRunEvents.seq);
      expect(events.length).toBeGreaterThanOrEqual(2);
      const types = events.map((e) => e.type);
      expect(types).toContain("step_finish");
      expect(types).toContain("execution_complete");
      for (let i = 1; i < events.length; i++) {
        expect(events[i].seq).toBeGreaterThan(events[i - 1].seq);
      }
      for (const ev of events) expect(ev.tenantId).toBe(orgId);
    });

    const eventCountAfterFirst = await withPgDb(CONN, async (db) =>
      (
        await db
          .select()
          .from(agentRunEvents)
          .where(eq(agentRunEvents.runId, RUN_ID))
      ).length,
    );

    // Idempotency: re-flushing the same run UPSERTS (no duplicate run row) and
    // REPLACES the event log (no duplicate events) -- exercises onConflictDoUpdate
    // + the event delete/re-insert in run-record.ts:234-238.
    const reflush = await stub.fetch(
      "http://do/?action=__flush_now&status=completed",
      { method: "POST" },
    );
    expect(reflush.status).toBe(200);

    await withPgDb(CONN, async (db) => {
      const runRows = await db
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.runId, RUN_ID));
      expect(runRows).toHaveLength(1); // upsert, not a second insert
      const events = await db
        .select()
        .from(agentRunEvents)
        .where(eq(agentRunEvents.runId, RUN_ID));
      expect(events.length).toBe(eventCountAfterFirst); // replaced, not appended
    });

    ws.close();
  });
});
