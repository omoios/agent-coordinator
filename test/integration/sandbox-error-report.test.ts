/**
 * Sandbox fatal-error report channel (W2): the supervisor → control-plane error
 * path that was previously DEAD (it POSTed to a route that didn't exist).
 *
 * The in-sandbox supervisor reports a fatal error to
 * `POST /api/sessions/:id/sandbox-error`; the worker routes it to the session's
 * DO, which authenticates it with the bridge token hash (same credential as the
 * sandbox WS) and persists + broadcasts an `error` event so the failure surfaces
 * to the client instead of being silently lost ("bounce the problem").
 *
 * This drives the DO stub directly (mirroring do-bridge-events.test.ts) to pin
 * the handler contract: valid token → recorded + broadcast; bad token → 401.
 */

import { env } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";

const NAMESPACE = "sandbox-error-report";
const TEST_TOKEN = "sandbox-error-report-token";

function createStub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(NAMESPACE));
}

async function openClientWebSocket(stub: DurableObjectStub): Promise<WebSocket> {
  const response = await stub.fetch("http://localhost/?type=client", {
    headers: { Upgrade: "websocket" },
  });
  if (response.status !== 101 || !response.webSocket) {
    throw new Error(`client WS upgrade failed: ${response.status}`);
  }
  const ws = response.webSocket;
  ws.accept();
  return ws;
}

describe("sandbox fatal-error report channel (W2)", () => {
  beforeEach(async () => {
    const stub = createStub();
    // Bootstrap the DO with a matching bridge token hash (same seam the
    // sandbox WS authenticates against).
    await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "acme",
        repo_name: "x",
        sandbox_auth_token: TEST_TOKEN,
      }),
    });
  });

  it("records + broadcasts a fatal error when the bridge token is valid", async () => {
    const stub = createStub();
    const client = await openClientWebSocket(stub);
    const received: Array<Record<string, unknown>> = [];
    client.addEventListener("message", (e: MessageEvent) => {
      try {
        received.push(JSON.parse(String(e.data)) as Record<string, unknown>);
      } catch {
        // ignore non-JSON frames
      }
    });

    const res = await stub.fetch("http://localhost/sandbox-error", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({ error: "supervisor: bridge crashed 5x", fatal: true }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recorded: true });

    // Allow the broadcast frame to land on the client socket.
    await new Promise((r) => setTimeout(r, 100));

    const errorEvents = received.filter(
      (m) =>
        m.type === "sandbox_event" &&
        (m.event as Record<string, unknown> | undefined)?.type === "error",
    );
    expect(errorEvents.length).toBeGreaterThanOrEqual(1);
    const ev = errorEvents[0].event as Record<string, unknown>;
    expect(ev.error).toBe("supervisor: bridge crashed 5x");
    expect(ev.fatal).toBe(true);
    expect(ev.source).toBe("supervisor");

    client.close();
  });

  it("rejects a report carrying an invalid bridge token (401)", async () => {
    const stub = createStub();
    const res = await stub.fetch("http://localhost/sandbox-error", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({ error: "boom", fatal: true }),
    });
    expect(res.status).toBe(401);
  });
});
