/**
 * Controller-mode cutover — the W1b proof THROUGH the real SessionDO.
 *
 * walking-skeleton.test.ts proves the ports in isolation (fakes in memory, no
 * DO). THIS file proves the same domain runs through the ACTUAL SessionDO: flip
 * the DO into controller mode, connect a client over the live Worker WS route,
 * POST a prompt, and assert the EchoCodingAgent's tokens stream back to the
 * client over the SAME broadcast path processSandboxEvent uses for a real
 * sandbox — with NO Modal, NO sandbox WS, NO network.
 *
 * If this is green, the frontend→domain e2e is wired: the controller IS the
 * sandbox, the DoEventBroadcaster sink IS the bridge, and the DO genuinely
 * cannot tell a fake echo agent from a real OpenCode sandbox.
 *
 * Harness mirrors ws-streaming.test.ts: CLIENT connects through the Worker
 * route (SELF.fetch, inline ?key= auth) while the DO is driven directly via
 * env.SESSION_DO on the exact id the route forwards to.
 */

import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "../helpers/auth";

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/**
 * Collect every client frame until one satisfies `done`, or `ms` elapses.
 * Returns all frames seen (so we can assert on the whole stream, in order).
 */
function collectFramesUntil(
  ws: WebSocket,
  done: (data: string) => boolean,
  ms: number,
): Promise<string[]> {
  const frames: string[] = [];
  const { promise, resolve } = Promise.withResolvers<string[]>();
  const timer = setTimeout(() => resolve(frames), ms);
  ws.addEventListener("message", (ev: MessageEvent) => {
    const data = typeof ev.data === "string" ? ev.data : "";
    frames.push(data);
    if (done(data)) {
      clearTimeout(timer);
      resolve(frames);
    }
  });
  return promise;
}

async function openSessionClientWs(sessionId: string, key: string): Promise<Response> {
  return SELF.fetch(
    `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(key)}`,
    { headers: { Upgrade: "websocket" } },
  );
}

describe("controller-mode cutover — prompt → echo tokens through the real DO", () => {
  let cookie: string;
  let orgId: string;
  let apiKey: string;
  let sessionId: string;

  beforeAll(async () => {
    const principal = await signupPrincipal("controller-mode");
    cookie = principal.cookie;
    orgId = principal.orgId;
    apiKey = await mintApiKey(cookie, ["sessions:connect"]);

    const createRes = await authFetch("POST", "/api/sessions", cookie, {
      title: "Controller Mode Session",
    });
    expect(createRes.status).toBe(201);
    sessionId = ((await createRes.json()) as { id: string }).id;
  });

  it("streams the EchoCodingAgent's tokens to a Worker-route client with no sandbox", async () => {
    // The Worker forwards a session client to SESSION_DO idFromName(`${org}:${id}`).
    // Drive that exact DO directly to seed it + flip controller mode.
    const stub = env.SESSION_DO.get(
      env.SESSION_DO.idFromName(`${orgId}:${sessionId}`),
    );

    // 1 — seed the DO's `session` row (getSession() must return a row for the
    //     controller dispatch branch to fire). model drives the run contract's
    //     allow-list (defaultRoute ∈ allowedRoutes).
    const initRes = await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "acme",
        repo_name: "web",
        organization_id: orgId,
        model: "openai/gpt-4o",
      }),
    });
    expect(initRes.status).toBe(200);

    // 2 — flip the DO into controller mode (in-memory fakes, no Modal).
    const modeRes = await stub.fetch("http://localhost/?action=__set_runtime_mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "controller" }),
    });
    expect(modeRes.status).toBe(200);
    expect(((await modeRes.json()) as { mode: string }).mode).toBe("controller");

    // 3 — CLIENT connects through the live Worker route BEFORE the prompt, so
    //     it is registered when the controller starts broadcasting.
    const clientRes = await openSessionClientWs(sessionId, apiKey);
    expect(clientRes.status).toBe(101);
    expect(clientRes.webSocket).toBeTruthy();
    const clientWs = clientRes.webSocket!;
    clientWs.accept();

    // Resolve once the terminal execution_complete sandbox_event arrives.
    const framesP = collectFramesUntil(
      clientWs,
      (d) => d.includes("sandbox_event") && d.includes("execution_complete"),
      2000,
    );

    await delay(50); // let the client socket register on the DO

    // 4 — POST a prompt straight onto the DO queue. createMessage →
    //     processMessageQueue → controller dispatch → EchoCodingAgent.
    const msgRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "test-user", content: "echo me back now" }),
    });
    expect(msgRes.status).toBe(201);

    const frames = await framesP;
    clientWs.close();

    // The echo agent emits one token per word, then step_finish, then
    // execution_complete — each relayed as a {type:"sandbox_event", event}
    // envelope by the DoEventBroadcaster sink.
    const sandboxEvents = frames
      .map((f) => {
        try {
          return JSON.parse(f) as { type: string; event?: { type?: string; text?: string } };
        } catch {
          return null;
        }
      })
      .filter((p): p is { type: string; event: { type?: string; text?: string } } =>
        p?.type === "sandbox_event" && !!p.event,
      );

    const tokenTexts = sandboxEvents
      .filter((e) => e.event.type === "token")
      .map((e) => e.event.text ?? "");

    // Tokens stream back: one per word, reassembling the prompt.
    expect(tokenTexts.length).toBe(4);
    expect(tokenTexts.join("").trim()).toBe("echo me back now");

    // The stream is terminal: execution_complete arrived (that's what unblocked
    // the collector), and it came last.
    const kinds = sandboxEvents.map((e) => e.event.type);
    expect(kinds).toContain("execution_complete");
    expect(kinds.at(-1)).toBe("execution_complete");

    // S2 — the run we just watched stream must ALSO be durably persisted.
    // Read both event stores back through a test-only DO action:
    //   - agent_run_events: the durable SqlEventSink rung, written via the DO
    //     SqlExecutor — proves the real DO-SQLite write + read path.
    //   - events: the legacy table buildRunRecord flushes to PG and
    //     getMessageEvents serves — proves the composite still persists there
    //     (S2 is a strict superset of S1, not a replacement).
    const persistRes = await stub.fetch(
      "http://localhost/?action=__controller_events",
      { method: "POST" },
    );
    expect(persistRes.status).toBe(200);
    const persisted = (await persistRes.json()) as {
      durable: { runId: string; type: string; seq: number }[];
      durableMaxSeq: number;
      legacyTypes: string[];
    };

    // Durable store: the agent's events landed, ordered by monotonic seq.
    const durableTypes = persisted.durable.map((e) => e.type);
    expect(durableTypes).toContain("token");
    expect(durableTypes).toContain("execution_complete");
    const seqs = persisted.durable.map((e) => e.seq);
    expect(seqs.length).toBeGreaterThan(0);
    // seq is strictly ascending (the EventSink ordering invariant).
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    // durableMaxSeq is read back via the DO SqlExecutor query() leg.
    expect(persisted.durableMaxSeq).toBe(seqs.at(-1));

    // Legacy table: the agent events are ALSO here — this is what the PG flush
    // (buildRunRecord) and GET /messages/:id/events read. If the composite
    // dropped the persist leg (the S1 regression), these would be MISSING.
    expect(persisted.legacyTypes).toContain("token");
    expect(persisted.legacyTypes).toContain("execution_complete");
  });
});
