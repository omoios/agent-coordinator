/**
 * Headless full-iteration harness — drives the system exactly as the chat UI
 * would, but over raw HTTP + WebSocket with NO browser and NO chat package.
 *
 * Proves you can do 100% of the messaging loop without the frontend:
 *   - auth handled programmatically (mint an API key — no UI login)
 *   - create a session over HTTP
 *   - open ONE persistent client WebSocket (what the UI holds)
 *   - send several prompts in sequence and receive each streamed back
 *   - FIFO ordering across turns, every event delivered, statuses correct
 *
 * Current adapters are the stubs (EchoCodingAgent + FakeProvider) in the real
 * DO/controller path, so each prompt echoes back word-by-word. The point is the
 * PLUMBING: a real multi-turn conversation works headlessly.
 *
 * Run: npx vitest run test/acceptance/headless-iteration --reporter=verbose
 */
import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "../helpers/auth";

const TURNS = [
  "alpha first request",
  "bravo second request",
  "charlie third request",
  "delta fourth request",
];

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** Resolve once a frame matching `pred` arrives, or null after `ms`. */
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

interface TurnResult {
  prompt: string;
  sent: string;          // posted messageId
  status: string;        // final DO message status
  tokens: string[];      // echoed token texts, in order
  reconstructed: string; // tokens joined
  sawComplete: boolean;
  raw: string[];         // raw WS frames for this turn (debug)
}

describe("headless full-iteration — no frontend, raw WS+HTTP", () => {
  let cookie = "", orgId = "", userId = "", apiKey = "", sessionId = "";
  let clientWs: WebSocket;
  const results: TurnResult[] = [];

  beforeAll(async () => {
    // ── Auth, programmatic — no UI login ───────────────────────
    const p = await signupPrincipal("headless");
    cookie = p.cookie; orgId = p.orgId; userId = p.userId;
    apiKey = await mintApiKey(cookie, ["sessions:connect", "sessions:write", "sessions:read"]);

    // ── Create a session over HTTP ─────────────────────────────
    const cr = await authFetch("POST", "/api/sessions", cookie, { title: "Headless Iteration" });
    expect(cr.status).toBe(201);
    sessionId = ((await cr.json()) as { id: string }).id;

    // ── Engage controller path + seed sandbox auth ─────────────
    const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${orgId}:${sessionId}`));
    await stub.fetch("http://localhost/?action=__set_runtime_mode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "controller" }),
    });
    await stub.fetch("http://localhost/?action=__init", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_owner: "acme", repo_name: "web", organization_id: orgId, sandbox_auth_token: "headless-token" }),
    });

    // ── Open ONE persistent client WS (what the UI holds) ──────
    const crWs = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(apiKey)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(crWs.status).toBe(101);
    clientWs = crWs.webSocket!;
    clientWs.accept();
  });

  it(`runs ${TURNS.length} sequential turns over one WebSocket`, { timeout: 30_000 }, async () => {
    for (const prompt of TURNS) {
      const tokens: string[] = [];
      const raw: string[] = [];
      const collector = (ev: MessageEvent) => {
        const d = typeof ev.data === "string" ? ev.data : "";
        if (!d) return;
        raw.push(d.slice(0, 160));
        try {
          const obj = JSON.parse(d) as Record<string, unknown>;
          const inner = (obj.event ?? obj) as { type?: string; text?: string; payload?: { text?: string } };
          if (inner.type === "token") {
            const t = inner.text ?? inner.payload?.text;
            if (typeof t === "string") tokens.push(t);
          }
        } catch { /* ignore */ }
      };
      clientWs.addEventListener("message", collector);

      // Send as the UI would: POST /messages.
      const pr = await authFetch("POST", `/api/sessions/${sessionId}/messages`, cookie, {
        author_id: userId, content: prompt,
      });
      expect(pr.status).toBe(201);
      const posted = (await pr.json()) as { id: string };

      // Wait for this turn's terminal event before the next (FIFO).
      const done = await waitForFrame(clientWs, (d) => d.includes("execution_complete"), 6000);
      await delay(150);
      clientWs.removeEventListener("message", collector);

      const gr = await authFetch("GET", `/api/sessions/${sessionId}/messages`, cookie);
      const msgs = (await gr.json()) as { id: string; status: string }[];
      const status = msgs.find((m) => m.id === posted.id)?.status ?? "MISSING";

      results.push({
        prompt, sent: posted.id, status, tokens, raw,
        reconstructed: tokens.join("").trim(),
        sawComplete: done !== null,
      });
    }

    clientWs.close();

    // ── Transcript ─────────────────────────────────────────────
    console.log(`\n╔═══════════════ HEADLESS CONVERSATION (no UI) ═══════════════╗`);
    console.log(`║ session=${sessionId.slice(0, 8)}…  turns=${results.length}                                  ║`);
    console.log(`╠═════════════════════════════════════════════════════════════╣`);
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      console.log(`║ turn ${i + 1}  →  "${r.prompt}"`);
      console.log(`║   echoed back: "${r.reconstructed}"`);
      console.log(`║   status=${r.status}  complete=${r.sawComplete}  tokens=${r.tokens.length}`);
    }
    console.log(`╚═════════════════════════════════════════════════════════════╝\n`);

    // ── Assertions: full iteration is correct ──────────────────
    expect(results.length).toBe(TURNS.length);
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      // each turn completed
      expect(r.sawComplete).toBe(true);
      expect(r.status).toBe("completed");
      // the echo reconstructs the prompt (word-for-word, order preserved)
      expect(r.reconstructed).toBe(r.prompt);
      // turns did not bleed into each other (each echo matches its OWN prompt)
      expect(r.reconstructed).not.toBe(results[(i + 1) % results.length].prompt);
    }
  });
});
