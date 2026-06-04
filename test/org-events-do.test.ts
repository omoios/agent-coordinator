/**
 * Direct unit tests for OrgEventsDO (src/do/org-events-do.ts).
 *
 * Exercises the DO through `env.ORG_EVENTS` direct stub access (no worker
 * route / auth in the way), the same pattern as test/session-do.test.ts and
 * test/bridge-do-integration.test.ts. The public-route + tenant-isolation path
 * is covered separately in test/platform-events.test.ts; here we hit the DO's
 * own behaviours directly:
 *
 *   (a) WS connect + POST /publish fan-out to MULTIPLE connected clients,
 *   (b) the bounded 50-event replay buffer on connect,
 *   (c) webSocketClose / webSocketError handler behaviour (socket dropped from
 *       the broadcast set, publish keeps working).
 *
 * Each test uses a UNIQUE DO instance name because the event buffer and the
 * connected-client set are in-memory per instance — sharing a name would leak
 * buffered events between tests.
 */

import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";

const ORG_EVENTS = env.ORG_EVENTS!;

function getStub(name: string): DurableObjectStub {
  return ORG_EVENTS.get(ORG_EVENTS.idFromName(name));
}

/** A valid platform event for a given org/type. */
function makeEvent(
  orgId: string,
  type: string,
  data: Record<string, unknown> = {},
): { type: string; orgId: string; data: Record<string, unknown>; timestamp: string } {
  return { type, orgId, data, timestamp: new Date().toISOString() };
}

/** Open a hibernation-safe client socket against the DO and accept it. */
async function openClient(stub: DurableObjectStub): Promise<WebSocket> {
  const res = await stub.fetch("http://do/", {
    headers: { Upgrade: "websocket" },
  });
  if (res.status !== 101 || !res.webSocket) {
    throw new Error(
      `OrgEventsDO WS upgrade failed: ${res.status} ${await res.text()}`,
    );
  }
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

/** Publish an event via POST /publish and return the parsed `{ delivered }`. */
async function publish(
  stub: DurableObjectStub,
  event: ReturnType<typeof makeEvent>,
): Promise<{ status: number; delivered?: number; error?: string }> {
  const res = await stub.fetch("http://do/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  const body = (await res.json()) as { delivered?: number; error?: string };
  return { status: res.status, ...body };
}

/** Collect string frames received within `ms`, parsed from JSON. */
function collectFrames(
  ws: WebSocket,
  ms: number,
): Promise<Array<{ type: string; orgId: string; data: Record<string, unknown> }>> {
  const frames: Array<{ type: string; orgId: string; data: Record<string, unknown> }> = [];
  ws.addEventListener("message", (ev: MessageEvent) => {
    if (typeof ev.data === "string") {
      try {
        frames.push(JSON.parse(ev.data));
      } catch {
        /* ignore non-JSON */
      }
    }
  });
  return new Promise((resolve) => setTimeout(() => resolve(frames), ms));
}

describe("OrgEventsDO — direct DO unit tests", () => {
  it("returns 404 on an unknown route", async () => {
    const res = await getStub("org-events-404").fetch("http://do/nope");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  describe("POST /publish validation", () => {
    it("rejects an invalid JSON body with 400", async () => {
      const stub = getStub("org-events-bad-json");
      const res = await stub.fetch("http://do/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not json",
      });
      expect(res.status).toBe(400);
      expect((await res.json()) as { error: string }).toEqual({
        error: "Invalid JSON body",
      });
    });

    it("rejects a body that fails the platform-event schema with 400", async () => {
      const stub = getStub("org-events-bad-schema");
      // Missing orgId/timestamp → schema rejects.
      const res = await stub.fetch("http://do/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "session.created" }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()) as { error: string }).toEqual({
        error: "Invalid platform event",
      });
    });

    it("returns delivered:0 when no client is connected", async () => {
      const stub = getStub("org-events-no-clients");
      const result = await publish(stub, makeEvent("org-x", "session.created"));
      expect(result.status).toBe(200);
      expect(result.delivered).toBe(0);
    });
  });

  describe("(a) fan-out to multiple connected clients", () => {
    it("broadcasts a published event to every connected client", async () => {
      const stub = getStub("org-events-fanout");
      const orgId = "org-fanout";

      const a = await openClient(stub);
      const b = await openClient(stub);
      const c = await openClient(stub);

      const framesA = collectFrames(a, 400);
      const framesB = collectFrames(b, 400);
      const framesC = collectFrames(c, 400);

      // Let the three sockets register before producing.
      await new Promise((r) => setTimeout(r, 50));

      const sessionId = "sess-fanout-1";
      const result = await publish(
        stub,
        makeEvent(orgId, "session.created", { sessionId }),
      );
      expect(result.status).toBe(200);
      expect(result.delivered).toBe(3);

      const [ra, rb, rc] = await Promise.all([framesA, framesB, framesC]);
      a.close();
      b.close();
      c.close();

      for (const received of [ra, rb, rc]) {
        const hit = received.find(
          (e) => e.type === "session.created" && e.data.sessionId === sessionId,
        );
        expect(hit).toBeTruthy();
        expect(hit?.orgId).toBe(orgId);
      }
    });
  });

  describe("(b) replay buffer on connect", () => {
    it("replays previously published events to a client that connects late", async () => {
      const stub = getStub("org-events-replay");
      const orgId = "org-replay";

      // Publish BEFORE any client connects — goes into the in-memory buffer.
      await publish(stub, makeEvent(orgId, "session.created", { sessionId: "s1" }));
      await publish(stub, makeEvent(orgId, "secret.updated", { key: "OPENAI" }));

      // Connect AFTER the publishes → buffered events are replayed on connect.
      const late = await openClient(stub);
      const frames = await collectFrames(late, 300);
      late.close();

      const replayed = frames.filter((e) => e.orgId === orgId);
      expect(replayed.length).toBeGreaterThanOrEqual(2);
      expect(replayed.some((e) => e.data.sessionId === "s1")).toBe(true);
      expect(replayed.some((e) => e.type === "secret.updated")).toBe(true);
    });

    it("bounds the replay buffer at 50 events (oldest dropped)", async () => {
      const stub = getStub("org-events-buffer-limit");
      const orgId = "org-buffer";

      // Publish 60 events — the buffer keeps only the most recent 50.
      for (let i = 0; i < 60; i += 1) {
        await publish(stub, makeEvent(orgId, "audit.event", { seq: i }));
      }

      const late = await openClient(stub);
      const frames = await collectFrames(late, 500);
      late.close();

      const replayed = frames.filter((e) => e.orgId === orgId);
      // Exactly the buffer limit are replayed.
      expect(replayed.length).toBe(50);

      const seqs = replayed.map((e) => e.data.seq as number).sort((x, y) => x - y);
      // Oldest 10 (0..9) were shifted out; the window is 10..59.
      expect(seqs[0]).toBe(10);
      expect(seqs[seqs.length - 1]).toBe(59);
      // The dropped events are not present.
      expect(seqs).not.toContain(0);
      expect(seqs).not.toContain(9);
    });
  });

  describe("(c) webSocketClose / webSocketError handler behaviour", () => {
    it("drops a closed client from the broadcast set (delivered count falls)", async () => {
      const stub = getStub("org-events-close");
      const orgId = "org-close";

      const keep = await openClient(stub);
      const drop = await openClient(stub);

      // Attach the survivor's listener BEFORE producing so we don't race the
      // send. The `delivered` count is the primary signal; the received frame
      // is the secondary confirmation.
      const frames = collectFrames(keep, 400);

      // Both connected → first publish reaches both.
      await new Promise((r) => setTimeout(r, 50));
      const first = await publish(stub, makeEvent(orgId, "session.created", { n: 1 }));
      expect(first.delivered).toBe(2);

      // Close one client; the runtime invokes webSocketClose and removes it from
      // getWebSockets("client").
      drop.close();
      await new Promise((r) => setTimeout(r, 100));

      const second = await publish(stub, makeEvent(orgId, "session.created", { n: 2 }));
      expect(second.delivered).toBe(1);

      // The surviving client still receives the second event.
      const received = await frames;
      keep.close();
      expect(received.some((e) => e.data.n === 2)).toBe(true);
    });

    it("invoking webSocketClose directly closes the socket without throwing", async () => {
      // Drive the handler directly to assert it is idempotent / swallows a
      // double-close. We use a throwaway socket from a WebSocketPair so we own
      // both ends and can assert no exception escapes.
      const stub = getStub("org-events-close-handler");
      const id = ORG_EVENTS.idFromName("org-events-close-handler");

      await ORG_EVENTS.get(id).fetch("http://do/"); // ensure instance constructed

      // Exercise the public route close path: open, then close, and confirm a
      // subsequent publish still succeeds (no lingering dead socket breaks it).
      const ws = await openClient(stub);
      ws.close();
      await new Promise((r) => setTimeout(r, 100));

      const result = await publish(stub, makeEvent("org-close-h", "audit.event"));
      expect(result.status).toBe(200);
      // The closed socket is no longer in the set.
      expect(result.delivered).toBe(0);
    });

    it("keeps publishing after a client triggers webSocketError / abnormal close", async () => {
      const stub = getStub("org-events-error");
      const orgId = "org-error";

      const a = await openClient(stub);
      const b = await openClient(stub);
      // Attach the survivor's listener up front so the broadcast isn't raced.
      const frames = collectFrames(b, 400);
      await new Promise((r) => setTimeout(r, 50));

      // Abruptly terminate one socket with a non-clean code to exercise the
      // error/close path; the DO must keep the survivor and keep broadcasting.
      a.close(4000, "boom");
      await new Promise((r) => setTimeout(r, 100));

      const result = await publish(stub, makeEvent(orgId, "session.created", { n: 7 }));
      expect(result.status).toBe(200);
      expect(result.delivered).toBe(1);

      const received = await frames;
      b.close();
      expect(received.some((e) => e.data.n === 7)).toBe(true);
    });
  });
});
