/**
 * Controller-mode DISRUPTION proof — break each controller seam THROUGH the
 * real SessionDO and assert it fails CLOSED.
 *
 * disruption.test.ts proves the seams fail closed in isolation (DoAgentController
 * + chaos wrappers in memory). THIS file proves the SAME fail-closed contract
 * holds when the controller runs inside the actual SessionDO: flip controller
 * mode, arm a seam via __set_disruption, POST a prompt, and assert the DO
 * surfaces the failure — message marked `failed`, an execution_complete with
 * success:false broadcast to the client, and NO silent success.
 *
 * Seams (mapped to src/do/session-do.ts:#buildController):
 *   provider.create → DisruptingProvider(["create"])  — startRun rejects
 *   sink.append     → DisruptingEventSink(failAppend)  — prompt pump rejects
 *   agent.error     → DisruptingCodingAgent(throwMidStream) — agent throws mid-stream
 *
 * Each must reach the #drainControllerPrompt catch → markMessageFailed +
 * execution_complete{success:false}. The repo rule (architectural-rules.md):
 * never weaken a fail-closed test to go green.
 */

import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "../helpers/auth";

type DoStub = ReturnType<typeof env.SESSION_DO.get>;

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/**
 * Collect every client frame until one satisfies `done`, or `ms` elapses.
 * Returns every frame seen so the whole stream can be asserted in order.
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

function openSessionClientWs(sessionId: string, key: string): Promise<Response> {
  return SELF.fetch(
    `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(key)}`,
    { headers: { Upgrade: "websocket" } },
  );
}

async function seedControllerSession(stub: DoStub, orgId: string): Promise<void> {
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

  const modeRes = await stub.fetch("http://localhost/?action=__set_runtime_mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "controller" }),
  });
  expect(modeRes.status).toBe(200);
}

async function armSeam(stub: DoStub, seams: string[]): Promise<void> {
  const res = await stub.fetch("http://localhost/?action=__set_disruption", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seams }),
  });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { seams: string[] }).seams).toEqual(seams);
}

interface DisruptionOutcome {
  /** the execution_complete frame broadcast to the client (if any) */
  executionComplete: { type: string; success?: boolean; reason?: string } | null;
  /** the message row after the drain settled */
  messageStatus: string | null;
  /** every sandbox_event the client saw (token, error, etc.) */
  sandboxEventKinds: string[];
}

/**
 * Drive a disrupted prompt through the DO and return what the client + the
 * message row ended up with.
 */
async function runDisruptedPrompt(
  stub: DoStub,
  sessionId: string,
  apiKey: string,
): Promise<DisruptionOutcome> {
  const clientRes = await openSessionClientWs(sessionId, apiKey);
  expect(clientRes.status).toBe(101);
  const clientWs = clientRes.webSocket!;
  clientWs.accept();

  // Resolve once a terminal execution_complete arrives (the fail-closed signal),
  // collecting all frames seen up to that point.
  const framesP = collectFramesUntil(
    clientWs,
    (d) => d.includes("execution_complete"),
    2000,
  );

  await delay(50); // let the client socket register on the DO

  const msgRes = await stub.fetch("http://localhost/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ author_id: "test-user", content: "echo me back now" }),
  });
  expect(msgRes.status).toBe(201);
  const messageId = ((await msgRes.json()) as { id: string }).id;

  const frames = await framesP;
  clientWs.close();

  const parsed = frames
    .map((f) => {
      try {
        return JSON.parse(f) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((p): p is Record<string, unknown> => p !== null);

  const executionComplete =
    (parsed.find((p) => p.type === "execution_complete") as
      | { type: string; success?: boolean; reason?: string }
      | undefined) ?? null;

  const sandboxEventKinds = parsed
    .filter((p) => p.type === "sandbox_event")
    .map((p) => {
      const ev = p.event as { type?: string } | undefined;
      return ev?.type ?? "";
    });

  // Read the persisted message status back off the DO.
  const statusRes = await stub.fetch(`http://localhost/messages/${messageId}`);
  const statusBody = (await statusRes.json()) as { status?: string };

  return {
    executionComplete,
    messageStatus: statusBody.status ?? null,
    sandboxEventKinds,
  };
}

describe("controller-mode disruption — every seam fails closed through the real DO", () => {
  let cookie: string;
  let orgId: string;
  let apiKey: string;

  beforeEach(async () => {
    const principal = await signupPrincipal(`ctrl-disrupt-${crypto.randomUUID().slice(0, 8)}`);
    cookie = principal.cookie;
    orgId = principal.orgId;
    apiKey = await mintApiKey(cookie, ["sessions:connect"]);
  });

  async function freshSession(): Promise<{ sessionId: string; stub: DoStub }> {
    const createRes = await authFetch("POST", "/api/sessions", cookie, {
      title: "Disruption Session",
    });
    expect(createRes.status).toBe(201);
    const sessionId = ((await createRes.json()) as { id: string }).id;
    const stub = env.SESSION_DO.get(
      env.SESSION_DO.idFromName(`${orgId}:${sessionId}`),
    );
    await seedControllerSession(stub, orgId);
    return { sessionId, stub };
  }

  it("provider.create disruption → message failed + execution_complete{success:false}, no tokens", async () => {
    const { sessionId, stub } = await freshSession();
    await armSeam(stub, ["provider.create"]);

    const out = await runDisruptedPrompt(stub, sessionId, apiKey);

    // Fail-closed: a terminal execution_complete with success:false reached the client.
    expect(out.executionComplete).not.toBeNull();
    expect(out.executionComplete!.success).toBe(false);
    // The message is marked failed in the DO (no silent success).
    expect(out.messageStatus).toBe("failed");
    // startRun rejected before any agent token — no echo tokens leaked.
    expect(out.sandboxEventKinds).not.toContain("token");
  });

  it("sink.append disruption → message failed + execution_complete{success:false}", async () => {
    const { sessionId, stub } = await freshSession();
    await armSeam(stub, ["sink.append"]);

    const out = await runDisruptedPrompt(stub, sessionId, apiKey);

    expect(out.executionComplete).not.toBeNull();
    expect(out.executionComplete!.success).toBe(false);
    expect(out.messageStatus).toBe("failed");
  });

  it("agent.error disruption (throw mid-stream) → message failed + execution_complete{success:false}", async () => {
    const { sessionId, stub } = await freshSession();
    await armSeam(stub, ["agent.error"]);

    const out = await runDisruptedPrompt(stub, sessionId, apiKey);

    expect(out.executionComplete).not.toBeNull();
    expect(out.executionComplete!.success).toBe(false);
    expect(out.messageStatus).toBe("failed");
  });

  it("control: no disruption → message NOT failed, execution_complete is success (proves the seams aren't always-failing)", async () => {
    const { sessionId, stub } = await freshSession();
    // No seam armed.

    const clientRes = await openSessionClientWs(sessionId, apiKey);
    expect(clientRes.status).toBe(101);
    const clientWs = clientRes.webSocket!;
    clientWs.accept();

    const framesP = collectFramesUntil(
      clientWs,
      (d) => d.includes("sandbox_event") && d.includes("execution_complete"),
      2000,
    );
    await delay(50);

    const msgRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "test-user", content: "hello world" }),
    });
    expect(msgRes.status).toBe(201);
    const messageId = ((await msgRes.json()) as { id: string }).id;

    const frames = await framesP;
    clientWs.close();

    const parsed = frames
      .map((f) => {
        try {
          return JSON.parse(f) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((p): p is Record<string, unknown> => p !== null);

    // Positive assertions: the clean path MUST produce a token echo stream
    // and a terminal sandbox_event execution_complete. If the controller
    // silently no-ops, these assertions fail (the timeout-based collector
    // would return an empty frame list, not a passing one).
    const sandboxEvents = parsed.filter((p) => p.type === "sandbox_event");
    const tokens = sandboxEvents.filter(
      (p) => (p.event as Record<string, unknown>)?.type === "token",
    );
    expect(tokens.length).toBeGreaterThan(0);

    const terminal = sandboxEvents.find(
      (p) => (p.event as Record<string, unknown>)?.type === "execution_complete",
    );
    expect(terminal).toBeDefined();
    // Happy-path execution_complete carries no success field — success is
    // implicit when the event reaches the client. The fail-closed path
    // broadcasts a top-level {type:"execution_complete", success:false}.

    // The clean path: the terminal frame is a sandbox_event execution_complete,
    // NOT a top-level execution_complete{success:false} fail-closed frame.
    const failClosed = parsed.find(
      (p) => p.type === "execution_complete" && p.success === false,
    );
    expect(failClosed).toBeUndefined();

    const statusRes = await stub.fetch(`http://localhost/messages/${messageId}`);
    const statusBody = (await statusRes.json()) as { status?: string };
    expect(statusBody.status).not.toBe("failed");
  });
});
