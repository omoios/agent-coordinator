/**
 * WORKER-LEVEL "chat streams" regression guard.
 *
 * The DO-level WS behavior is covered by bridge-do-integration.test.ts and
 * session-do-queue-watchdog.test.ts. THIS file proves the same stream survives
 * the public Worker route surface (src/index.ts), which is what the chat SDK
 * actually talks to:
 *
 *   (a) `GET /api/sessions/:id/ws` with a valid api-key (`?key=`) upgrades (101)
 *       and a connected client receives a `{type:"sandbox_event",...}` envelope
 *       after a sandbox publishes a token event — the end-to-end token stream.
 *   (b) `GET /api/events/ws` upgrades (101) for an authed org and is 401 unauth.
 *   (c) BOTH WS routes resolve auth INLINE (NOT via the requireAuth middleware):
 *       an api-key passed as `?key=` (which browsers must use, since they can't
 *       set headers on a WS upgrade) authenticates the upgrade.
 *
 * Miniflare note: the @cloudflare/vitest-pool-workers harness DOES drive a real
 * client WebSocket upgrade through `SELF.fetch` (the 101 response carries
 * `res.webSocket`, which we `.accept()` and read frames from) — same primitive
 * platform-events.test.ts relies on. No limitation had to be worked around.
 *
 * For (a) the CLIENT connects through the live Worker route (`SELF.fetch`) while
 * the SANDBOX side is driven on the SAME DO instance via `env.SESSION_DO` —
 * `idFromName("${orgId}:${sessionId}")` is exactly the DO id the Worker route
 * forwards a client to (src/index.ts session-WS handler), so a broadcast from
 * the sandbox reaches the route-connected client iff the wiring is intact.
 */

import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "./helpers/auth";

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** Resolve with the first client frame matching `predicate`, or null after `ms`. */
function waitForClientFrame(
  ws: WebSocket,
  predicate: (data: string) => boolean,
  ms: number,
): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const timer = setTimeout(() => resolve(null), ms);
  ws.addEventListener("message", (ev: MessageEvent) => {
    const data = typeof ev.data === "string" ? ev.data : "";
    if (predicate(data)) {
      clearTimeout(timer);
      resolve(data);
    }
  });
  return promise;
}

/** Open a client WS to a session over the public Worker route, authed via ?key=. */
async function openSessionClientWs(sessionId: string, key: string): Promise<Response> {
  return SELF.fetch(
    `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(key)}`,
    { headers: { Upgrade: "websocket" } },
  );
}

/** Open the sandbox side directly on the session's DO (token-hash auth). */
async function openSandboxWs(
  stub: DurableObjectStub,
  token: string,
  sandboxId: string,
): Promise<WebSocket> {
  const res = await stub.fetch("http://localhost/?type=sandbox", {
    headers: {
      Upgrade: "websocket",
      Authorization: `Bearer ${token}`,
      "X-Sandbox-ID": sandboxId,
    },
  });
  if (res.status !== 101 || !res.webSocket) {
    throw new Error(`sandbox WS upgrade failed: ${res.status} ${await res.text()}`);
  }
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

describe("WORKER-level WS streaming — /api/sessions/:id/ws", () => {
  let cookie: string;
  let orgId: string;
  let apiKey: string;
  let sessionId: string;

  const SANDBOX_TOKEN = "ws-streaming-sandbox-token";
  const SANDBOX_ID = "ws-streaming-sandbox-001";

  beforeAll(async () => {
    const principal = await signupPrincipal("ws-streaming");
    cookie = principal.cookie;
    orgId = principal.orgId;

    // api-key principals need sessions:connect to open the session stream.
    apiKey = await mintApiKey(cookie, ["sessions:connect"]);

    const createRes = await authFetch("POST", "/api/sessions", cookie, {
      title: "WS Streaming Session",
    });
    expect(createRes.status).toBe(201);
    sessionId = ((await createRes.json()) as { id: string }).id;
  });

  it("(a) streams a sandbox_event to a Worker-route client after a sandbox publishes", async () => {
    // The Worker forwards a session client to SESSION_DO idFromName(`${org}:${id}`).
    // Drive the sandbox side on that exact DO so its broadcast reaches the
    // route-connected client.
    const stub = env.SESSION_DO.get(
      env.SESSION_DO.idFromName(`${orgId}:${sessionId}`),
    );

    // Seed the DO's sandbox auth-token hash (status -> 'ready') so the sandbox
    // upgrade passes the token-hash check, mirroring bridge-do-integration.
    const initRes = await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "test",
        repo_name: "test",
        organization_id: orgId,
        sandbox_auth_token: SANDBOX_TOKEN,
      }),
    });
    expect(initRes.status).toBe(200);

    // CLIENT connects through the live Worker route (inline ?key= auth).
    const clientRes = await openSessionClientWs(sessionId, apiKey);
    expect(clientRes.status).toBe(101);
    expect(clientRes.webSocket).toBeTruthy();
    const clientWs = clientRes.webSocket!;
    clientWs.accept();

    const frame = waitForClientFrame(
      clientWs,
      (d) => d.includes("sandbox_event") && d.includes("hello-from-sandbox"),
      1000,
    );

    // SANDBOX publishes a token event on the same DO.
    const sandboxWs = await openSandboxWs(stub, SANDBOX_TOKEN, SANDBOX_ID);
    await delay(50); // let the client socket register before broadcasting
    sandboxWs.send(
      JSON.stringify({
        type: "token",
        content: "hello-from-sandbox",
        messageId: "ws-streaming-msg-1",
      }),
    );

    const received = await frame;
    clientWs.close();
    sandboxWs.close();

    expect(received, "client must receive a sandbox_event over the Worker route").not.toBeNull();
    const parsed = JSON.parse(received!) as { type: string; event: { content?: string } };
    expect(parsed.type).toBe("sandbox_event");
    expect(parsed.event.content).toBe("hello-from-sandbox");
  });

  it("(c) authenticates the session-WS upgrade INLINE via ?key= (not requireAuth)", async () => {
    const res = await openSessionClientWs(sessionId, apiKey);
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("rejects an unauthenticated session-WS upgrade with 401", async () => {
    const res = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/ws`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(res.status).toBe(401);
  });

  it("returns 404 when the api-key's org does not own the session (cross-org isolation)", async () => {
    // A valid key for a DIFFERENT org authenticates inline but fails the
    // session-belongs-to-org check -> 404, never a cross-org stream.
    const other = await signupPrincipal("ws-streaming-other");
    const otherKey = await mintApiKey(other.cookie, ["sessions:connect"]);
    const res = await openSessionClientWs(sessionId, otherKey);
    expect(res.status).toBe(404);
  });
});

describe("WORKER-level WS streaming — /api/events/ws", () => {
  let cookie: string;
  let apiKey: string;

  beforeAll(async () => {
    const principal = await signupPrincipal("ws-streaming-events");
    cookie = principal.cookie;
    apiKey = await mintApiKey(cookie, ["sessions:connect"]);
  });

  it("(b) upgrades an authed org's events stream to 101", async () => {
    const res = await SELF.fetch("http://localhost/api/events/ws", {
      headers: { Cookie: cookie, Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("(b) rejects an unauthenticated events stream with 401", async () => {
    const res = await SELF.fetch("http://localhost/api/events/ws", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(401);
  });

  it("(c) authenticates the events-WS upgrade INLINE via ?key= (not requireAuth)", async () => {
    const res = await SELF.fetch(
      `http://localhost/api/events/ws?key=${encodeURIComponent(apiKey)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    res.webSocket?.accept();
    res.webSocket?.close();
  });
});
