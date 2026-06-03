import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, resetSchema } from "./helpers/auth";

/**
 * Connect a platform-events WS client over the public worker route and return
 * the accepted socket. The OrgEventsDO replays its buffered events on connect,
 * so a socket opened AFTER a producing mutation immediately receives the event.
 */
async function openEventsWs(cookie: string): Promise<WebSocket> {
  const res = await SELF.fetch("http://localhost/api/events/ws", {
    headers: { Cookie: cookie, Upgrade: "websocket" },
  });
  if (res.status !== 101 || !res.webSocket) {
    throw new Error(`events WS upgrade failed: ${res.status} ${await res.text()}`);
  }
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

/** Collect platform events received within `ms`, parsed from JSON frames. */
function collectEvents(
  ws: WebSocket,
  ms: number,
): Promise<Array<{ type: string; orgId: string; data: Record<string, unknown> }>> {
  const events: Array<{ type: string; orgId: string; data: Record<string, unknown> }> = [];
  ws.addEventListener("message", (ev: MessageEvent) => {
    if (typeof ev.data === "string") {
      try {
        events.push(JSON.parse(ev.data));
      } catch {
        /* ignore non-JSON */
      }
    }
  });
  return new Promise((resolve) => setTimeout(() => resolve(events), ms));
}

describe("platform events — OrgEventsDO + /api/events/ws", () => {
  let cookie: string;
  let orgId: string;

  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal("events-primary");
    cookie = principal.cookie;
    orgId = principal.orgId;
  });

  it("rejects an unauthenticated connection with 401", async () => {
    const res = await SELF.fetch("http://localhost/api/events/ws", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(401);
  });

  it("upgrades an authenticated connection to a WebSocket (101)", async () => {
    const res = await SELF.fetch("http://localhost/api/events/ws", {
      headers: { Cookie: cookie, Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeTruthy();
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("delivers a session.created event to a connected client", async () => {
    // Create a session first so the OrgEventsDO buffers session.created, then
    // connect — the buffered event is replayed on connect.
    const createRes = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Events Session" }),
    });
    expect(createRes.status).toBe(201);
    const sessionId = ((await createRes.json()) as { id: string }).id;

    const ws = await openEventsWs(cookie);
    const events = await collectEvents(ws, 300);
    ws.close();

    const created = events.find(
      (e) => e.type === "session.created" && e.data.sessionId === sessionId,
    );
    expect(created).toBeTruthy();
    expect(created?.orgId).toBe(orgId);
  });

  it("broadcasts a live event to an already-connected client", async () => {
    const ws = await openEventsWs(cookie);
    const collected = collectEvents(ws, 500);

    // Give the socket a beat to register, then produce an event.
    await new Promise((r) => setTimeout(r, 50));
    const createRes = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Live Session" }),
    });
    expect(createRes.status).toBe(201);
    const sessionId = ((await createRes.json()) as { id: string }).id;

    const events = await collected;
    ws.close();

    const live = events.find(
      (e) => e.type === "session.created" && e.data.sessionId === sessionId,
    );
    expect(live).toBeTruthy();
  });

  it("isolates events per org — a client never sees another org's events", async () => {
    const other = await signupPrincipal("events-other");

    // Produce an event in the OTHER org.
    const createRes = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: other.cookie },
      body: JSON.stringify({ title: "Other Org Session" }),
    });
    expect(createRes.status).toBe(201);
    const otherSessionId = ((await createRes.json()) as { id: string }).id;

    // Connect as the PRIMARY org — must not receive the other org's event.
    const ws = await openEventsWs(cookie);
    const events = await collectEvents(ws, 300);
    ws.close();

    const leaked = events.find((e) => e.data.sessionId === otherSessionId);
    expect(leaked).toBeUndefined();
    // Every event the primary client sees is its own org.
    for (const e of events) {
      expect(e.orgId).toBe(orgId);
    }
  });
});
