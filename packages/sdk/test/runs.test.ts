import { describe, it, expect } from "vitest";
import { AgentCoordinator } from "../src/index.js";
import type { RunDetail, RunRow } from "../src/types.js";

/**
 * Unit test for the RunsResource wire contract, using the supported `fetch`
 * injection seam (ClientOptions.fetch). Verifies the URLs, the x-api-key
 * header, and that responses pass through typed — no live server needed.
 */

interface Call {
  url: string;
  method: string;
  apiKey: string | null;
}

function clientWith(handler: (url: string) => Response) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    calls.push({
      url,
      method: (init.method ?? "GET").toUpperCase(),
      apiKey: new Headers(init.headers).get("x-api-key"),
    });
    return handler(url);
  }) as unknown as typeof fetch;
  const client = new AgentCoordinator({ apiKey: "k-test", url: "https://cp.test", fetch: fakeFetch });
  return { client, calls };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const RUN: RunRow = {
  runId: "run-1",
  tenantId: "org-1",
  repoOwner: "octo",
  repoName: "demo",
  baseBranch: "main",
  actorUserId: "user-1",
  apiKeyId: "key-1",
  status: "completed",
  prUrl: null,
  testsStatus: null,
  runtimeMs: 4200,
  modelSpendUsd: 1.25,
  sandboxProvider: "modal",
  traceId: "trace-1",
  createdAt: "2026-06-02T00:00:00.000Z",
  updatedAt: "2026-06-02T00:01:00.000Z",
};

describe("RunsResource", () => {
  it("list() GETs /api/runs with the api key and returns the rows", async () => {
    const { client, calls } = clientWith(() => json([RUN]));
    const rows = await client.runs.list();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://cp.test/api/runs");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].apiKey).toBe("k-test");
    expect(rows).toHaveLength(1);
    expect(rows[0].runId).toBe("run-1");
    expect(rows[0].modelSpendUsd).toBe(1.25);
  });

  it("get(id) GETs /api/runs/:id (url-encoded) and returns the detail + events", async () => {
    const detail: RunDetail = {
      ...RUN,
      events: [
        { id: 1, runId: "run-1", tenantId: "org-1", type: "step_finish", data: "{}", seq: 0, createdAt: "2026-06-02T00:00:30.000Z" },
        { id: 2, runId: "run-1", tenantId: "org-1", type: "execution_complete", data: "{}", seq: 1, createdAt: "2026-06-02T00:01:00.000Z" },
      ],
    };
    const { client, calls } = clientWith(() => json(detail));
    const got = await client.runs.get("run/1");
    expect(calls[0].url).toBe("https://cp.test/api/runs/run%2F1");
    expect(got.runId).toBe("run-1");
    expect(got.events.map((e) => e.seq)).toEqual([0, 1]);
  });

  it("fetch(id) is an alias of get(id)", async () => {
    const { client, calls } = clientWith(() => json({ ...RUN, events: [] }));
    await client.runs.fetch("run-1");
    expect(calls[0].url).toBe("https://cp.test/api/runs/run-1");
  });

  it("approve(id) POSTs the decision to /api/runs/:id/approval", async () => {
    const { client, calls } = clientWith(() =>
      json({ id: 1, runId: "run-1", tenantId: "org-1", decision: "approved", comment: "lgtm", createdAt: "2026-06-02T00:02:00.000Z" }),
    );
    const approval = await client.runs.approve("run-1", { decision: "approved", comment: "lgtm" });
    expect(calls[0].url).toBe("https://cp.test/api/runs/run-1/approval");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].apiKey).toBe("k-test");
    expect(approval.decision).toBe("approved");
  });
});
