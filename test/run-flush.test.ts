import { env } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";

/**
 * T1 — durable run record. A terminal transition (execution_complete / stop /
 * delete) must snapshot the session into a queryable run record: tenant, repo,
 * actor/api-key attribution, status, model spend, and the ordered event log.
 *
 * The Workers test pool has no Hyperdrive binding, so the real flush
 * (flushRunToPostgres) no-ops here — the actual Postgres write is verified
 * against the local acdev stack. This test exercises the run-record BUILDER
 * (the exact mapping the flush serializes) via the dev-gated `__flush_preview`
 * action after driving the real WS event path that the terminal flush hooks.
 */

const NAMESPACE = "run-flush-test";
const TOKEN = "run-flush-bridge-token";
const SANDBOX_ID = "sb-run-flush-1";

function getStub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(NAMESPACE));
}

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

async function openSandboxWebSocket(stub: DurableObjectStub): Promise<WebSocket> {
  const res = await stub.fetch("http://do/?type=sandbox", {
    headers: {
      Upgrade: "websocket",
      Authorization: `Bearer ${TOKEN}`,
      "X-Sandbox-ID": SANDBOX_ID,
    },
  });
  if (res.status !== 101 || !res.webSocket) {
    throw new Error(`sandbox WS upgrade failed: ${res.status} ${await res.text()}`);
  }
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

interface RunRecord {
  run: {
    runId: string;
    tenantId: string;
    repoOwner: string | null;
    repoName: string | null;
    baseBranch: string | null;
    actorUserId: string | null;
    apiKeyId: string | null;
    status: string;
    prUrl: string | null;
    modelSpendUsd: number;
    sandboxProvider: string;
    runtimeMs: number;
  };
  events: { type: string; seq: number; data: string | null }[];
}

async function previewRun(stub: DurableObjectStub, status: string): Promise<RunRecord> {
  const res = await stub.fetch(`http://do/?action=__flush_preview&status=${status}`, {
    method: "POST",
  });
  expect(res.status).toBe(200);
  return (await res.json()) as RunRecord;
}

describe("T1 durable run record", () => {
  beforeEach(async () => {
    const stub = getStub();
    // Seed the sandbox auth hash + ready status (test-only path).
    await stub.fetch("http://do/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "octo",
        repo_name: "widget",
        sandbox_auth_token: TOKEN,
      }),
    });
    // Overwrite the same session row via the PRODUCTION init path so the run
    // carries real tenant + actor + api-key attribution (same id → one row).
    await stub.fetch("http://do/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: "test-session",
        organization_id: "org-flush",
        title: "flush run",
        repo_owner: "octo",
        repo_name: "widget",
        base_branch: "main",
        model: "anthropic/claude",
        actor_user_id: "user-abc",
        api_key_id: "key-123",
      }),
    });
  });

  it("builds a run record with full attribution, cost and ordered events", async () => {
    const stub = getStub();
    const ws = await openSandboxWebSocket(stub);

    // step_finish carries the per-step model spend (accumulated into the run).
    ws.send(
      JSON.stringify({
        type: "step_finish",
        cost: 0.0123,
        provider: "anthropic",
        model: "claude",
        messageId: "msg-1",
      }),
    );
    // execution_complete is a terminal transition — it triggers the real flush
    // (a no-op without Hyperdrive) and persists the event.
    ws.send(JSON.stringify({ type: "execution_complete", success: true, messageId: "msg-1" }));

    await delay(200);

    const { run, events } = await previewRun(stub, "completed");

    // Attribution: the headline of the durable run record.
    expect(run.runId).toBe("test-session");
    expect(run.tenantId).toBe("org-flush");
    expect(run.actorUserId).toBe("user-abc");
    expect(run.apiKeyId).toBe("key-123");
    expect(run.repoOwner).toBe("octo");
    expect(run.repoName).toBe("widget");
    expect(run.baseBranch).toBe("main");

    // Status reflects the terminal reason; provider is hardwired for v1.
    expect(run.status).toBe("completed");
    expect(run.sandboxProvider).toBe("modal");
    expect(run.runtimeMs).toBeGreaterThanOrEqual(0);

    // Cost: the step_finish spend was accumulated and surfaced as model spend.
    expect(run.modelSpendUsd).toBeCloseTo(0.0123, 6);

    // Event log: both events captured, ordered, with monotonic seq.
    const types = events.map((e) => e.type);
    expect(types).toContain("step_finish");
    expect(types).toContain("execution_complete");
    const stepIdx = types.indexOf("step_finish");
    const doneIdx = types.indexOf("execution_complete");
    expect(stepIdx).toBeLessThan(doneIdx);
    events.forEach((e, i) => expect(e.seq).toBe(i));

    ws.close();
  });

  it("reflects the flush reason in the run status (stopped vs deleted)", async () => {
    const stub = getStub();
    const stopped = await previewRun(stub, "stopped");
    expect(stopped.run.status).toBe("stopped");
    expect(stopped.run.tenantId).toBe("org-flush");

    const deleted = await previewRun(stub, "deleted");
    expect(deleted.run.status).toBe("deleted");
  });

  // The inactivity watchdog is the ONLY teardown path for a run that never
  // reached a clean terminal transition (sandbox died/went stale, no
  // execution_complete / stop / delete ever fired). Before the fix it pruned
  // the in-DO history WITHOUT flushing, so the run died with the DO and was
  // never queryable — defeating "survives DO reclamation". This proves the
  // alarm now flushes such a run with status "reclaimed".
  it("flushes the run on inactivity reclamation (no clean terminal transition)", async () => {
    const stub = getStub();

    async function flushStats(): Promise<{
      flushAttempts: number;
      lastFlushStatus: string | null;
    }> {
      const res = await stub.fetch("http://do/?action=__flush_stats", {
        method: "POST",
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        flushAttempts: number;
        lastFlushStatus: string | null;
      };
    }

    // Force the sandbox to a non-alive status (beforeEach's __init left it
    // 'ready'). A dead/failed sandbox + no in-flight processing is exactly the
    // reclamation arm of the inactivity branch — not the snapshot arm.
    await stub.fetch("http://do/?action=__set_sandbox_status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "failed" }),
    });

    const before = await flushStats();

    // idle_ms backdates lastActivity beyond the 30-min inactivity threshold in
    // the same request, so the watchdog's inactivity branch fires deterministically
    // (fetch() resets lastActivity on entry, so a separate request can't do this).
    await stub.fetch("http://do/?action=__trigger_alarm&idle_ms=1860000", {
      method: "POST",
    });
    await delay(200);

    const after = await flushStats();
    expect(after.flushAttempts).toBe(before.flushAttempts + 1);
    expect(after.lastFlushStatus).toBe("reclaimed");

    // And the run record it would persist carries the reclaimed status with
    // intact tenant attribution — i.e. it is genuinely queryable post-teardown.
    const { run } = await previewRun(stub, "reclaimed");
    expect(run.status).toBe("reclaimed");
    expect(run.tenantId).toBe("org-flush");
    expect(run.runId).toBe("test-session");
  });
});
