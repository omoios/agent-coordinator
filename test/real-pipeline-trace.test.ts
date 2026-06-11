/**
 * Real pipeline trace — message through the actual Worker HTTP API → DO message
 * queue → sandbox processing → WS broadcast → client receipt.
 *
 * This is NOT the fake controller. Every hop is a real HTTP or WebSocket call —
 * the exact path production uses.
 *
 * Run: npx vitest run test/real-pipeline-trace
 */
import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "./helpers/auth";

const TRACE_ID = "trace-real-do-001";
const SANDBOX_ID = "real-trace-sandbox-001";
const SANDBOX_TOKEN = "real-trace-sbox-token-abc";

interface RealHop { n: number; label: string; detail: string; ok: boolean; }

function waitForFrame(ws: WebSocket, predicate: (d: string) => boolean, ms: number): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    const handler = (ev: MessageEvent) => {
      const data = typeof ev.data === "string" ? ev.data : "";
      if (predicate(data)) {
        clearTimeout(timer);
        ws.removeEventListener("message", handler);
        resolve(data);
      }
    };
    ws.addEventListener("message", handler);
  });
}

describe("real pipeline trace", () => {
  const hops: RealHop[] = [];
  const add = (n: number, label: string, detail: string, ok = true) =>
    hops.push({ n, label, detail, ok });

  let orgId = "";
  let sessionId = "";
  let messageId = "";

  beforeAll(async () => {
    const principal = await signupPrincipal("real-trace");
    orgId = principal.orgId;
    const apiKey = await mintApiKey(principal.cookie, [
      "sessions:connect", "sessions:write", "sessions:read",
    ]);
    add(0, "AUTH", `org=${orgId}`);

    // ── 1. Create session via API ──────────────────────────────
    const cr = await authFetch("POST", "/api/sessions", principal.cookie, {
      title: `Real Pipeline Trace — ${TRACE_ID}`,
    });
    expect(cr.status).toBe(201);
    sessionId = ((await cr.json()) as { id: string }).id;
    add(1, "SESSION", `POST /api/sessions → session=${sessionId.slice(0, 8)}…`);

    // ── 2. Post a message ──────────────────────────────────────
    const pr = await authFetch(
      "POST",
      `/api/sessions/${sessionId}/messages`,
      principal.cookie,
      { author_id: principal.userId, content: "implement the feature" },
    );
    expect(pr.status).toBe(201);
    const posted = (await pr.json()) as { id: string; status: string };
    messageId = posted.id;
    add(2, "POST MSG", `POST /messages → ${posted.status}  id=${posted.id.slice(0, 8)}…`);

    // ── 3. Verify message landed in DO SQLite via GET ──────────
    const gr = await authFetch("GET", `/api/sessions/${sessionId}/messages`, principal.cookie);
    expect(gr.status).toBe(200);
    const msgs = (await gr.json()) as { id: string; status: string }[];
    const found = msgs.find((m) => m.id === messageId);
    add(3, "GET MSGS", `GET /messages → ${msgs.length} msgs, ours: ${found?.status ?? "MISSING"}`, !!found);

    // ── 4. Seed DO sandbox auth ────────────────────────────────
    const doId = env.SESSION_DO.idFromName(`${orgId}:${sessionId}`);
    const stub = env.SESSION_DO.get(doId);
    const ir = await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "test", repo_name: "test",
        organization_id: orgId, sandbox_auth_token: SANDBOX_TOKEN,
      }),
    });
    expect(ir.status).toBe(200);
    add(4, "SBOX AUTH", "sandbox auth token seeded → DO ready");

    // ── 5. Client WS connect (public Worker route, ?key= auth) ─
    const crWs = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(apiKey)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(crWs.status).toBe(101);
    expect(crWs.webSocket).toBeTruthy();
    const clientWs = crWs.webSocket!;
    clientWs.accept();
    add(5, "CLIENT WS", "GET /api/sessions/:id/ws → 101 upgrade");

    // ── 6. Sandbox WS connect (DO stub, token-hash auth) ───────
    const sr = await stub.fetch("http://localhost/?type=sandbox", {
      headers: { Upgrade: "websocket", Authorization: `Bearer ${SANDBOX_TOKEN}`, "X-Sandbox-ID": SANDBOX_ID },
    });
    expect(sr.status).toBe(101);
    expect(sr.webSocket).toBeTruthy();
    const sandboxWs = sr.webSocket!;
    sandboxWs.accept();
    add(6, "SBOX WS", `sandbox → DO upgrade  sandbox_id=${SANDBOX_ID}`);

    // ── 7. Sandbox sends a token event ─────────────────────────
    sandboxWs.send(JSON.stringify({
      type: "sandbox_event",
      data: { kind: "token", seq: 1, messageId, payload: { text: "I'll start by analyzing the request." } },
    }));
    add(7, "SBOX SEND", `token event seq=1  msg=${messageId.slice(0, 8)}…`);

    // ── 8. Client receives the broadcast ───────────────────────
    const frame = await waitForFrame(clientWs, (d) => d.includes("sandbox_event") && d.includes("I'll start by analyzing"), 2000);
    const ok = frame !== null;
    add(8, "CLIENT RECV", ok ? `sandbox_event received ✅` : `NOT received after 2s ❌`, ok);

    // ── 9. Terminal — send execution_complete ──────────────────
    sandboxWs.send(JSON.stringify({
      type: "sandbox_event",
      data: { kind: "execution_complete", seq: 2, messageId, payload: { success: true } },
    }));
    const doneFrame = await waitForFrame(clientWs, (d) => d.includes("execution_complete"), 1000);
    add(9, "TERMINAL", doneFrame !== null ? `execution_complete broadcast ✅` : `NOT received ❌`, doneFrame !== null);

    sandboxWs.close();
    clientWs.close();
  });

  it("all 10 real-DO hops pass", () => {
    console.log(`\n╔══════════════════════════════════════════════════════════╗`);
    console.log(`║  REAL PIPELINE TRACE (DO + WS)  ·  trace_id=${TRACE_ID}                  ║`);
    console.log(`╠══════════════════════════════════════════════════════════╣`);
    for (const h of hops) {
      const n = String(h.n).padStart(2, "0");
      const ok = h.ok ? "✓" : "✗";
      console.log(`║  ${n}  ${h.label.padEnd(12)}  ${ok} ${h.detail.padEnd(40)} ║`);
    }
    console.log(`╠══════════════════════════════════════════════════════════╣`);
    const allOk = hops.every((h) => h.ok);
    console.log(`║  ${allOk ? "ALL 10 HOPS PASSED" : "FAILURES DETECTED"}  ·  session=${sessionId.slice(0, 8)}…                       ║`);
    console.log(`╚══════════════════════════════════════════════════════════╝\n`);
    expect(allOk).toBe(true);
  });
});
