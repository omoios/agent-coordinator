/**
 * Bridge-to-DO WebSocket integration test.
 *
 * Opens a real WebSocket to the SessionDO (simulating what the bridge does),
 * sends events, and verifies the DO processes them correctly.
 *
 * This is the missing link between the Python bridge tests (which use a mock
 * control plane) and the TypeScript DO tests (which test HTTP but not WS).
 */

import { env } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";

const NAMESPACE = "bridge-do-integration";

function createStub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(NAMESPACE));
}

async function openSandboxWebSocket(
  stub: DurableObjectStub,
  token: string,
  sandboxId: string,
): Promise<WebSocket> {
  const response = await stub.fetch("http://localhost/?type=sandbox", {
    headers: {
      Upgrade: "websocket",
      Authorization: `Bearer ${token}`,
      "X-Sandbox-ID": sandboxId,
    },
  });
  if (response.status !== 101 || !response.webSocket) {
    throw new Error(
      `WebSocket upgrade failed: ${response.status} ${await response.text()}`,
    );
  }
  const ws = response.webSocket;
  ws.accept();
  return ws;
}

describe("Bridge-to-DO WebSocket integration", () => {
  const TEST_TOKEN = "integration-test-token";
  const TEST_SANDBOX_ID = "test-sandbox-001";

  beforeEach(async () => {
    const stub = createStub();

    // Initialize the DO with matching auth token hash
    await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "test",
        repo_name: "test",
        sandbox_auth_token: TEST_TOKEN,
      }),
    });
  });

  it("should connect as sandbox with valid auth token", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);
    expect(ws).toBeDefined();
    ws.close();
  });

  it("should reject connection with invalid auth token", async () => {
    const stub = createStub();
    const response = await stub.fetch("http://localhost/?type=sandbox", {
      headers: {
        Upgrade: "websocket",
        Authorization: "Bearer invalid-token",
        "X-Sandbox-ID": TEST_SANDBOX_ID,
      },
    });
    expect(response.status).toBe(401);
  });

  it("should persist and broadcast events from bridge", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    // Open a client WebSocket to receive broadcasts
    const clientRes = await stub.fetch("http://localhost/?type=client", {
      headers: { Upgrade: "websocket" },
    });
    expect(clientRes.status).toBe(101);
    const clientWs = clientRes.webSocket!;
    clientWs.accept();

    // Collect messages from the client WS
    const clientMessages: string[] = [];
    clientWs.addEventListener("message", (event) => {
      clientMessages.push(event.data as string);
    });

    // Simulate the bridge sending a token event
    ws.send(
      JSON.stringify({
        type: "token",
        content: "Hello from bridge!",
        messageId: "test-msg-1",
      }),
    );

    // Wait for async processing
    await new Promise((r) => setTimeout(r, 200));

    // Verify the event was persisted
    const eventsRes = await stub.fetch(
      "http://localhost/messages/test-msg-1/events",
    );
    expect(eventsRes.status).toBe(200);
    const events = (await eventsRes.json()) as Array<Record<string, unknown>>;
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].type).toBe("token");

    // Verify the event was broadcast to the client WS (wrapped in sandbox_event)
    const received = clientMessages.some(
      (msg) =>
        msg.includes("sandbox_event") && msg.includes("Hello from bridge!"),
    );
    expect(received).toBe(true);

    ws.close();
    clientWs.close();
  });

  it("should handle execution_complete lifecycle", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    // Create a message first
    const msgRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "user-1", content: "test prompt" }),
    });
    const msg = (await msgRes.json()) as Record<string, unknown>;
    expect(msg.status).toBe("pending");

    // Set it as processing with an old timestamp via the test endpoint
    await stub.fetch("http://localhost/?action=__set_processing_time", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message_id: msg.id,
        started_at: (Date.now() - 600000) / 1000, // 10 min ago
      }),
    });

    // Trigger the alarm watchdog
    await stub.fetch("http://localhost/?action=__trigger_alarm", {
      method: "POST",
    });

    // Verify the message was marked as failed by the watchdog
    const getRes = await stub.fetch(`http://localhost/messages/${msg.id}`);
    const updated = (await getRes.json()) as Record<string, unknown>;
    expect(updated.status).toBe("failed");
    expect(updated.error_message).toContain("timeout");

    ws.close();
  });
});

describe("Sandbox dispatch — no model configured", () => {
  const NO_MODEL_NS = "bridge-do-no-model";
  const TOKEN = "no-model-test-token";
  const SANDBOX_ID = "no-model-sandbox-001";

  function noModelStub(): DurableObjectStub {
    return env.SESSION_DO.get(env.SESSION_DO.idFromName(NO_MODEL_NS));
  }

  beforeEach(async () => {
    // Init WITHOUT a model — the org never configured a default and none was
    // passed on create, so the run reaches the sandbox dispatch model-less.
    await noModelStub().fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "test",
        repo_name: "test",
        sandbox_auth_token: TOKEN,
      }),
    });
  });

  it("fails the run loudly instead of dispatching a model-less prompt", async () => {
    const stub = noModelStub();
    const sandboxWs = await openSandboxWebSocket(stub, TOKEN, SANDBOX_ID);
    const sandboxFrames: string[] = [];
    sandboxWs.addEventListener("message", (e) => sandboxFrames.push(e.data as string));

    const clientRes = await stub.fetch("http://localhost/?type=client", {
      headers: { Upgrade: "websocket" },
    });
    const clientWs = clientRes.webSocket!;
    clientWs.accept();
    const clientFrames: string[] = [];
    clientWs.addEventListener("message", (e) => clientFrames.push(e.data as string));

    const msgRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "user-1", content: "explain repo" }),
    });
    const msg = (await msgRes.json()) as { id: string };

    await new Promise((r) => setTimeout(r, 200));

    // The client gets a wrapped `error` sandbox_event — the exact shape the SDK
    // stream maps to a thrown BridgeError (so the chat shows an error, not a
    // spinner).
    const errored = clientFrames.some(
      (f) => f.includes("sandbox_event") && f.includes("No model configured"),
    );
    expect(errored).toBe(true);

    // No prompt was dispatched to the sandbox — OpenCode can never fall back to
    // its invalid baked-in default.
    const dispatched = sandboxFrames.some((f) => f.includes('"type":"prompt"'));
    expect(dispatched).toBe(false);

    // The message is terminally failed with the actionable reason.
    const getRes = await stub.fetch(`http://localhost/messages/${msg.id}`);
    const updated = (await getRes.json()) as Record<string, unknown>;
    expect(updated.status).toBe("failed");
    expect(String(updated.error_message)).toContain("No model configured");

    sandboxWs.close();
    clientWs.close();
  });
});
