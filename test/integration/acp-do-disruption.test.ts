/**
 * ACP-mode DISRUPTION — the load-bearing T2 gate. A prompt runs through the REAL
 * SessionDO driven by a REAL (droppable) sandbox WebSocket speaking ACP over the
 * durable transport. Mid-run the sandbox WS is dropped; the sandbox re-dials, the
 * DO `rebind`s, and the run STILL reaches a single `execution_complete` — no loss,
 * no dup. This is the ACP analog of `controller-mode-disruption`: it proves the
 * durable transport's headline guarantee THROUGH the production DO, not in isolation.
 *
 * Discriminator: the fake sandbox echoes a `[SANDBOX]` marker the in-DO echo path
 * cannot produce — so this is RED until the DO actually routes sandbox frames into
 * `CfWsFrameTransport.feed`. Built on the naive `cfWsToStream` the drop would close
 * the ACP readable and the prompt would never resolve (terminal lost) → also RED.
 *
 * @rule R28 — at-least-once / the run survives a mid-flight sandbox reconnect
 */
import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "../helpers/auth";
// Sub-paths (NOT the barrel) — the barrel pulls the node-only stdio transport,
// which the Workers pool can't load. client + acp-router are node-free.
import { createAcpRouter } from "@agent-coordinator/acp-client/acp-router";
import { DurableFrameTransport, type FrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";

const SANDBOX_TOKEN = "acp-disruption-token";
const SANDBOX_ID = "acp-disruption-sandbox";

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/**
 * A reconnecting raw FrameTransport for the FAKE SANDBOX side: each `connect()`
 * re-dials the DO's `?type=sandbox` WS (the durable wrapper calls this on a drop).
 * `dropNow()` closes the current socket abnormally to simulate a transient drop.
 */
class ReconnectingSandboxRaw implements FrameTransport {
  #ws?: WebSocket;
  #onFrame?: (f: unknown) => void;
  #onClose?: (i: { code: number }) => void;
  constructor(private readonly dial: () => Promise<WebSocket>) {}
  async connect(): Promise<void> {
    const ws = await this.dial();
    this.#ws = ws;
    ws.addEventListener("message", (ev: MessageEvent) => {
      try {
        this.#onFrame?.(JSON.parse(ev.data as string));
      } catch {
        /* non-JSON noise */
      }
    });
    ws.addEventListener("close", (ev: CloseEvent) => this.#onClose?.({ code: ev.code }));
  }
  async send(frame: unknown): Promise<void> {
    this.#ws?.send(JSON.stringify(frame));
  }
  onFrame(handler: (f: unknown) => void): void {
    this.#onFrame = handler;
  }
  onClose(handler: (i: { code: number }) => void): void {
    this.#onClose = handler;
  }
  async close(): Promise<void> {
    this.#ws?.close(1000);
  }
  /**
   * Simulate a transient network drop. Closing our OWN socket lets the DO's server
   * end see a remote close, but workerd does NOT fire a local `close` event for a
   * self-initiated close — so we also drive `#onClose` directly to mimic a real
   * sandbox's node-`ws` detecting the drop and reconnecting (the durable wrapper
   * then re-dials via connect()).
   */
  dropNow(): void {
    const ws = this.#ws;
    this.#ws = undefined;
    ws?.close(4000, "simulated transient drop");
    this.#onClose?.({ code: 4000 });
  }
}

interface ParsedEvent {
  type: string;
  event?: { type?: string; text?: string; success?: boolean };
}

describe("acp-mode disruption — sandbox WS drops mid-run, run still completes once", () => {
  let cookie: string;
  let orgId: string;
  let apiKey: string;
  let sessionId: string;

  beforeAll(async () => {
    const principal = await signupPrincipal("acp-disrupt");
    cookie = principal.cookie;
    orgId = principal.orgId;
    apiKey = await mintApiKey(cookie, ["sessions:connect"]);
    const createRes = await authFetch("POST", "/api/sessions", cookie, { title: "ACP Disruption" });
    expect(createRes.status).toBe(201);
    sessionId = ((await createRes.json()) as { id: string }).id;
  });

  it("re-delivers the terminal exactly once across a mid-run sandbox reconnect", async () => {
    const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${orgId}:${sessionId}`));

    // 1. Init the DO with a sandbox auth token + flip into ACP mode.
    const initRes = await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "acme",
        repo_name: "web",
        organization_id: orgId,
        model: "openai/gpt-4o",
        sandbox_auth_token: SANDBOX_TOKEN,
      }),
    });
    expect(initRes.status).toBe(200);

    const modeRes = await stub.fetch("http://localhost/?action=__set_runtime_mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "acp" }),
    });
    expect(((await modeRes.json()) as { mode: string }).mode).toBe("acp");

    // 2. Stand up the FAKE SANDBOX: a real, reconnecting sandbox WS that speaks ACP
    //    over the durable transport and echoes the prompt with a [SANDBOX] marker.
    let dialCount = 0;
    const raw = new ReconnectingSandboxRaw(async () => {
      dialCount++;
      const res = await stub.fetch("http://localhost/?type=sandbox", {
        headers: {
          Upgrade: "websocket",
          Authorization: `Bearer ${SANDBOX_TOKEN}`,
          "X-Sandbox-ID": SANDBOX_ID,
        },
      });
      if (res.status !== 101 || !res.webSocket) throw new Error(`sandbox upgrade failed: ${res.status}`);
      const ws = res.webSocket;
      ws.accept();
      return ws;
    });
    const sandboxDurable = new DurableFrameTransport(raw, { isCritical: acpIsCritical, sleep: async () => {} });
    await sandboxDurable.connect();
    const router = createAcpRouter({
      send: (msg) => void sandboxDurable.send(msg),
      // Slow, marked echo: the [SANDBOX] prefix proves the sandbox path drove this
      // (the in-DO echo can't produce it). The awaits keep tokens streaming so the
      // drop lands MID-run.
      runAgent: async function* (input) {
        yield "[SANDBOX] ";
        for (const word of input.promptText.split(/(\s+)/)) {
          await delay(10);
          if (input.signal.aborted) return;
          yield word;
        }
      },
    });
    sandboxDurable.onFrame((frame) => void router.handleMessage(frame));

    // 3. Connect a client WS via the public route to collect broadcasts.
    const clientRes = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(apiKey)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(clientRes.status).toBe(101);
    const clientWs = clientRes.webSocket!;
    clientWs.accept();

    const raw_frames: string[] = [];
    let firstTokenSeen: (() => void) | undefined;
    const firstToken = new Promise<void>((r) => (firstTokenSeen = r));
    let completed: (() => void) | undefined;
    const terminal = new Promise<void>((r) => (completed = r));
    clientWs.addEventListener("message", (ev: MessageEvent) => {
      const data = typeof ev.data === "string" ? ev.data : "";
      raw_frames.push(data);
      if (data.includes('"token"')) firstTokenSeen?.();
      if (data.includes("execution_complete")) completed?.();
    });

    await delay(50);

    // 4. Post a prompt → the DO drives the ACP run against the fake sandbox.
    const msgRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "test-user", content: "please reply now" }),
    });
    expect(msgRes.status).toBe(201);

    // 5. The DISRUPTION: drop the sandbox WS once, mid-stream (after the first token).
    await Promise.race([firstToken, delay(2000)]);
    raw.dropNow();

    // 6. The run must still terminate.
    await Promise.race([terminal, delay(4000)]);
    clientWs.close();
    await sandboxDurable.close();

    const events: ParsedEvent[] = raw_frames
      .map((f) => {
        try {
          return JSON.parse(f) as ParsedEvent;
        } catch {
          return null;
        }
      })
      .filter((p): p is ParsedEvent => !!p && p.type === "sandbox_event" && !!p.event);

    const tokens = events.filter((e) => e.event!.type === "token").map((e) => e.event!.text ?? "");
    const terminals = events.filter((e) => e.event!.type === "execution_complete");

    // The drop actually happened — the sandbox re-dialed (≥2 = initial + reconnect).
    expect(dialCount).toBeGreaterThanOrEqual(2);
    // The sandbox path drove the run (the [SANDBOX] marker can't come from in-DO echo).
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.join("")).toContain("[SANDBOX]");
    // Exactly one terminal, success — re-delivery across the drop was deduped, not dropped.
    expect(terminals.length).toBe(1);
    expect(terminals[0].event!.success).not.toBe(false);
  });
});
