/**
 * Node lane — LocalSandboxBridge over a REAL WebSocket (WsBridgeTransport) against
 * the real FakeControlPlane WS server. Proves the wire round-trip + reconnect-resume
 * + fatal-handshake-exit that the in-pool conformance suite proves only at the
 * logic level. Epic-04 S2 (the "real fake control plane working 100%").
 *
 * @rule R28 — at-least-once delivery survives reconnect (resume-from-ack)
 */
import { afterEach, describe, expect, it } from "vitest";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";
import { startFakeControlPlane, type FakeControlPlane } from "../../src/lib/sandbox/local-bridge/fake-control-plane";
import { WsBridgeTransport } from "../../src/lib/sandbox/local-bridge/ws-bridge-transport";
import { LocalSandboxBridge, FatalHandshakeError } from "../../src/lib/sandbox/local-bridge/local-sandbox-bridge";

const TOKENS: AgentEvent[] = [
  { kind: "token", messageId: "", seq: 1, payload: { text: "hi " } },
  { kind: "token", messageId: "", seq: 2, payload: { text: "there" } },
];

let cp: FakeControlPlane;
let bridge: LocalSandboxBridge | undefined;

afterEach(async () => {
  await bridge?.stop("test-teardown").catch(() => {});
  bridge = undefined;
  await cp?.close();
});

function makeBridge(s: { sandboxId: string; sessionId: string; sandboxAuthToken: string; controlPlaneUrl: string }, authToken = s.sandboxAuthToken) {
  const identity = { sandboxId: s.sandboxId, sessionId: s.sessionId, authToken, controlPlaneUrl: s.controlPlaneUrl };
  return new LocalSandboxBridge(
    { agent: new FakeCodingAgent(TOKENS), transport: new WsBridgeTransport(identity), identity },
    { heartbeatMs: 0, reconnect: { baseMs: 10, maxMs: 50, maxAttempts: 5 } },
  );
}

describe("LocalSandboxBridge over real WebSocket ↔ FakeControlPlane", () => {
  it("dials back, handshakes, and streams a prompt to terminal", async () => {
    cp = await startFakeControlPlane();
    const sb = cp.provisionSandbox();
    bridge = makeBridge(sb);

    await bridge.run();
    await cp.waitForReady(sb.sandboxId);

    cp.send(sb.sandboxId, { type: "prompt", content: "hello", messageId: "m1", model: null });
    await cp.waitForEvent(sb.sandboxId, (e) => e.type === "execution_complete");

    expect(cp.countOf(sb.sandboxId, "token")).toBeGreaterThanOrEqual(1);
    expect(cp.countOf(sb.sandboxId, "execution_complete")).toBe(1);
    expect(cp.eventsFor(sb.sandboxId).find((e) => e.type === "execution_complete")?.ackId).toBe("execution_complete:m1");
  });

  it("an un-ack'd critical survives a real disconnect — re-sent on reconnect", async () => {
    cp = await startFakeControlPlane();
    cp.setAutoAck(false); // we control acking to force the re-send path
    const sb = cp.provisionSandbox();
    bridge = makeBridge(sb);

    await bridge.run();
    await cp.waitForReady(sb.sandboxId);
    cp.send(sb.sandboxId, { type: "prompt", content: "hello", messageId: "m1", model: null });
    await cp.waitForEvent(sb.sandboxId, (e) => e.type === "execution_complete");
    expect(bridge.status().pendingAcks).toBe(1);

    // Real socket drop → bridge reconnects → re-sends the un-ack'd terminal.
    cp.dropConnection(sb.sandboxId);
    await cp.waitForReconnect(sb.sandboxId);
    await cp.waitForEvent(sb.sandboxId, (e) => e.type === "execution_complete" && cp.countOf(sb.sandboxId, "execution_complete") >= 2);
    expect(cp.connectCount(sb.sandboxId)).toBe(2);
    expect(cp.countOf(sb.sandboxId, "execution_complete")).toBeGreaterThanOrEqual(2);

    // Ack it → no further re-send (no infinite dup).
    cp.ack(sb.sandboxId, "execution_complete:m1");
    await new Promise((r) => setTimeout(r, 30));
    expect(bridge.status().pendingAcks).toBe(0);
  });

  it("a fatal handshake status (bad token → 401) makes run() exit, not retry", async () => {
    cp = await startFakeControlPlane();
    const sb = cp.provisionSandbox();
    bridge = makeBridge(sb, "wrong-token"); // token hash won't match → CP rejects upgrade 401

    await expect(bridge.run()).rejects.toBeInstanceOf(FatalHandshakeError);
    expect(cp.connectCount(sb.sandboxId)).toBe(0); // never completed a handshake
  });
});
