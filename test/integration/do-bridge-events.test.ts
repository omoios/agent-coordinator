/**
 * DO-internal bridge-event contract: ackId + push_complete persistence.
 *
 * Pins two DoD gaps at the SessionDO ↔ bridge WebSocket seam. This file talks
 * directly to a SessionDO stub (not over the public worker) and simulates the
 * sandbox bridge by opening an authed `?type=sandbox` WS and sending raw event
 * JSON — mirroring test/bridge-do-integration.test.ts verbatim. It reads
 * persisted state back through the DO's only read surface for events,
 * `GET /messages/:id/events`.
 *
 * DoD GAP #13 — ACK loop (assertable slice): a critical event carrying a
 *   messageId gets a deterministic, non-empty ackId generated + persisted
 *   (`processSandboxEvent` → `event.ackId = "<type>:<messageId>"`). The
 *   idempotent-dedup half (re-send same ackId → still 1 row) is NOT yet
 *   implemented (`persistEvent` always inserts a fresh UUID row), so it is
 *   skipped + reported. The <500ms timing / ack-back-to-bridge / crash
 *   accumulation detector are e2e and intentionally not asserted here.
 *
 * DoD GAP #18 — push_complete → artifacts row: push_complete now writes a
 *   durable artifacts row (type 'pull_request', url=prUrl), observable via
 *   GET /artifacts and idempotent on the critical-event ackId. Fully asserted.
 */

import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";

const NAMESPACE = "do-bridge-events";

interface PersistedEvent {
  id: string;
  type: string;
  data: Record<string, unknown> | null;
  created_at: number;
}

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

async function readEvents(
  stub: DurableObjectStub,
  messageId: string,
): Promise<PersistedEvent[]> {
  const res = await stub.fetch(
    `http://localhost/messages/${messageId}/events`,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as PersistedEvent[];
}

describe("DO bridge events — ackId + push_complete persistence", () => {
  const TEST_TOKEN = "do-bridge-events-token";
  const TEST_SANDBOX_ID = "do-bridge-events-sandbox-001";

  beforeAll(async () => {
    // No public-worker schema is needed: this file drives the DO's own private
    // SQLite directly. Kept here to match the integration-suite convention.
  });

  beforeEach(async () => {
    const stub = createStub();
    // Bootstrap the DO with a matching auth-token hash so the sandbox WS auths.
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

  // ── GAP #13 — ackId generation + persistence ───────────────────────────────

  it("stamps a non-empty deterministic ackId on a critical event carrying a messageId", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const messageId = "ack-msg-1";
    ws.send(
      JSON.stringify({
        type: "execution_complete",
        messageId,
        success: true,
      }),
    );

    // Allow async processSandboxEvent → persistEvent to land.
    await new Promise((r) => setTimeout(r, 200));

    const events = await readEvents(stub, messageId);
    const completes = events.filter((e) => e.type === "execution_complete");
    expect(completes.length).toBeGreaterThanOrEqual(1);

    // ackId is persisted inside the event's `data` JSON (no dedicated column).
    const ackId = completes[0].data?.ackId as string | undefined;
    expect(typeof ackId).toBe("string");
    expect(ackId).toBeTruthy();
    // Deterministic shape "<eventType>:<messageId>" (session-do processSandboxEvent).
    expect(ackId).toBe(`execution_complete:${messageId}`);

    ws.close();
  });

  // The actual "re-sent until ACKed" contract: the DO replies with an
  // {type:"ack", ackId} frame on the SAME bridge socket the instant it receives
  // a critical event (session-do.ts:574). The bridge re-sends until it sees this
  // frame; the events_ack_id_uidx dedup (tested below) collapses the re-sends.
  // (Note: the DO-side `pendingAcks` map is vestigial — set+deleted, never read
  // to drive a resend; the guarantee lives entirely in this immediate ack +
  // bridge resend + persistence dedup.)
  it("acks a critical event back to the bridge with {type:'ack', ackId} on the same socket", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const acks: Array<Record<string, unknown>> = [];
    ws.addEventListener("message", (e: MessageEvent) => {
      try {
        const msg = JSON.parse(String(e.data)) as Record<string, unknown>;
        if (msg.type === "ack") acks.push(msg);
      } catch {
        /* ignore non-JSON control frames */
      }
    });

    const messageId = "ack-back-msg-1";
    ws.send(JSON.stringify({ type: "execution_complete", messageId, success: true }));

    await new Promise((r) => setTimeout(r, 200));

    expect(acks.length).toBeGreaterThanOrEqual(1);
    expect(acks[0].ackId).toBe(`execution_complete:${messageId}`);

    ws.close();
  });

  it("does NOT stamp an ackId on a non-critical event (token)", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const messageId = "ack-msg-noncritical";
    ws.send(
      JSON.stringify({
        type: "token",
        content: "hello",
        messageId,
      }),
    );

    await new Promise((r) => setTimeout(r, 200));

    const events = await readEvents(stub, messageId);
    const tokens = events.filter((e) => e.type === "token");
    expect(tokens.length).toBeGreaterThanOrEqual(1);
    // token is not in CRITICAL_EVENT_TYPES → no ackId is generated.
    expect(tokens[0].data?.ackId).toBeUndefined();

    ws.close();
  });

  // Idempotent dedup: persistEvent now INSERT OR IGNOREs against the partial-unique
  // events_ack_id_uidx index, so a re-sent critical event (same ackId) collapses to
  // a single persisted row.
  it("re-sending the same critical event/ackId persists exactly 1 row (idempotent dedup)", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const messageId = "ack-dedup-msg-1";
    const payload = JSON.stringify({ type: "execution_complete", messageId, success: true });

    // A bridge re-send after a missed ack: the same critical event twice. Both
    // resolve to ackId "execution_complete:<messageId>".
    ws.send(payload);
    await new Promise((r) => setTimeout(r, 150));
    ws.send(payload);
    await new Promise((r) => setTimeout(r, 200));

    const events = await readEvents(stub, messageId);
    const completes = events.filter((e) => e.type === "execution_complete");
    expect(completes.length).toBe(1);

    ws.close();
  });

  // ── GAP #18 — push_complete persistence + artifacts row ─────────────────────

  it("persists push_complete (carrying prUrl) as a push_complete event", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const messageId = "push-msg-1";
    const prUrl = "https://github.com/acme/x/pull/1";
    ws.send(
      JSON.stringify({
        type: "push_complete",
        messageId,
        prUrl,
        branchName: "feature/x",
      }),
    );

    await new Promise((r) => setTimeout(r, 200));

    const events = await readEvents(stub, messageId);
    const pushes = events.filter((e) => e.type === "push_complete");
    expect(pushes.length).toBeGreaterThanOrEqual(1);
    // The full bridge payload (incl. prUrl) is preserved in the event `data`.
    expect(pushes[0].data?.prUrl).toBe(prUrl);
    // push_complete is a critical event → it also gets an ackId.
    expect(pushes[0].data?.ackId).toBe(`push_complete:${messageId}`);

    ws.close();
  });

  // push_complete now writes a durable artifacts row (type 'pull_request', url =
  // prUrl), observable via GET /artifacts on the DO.
  it("inserts an artifacts row carrying the PR URL on push_complete", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const messageId = "push-artifact-msg-1";
    const prUrl = "https://github.com/acme/x/pull/42";
    ws.send(
      JSON.stringify({
        type: "push_complete",
        messageId,
        prUrl,
        branchName: "feature/y",
      }),
    );

    await new Promise((r) => setTimeout(r, 200));

    const res = await stub.fetch("http://localhost/artifacts");
    expect(res.status).toBe(200);
    const artifacts = (await res.json()) as Array<{ type: string; url: string }>;
    const pr = artifacts.find((a) => a.url === prUrl);
    expect(pr).toBeDefined();
    expect(pr?.type).toBe("pull_request");

    ws.close();
  });

  // The critical-event ackId keys the artifacts row (INSERT OR IGNORE), so a
  // bridge re-send after a missed ack collapses to exactly one artifact.
  it("dedups the artifacts row when push_complete is re-sent (same ackId)", async () => {
    const stub = createStub();
    const ws = await openSandboxWebSocket(stub, TEST_TOKEN, TEST_SANDBOX_ID);

    const messageId = "push-artifact-dedup-1";
    const prUrl = "https://github.com/acme/x/pull/99";
    const payload = JSON.stringify({ type: "push_complete", messageId, prUrl });
    ws.send(payload);
    await new Promise((r) => setTimeout(r, 150));
    ws.send(payload);
    await new Promise((r) => setTimeout(r, 200));

    const res = await stub.fetch("http://localhost/artifacts");
    const artifacts = (await res.json()) as Array<{ url: string }>;
    expect(artifacts.filter((a) => a.url === prUrl)).toHaveLength(1);

    ws.close();
  });
});
