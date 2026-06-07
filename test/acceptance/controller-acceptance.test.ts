/**
 * End-to-end acceptance — controller path through the REAL Durable Object.
 *
 * Every scenario drives the actual system: real HTTP API, real WebSocket,
 * real DO message queue, real DoAgentController (SANDBOX_RUNTIME=controller),
 * real SqlEventSink → DoEventBroadcaster. No Modal, no network, but NOT fakes
 * at the transport/DO layer — this is the cutover pipeline itself.
 *
 * Three scenarios, each in its own fresh session (so a disruption seam is set
 * before the controller builds):
 *   1. healthy        — message → token stream → completed
 *   2. agent-error    — agent.error seam → throws mid-stream → message failed
 *   3. provider-fail  — provider.create seam → spawn throws → message failed
 *
 * The final `it` prints a TRACE_DATA_START/END block of REAL captured hops +
 * events; `npm run trace:capture` extracts it to the cutover guide's
 * traces.json so the Traces page shows real runs, not animations.
 */
import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "../helpers/auth";

interface Hop { n: number; label: string; detail: string; ok: boolean; }
interface TraceEvent { kind: string; detail: string; }
interface TraceRecord {
  scenario: string;
  title: string;
  sessionId: string;
  messageId: string;
  finalStatus: string;
  result: "pass" | "fail";
  hops: Hop[];
  events: TraceEvent[];
}

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function waitForFrame(ws: WebSocket, pred: (d: string) => boolean, ms: number): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const timer = setTimeout(() => resolve(null), ms);
  const handler = (ev: MessageEvent) => {
    const d = typeof ev.data === "string" ? ev.data : "";
    if (pred(d)) {
      clearTimeout(timer);
      ws.removeEventListener("message", handler);
      resolve(d);
    }
  };
  ws.addEventListener("message", handler);
  return promise;
}

function parseFrame(raw: string): TraceEvent {
  try {
    const obj = JSON.parse(raw) as { type?: string; event?: { type?: string } };
    if (obj.type === "sandbox_event" && obj.event) {
      return { kind: obj.event.type ?? "sandbox_event", detail: JSON.stringify(obj.event).slice(0, 120) };
    }
    return { kind: obj.type ?? "unknown", detail: raw.slice(0, 120) };
  } catch {
    return { kind: "raw", detail: raw.slice(0, 120) };
  }
}

describe("acceptance — controller path end-to-end (real DO)", () => {
  let cookie = "", orgId = "", userId = "", apiKey = "";
  const captured: TraceRecord[] = [];

  beforeAll(async () => {
    const p = await signupPrincipal("accept");
    cookie = p.cookie; orgId = p.orgId; userId = p.userId;
    apiKey = await mintApiKey(cookie, ["sessions:connect", "sessions:write", "sessions:read"]);
  });

  async function runScenario(opts: {
    scenario: string;
    title: string;
    content: string;
    seams: string[];          // [] = healthy
    expectStatus: string;     // "completed" | "failed"
    expectTokens: boolean;
  }): Promise<TraceRecord> {
    const hops: Hop[] = [];
    const add = (n: number, label: string, detail: string, ok = true) => hops.push({ n, label, detail, ok });

    // 1. Create a fresh session (own DO) so the seam is set before the build.
    const cr = await authFetch("POST", "/api/sessions", cookie, { title: opts.title });
    const sessionId = ((await cr.json()) as { id: string }).id;
    add(1, "SESSION", `POST /api/sessions → ${sessionId.slice(0, 8)}…`, cr.status === 201);

    const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${orgId}:${sessionId}`));

    // 2. Engage the controller path (NEW), not the old Modal spawn.
    await stub.fetch("http://localhost/?action=__set_runtime_mode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "controller" }),
    });
    add(2, "CONTROLLER", "SANDBOX_RUNTIME=controller (NEW path)");

    // 3. Set (or clear) disruption seams BEFORE the controller builds.
    await stub.fetch("http://localhost/?action=__set_disruption", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seams: opts.seams }),
    });
    add(3, "DISRUPT", opts.seams.length ? `seam armed: ${opts.seams.join(",")}` : "none (healthy)");

    // 4. Seed sandbox auth so the DO is ready.
    await stub.fetch("http://localhost/?action=__init", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_owner: "acme", repo_name: "web", organization_id: orgId, sandbox_auth_token: "accept-token" }),
    });
    add(4, "INIT", "sandbox auth seeded");

    // 5. Client WS connects first so it sees the broadcast.
    const crWs = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(apiKey)}`,
      { headers: { Upgrade: "websocket" } },
    );
    const clientWs = crWs.webSocket!;
    clientWs.accept();
    add(5, "CLIENT WS", "connected before dispatch", crWs.status === 101);

    const frames: string[] = [];
    clientWs.addEventListener("message", (ev: MessageEvent) => {
      const d = typeof ev.data === "string" ? ev.data : "";
      if (d.includes("token") || d.includes("execution_complete") || d.includes("sandbox_event") || d.includes("prompt")) {
        frames.push(d);
      }
    });

    // 6. Post the message — controller dispatches on creation.
    const pr = await authFetch("POST", `/api/sessions/${sessionId}/messages`, cookie, {
      author_id: userId, content: opts.content,
    });
    const posted = (await pr.json()) as { id: string; status: string };
    add(6, "POST MSG", `id=${posted.id.slice(0, 8)}…  enqueued=${posted.status}`, pr.status === 201);

    // 7. Wait for a terminal frame, then drain.
    await waitForFrame(clientWs, (d) => d.includes("execution_complete"), 6000);
    await delay(800);
    clientWs.close();

    // 8. Verify the message's final status in the DO.
    const gr = await authFetch("GET", `/api/sessions/${sessionId}/messages`, cookie);
    const msgs = (await gr.json()) as { id: string; status: string }[];
    const finalStatus = msgs.find((m) => m.id === posted.id)?.status ?? "MISSING";
    const events = frames.map(parseFrame);
    const gotTokens = events.some((e) => e.kind === "token");

    const statusOk = finalStatus === opts.expectStatus;
    const tokensOk = gotTokens === opts.expectTokens;
    add(7, "EVENTS", `${events.length} frames  tokens=${gotTokens}`, tokensOk);
    add(8, "VERIFY", `status=${finalStatus} (want ${opts.expectStatus})`, statusOk);

    const rec: TraceRecord = {
      scenario: opts.scenario, title: opts.title, sessionId, messageId: posted.id,
      finalStatus, result: statusOk ? "pass" : "fail", hops, events,
    };
    captured.push(rec);

    // Per-scenario console trace
    console.log(`\n── ${opts.scenario} ──  session=${sessionId.slice(0, 8)}…  status=${finalStatus}  events=${events.length}`);
    for (const h of hops) console.log(`   ${String(h.n).padStart(2)} ${h.ok ? "✓" : "✗"} ${h.label.padEnd(11)} ${h.detail}`);
    return rec;
  }

  it("healthy: message → token stream → completed", { timeout: 15_000 }, async () => {
    const rec = await runScenario({
      scenario: "healthy", title: "Healthy run — controller streams tokens",
      content: "implement /login", seams: [], expectStatus: "completed", expectTokens: true,
    });
    expect(rec.finalStatus).toBe("completed");
    expect(rec.events.some((e) => e.kind === "token")).toBe(true);
  });

  it("agent-error: throws mid-stream → message failed", { timeout: 15_000 }, async () => {
    const rec = await runScenario({
      scenario: "agent-error", title: "Forced error — CodingAgent throws mid-stream",
      content: "trigger agent failure", seams: ["agent.error"], expectStatus: "failed", expectTokens: true,
    });
    expect(rec.finalStatus).toBe("failed");
  });

  it("provider-fail: spawn throws → message failed", { timeout: 15_000 }, async () => {
    const rec = await runScenario({
      scenario: "provider-fail", title: "Forced error — SandboxProvider.create throws",
      content: "trigger spawn failure", seams: ["provider.create"], expectStatus: "failed", expectTokens: false,
    });
    expect(rec.finalStatus).toBe("failed");
  });

  it("emit real trace data for the cutover guide", () => {
    const payload = {
      capturedAt: new Date().toISOString(),
      source: "test/acceptance/controller-acceptance.test.ts",
      path: "real DO + DoAgentController (SANDBOX_RUNTIME=controller) — real WebSocket, real D1, fake sandbox/agent adapters only",
      traces: captured,
    };
    console.log("TRACE_DATA_START");
    console.log(JSON.stringify(payload, null, 2));
    console.log("TRACE_DATA_END");
    expect(captured.length).toBe(3);
  });
});
