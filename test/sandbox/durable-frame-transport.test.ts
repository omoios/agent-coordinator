/**
 * T1 gate — the durable transport carries ACP frames with at-least-once across a
 * reconnect (the ACP analog of the bridge B6 invariant), plus the criticality
 * classifier and the durableAcpStream survival property. Runs in the Workers pool
 * against an in-memory raw transport (no real socket, deterministic).
 *
 * @rule R28 — at-least-once delivery survives reconnect (resume-from-ack)
 */
import { describe, it, expect } from "vitest";
import { DurableFrameTransport, type FrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../../src/lib/sandbox/local-bridge/durable-acp-stream";

// Controllable in-memory raw transport — the test plays the wire + the peer.
class RawHarness implements FrameTransport {
  readonly sent: Array<Record<string, unknown>> = [];
  connects = 0;
  #frame?: (f: unknown) => void;
  #close?: (i: { code: number }) => void | Promise<void>;

  async connect(): Promise<void> {
    this.connects += 1;
  }
  async send(frame: unknown): Promise<void> {
    this.sent.push(frame as Record<string, unknown>);
  }
  onFrame(handler: (f: unknown) => void): void {
    this.#frame = handler;
  }
  onClose(handler: (i: { code: number }) => void): void {
    this.#close = handler;
  }
  async close(): Promise<void> {}

  // test controls
  deliver(env: unknown): void {
    this.#frame?.(env);
  }
  async drop(code = 1006): Promise<void> {
    await this.#close?.({ code });
  }
  framesOfType(t: string): Array<Record<string, unknown>> {
    return this.sent.filter((f) => f.t === t);
  }
}

const ACP_RESPONSE = { jsonrpc: "2.0", id: 7, result: { stopReason: "end_turn" } }; // critical (has id)
const ACP_NOTIFY = { jsonrpc: "2.0", method: "session/update", params: { sessionUpdate: "agent_message_chunk" } }; // best-effort

function makeDurable(raw: RawHarness) {
  return new DurableFrameTransport(raw, { isCritical: acpIsCritical, sleep: async () => {} });
}

describe("acpIsCritical", () => {
  it("requests and responses (have an id) are critical; notifications are not", () => {
    expect(acpIsCritical({ method: "session/prompt", id: 1 })).toBe(true); // request
    expect(acpIsCritical(ACP_RESPONSE)).toBe(true); // response
    expect(acpIsCritical(ACP_NOTIFY)).toBe(false); // notification
    expect(acpIsCritical({ id: null })).toBe(false);
    expect(acpIsCritical("nope")).toBe(false);
  });
});

describe("DurableFrameTransport — at-least-once ACP frames across reconnect", () => {
  it("D1: a critical ACP frame is enveloped + sent; non-critical isn't pending-tracked", async () => {
    const raw = new RawHarness();
    const d = makeDurable(raw);
    await d.connect();

    await d.send(ACP_RESPONSE);
    await d.send(ACP_NOTIFY);
    const frames = raw.framesOfType("frame");
    expect(frames.length).toBe(2);
    expect(frames[0].ackId).toBeTruthy(); // critical → ackId
    expect(frames[0].payload).toEqual(ACP_RESPONSE);
    expect(frames[1].ackId).toBeUndefined(); // notification → no ackId
    expect(d.pendingAcks).toBe(1);
  });

  it("D2: an un-ack'd critical SURVIVES a drop — re-sent on reconnect; ack stops resend", async () => {
    const raw = new RawHarness();
    const d = makeDurable(raw);
    await d.connect();
    await d.send(ACP_RESPONSE);
    const before = raw.framesOfType("frame").length;
    expect(d.pendingAcks).toBe(1);

    await raw.drop(); // transient WS drop
    expect(raw.connects).toBe(2); // reconnected internally
    expect(raw.framesOfType("frame").length).toBeGreaterThan(before); // critical re-sent
    expect(d.pendingAcks).toBe(1); // still awaiting ack

    // Peer acks (using the ackId the durable transport assigned).
    const ackId = raw.framesOfType("frame")[0].ackId as string;
    raw.deliver({ t: "ack", ackId });
    expect(d.pendingAcks).toBe(0);

    const afterAck = raw.framesOfType("frame").length;
    await raw.drop();
    expect(raw.connects).toBe(3);
    expect(raw.framesOfType("frame").length).toBe(afterAck); // acked → NOT re-sent (no infinite dup)
  });

  it("D3: a non-critical frame is NOT re-sent on reconnect", async () => {
    const raw = new RawHarness();
    const d = makeDurable(raw);
    await d.connect();
    await d.send(ACP_NOTIFY);
    const before = raw.framesOfType("frame").length;
    await raw.drop();
    expect(raw.framesOfType("frame").length).toBe(before); // best-effort, not replayed
  });

  it("D4: inbound critical frames are acked + deduped (delivered exactly once)", async () => {
    const raw = new RawHarness();
    const d = makeDurable(raw);
    const received: unknown[] = [];
    d.onFrame((f) => received.push(f));
    await d.connect();

    const inbound = { t: "frame", seq: 1, ackId: "peer:1", payload: ACP_RESPONSE };
    raw.deliver(inbound);
    raw.deliver(inbound); // duplicate (peer re-sent across its own reconnect)

    expect(received).toEqual([ACP_RESPONSE]); // delivered exactly once
    expect(raw.framesOfType("ack").length).toBe(2); // but acked each time (idempotent)
    expect(raw.framesOfType("ack")[0].ackId).toBe("peer:1");
  });
});

describe("durableAcpStream — survives a transient drop", () => {
  it("D5: a write goes through; a received frame reaches the readable", async () => {
    const raw = new RawHarness();
    const d = makeDurable(raw);
    await d.connect();
    const stream = durableAcpStream(d);

    const writer = stream.writable.getWriter();
    await writer.write(ACP_RESPONSE as never);
    expect(raw.framesOfType("frame")[0].payload).toEqual(ACP_RESPONSE);

    const reader = stream.readable.getReader();
    raw.deliver({ t: "frame", seq: 1, payload: ACP_NOTIFY });
    const { value } = await reader.read();
    expect(value).toEqual(ACP_NOTIFY);
  });

  it("D6: a transient drop does NOT end the readable (the connection survives)", async () => {
    const raw = new RawHarness();
    const d = makeDurable(raw);
    await d.connect();
    const stream = durableAcpStream(d);
    const reader = stream.readable.getReader();

    await raw.drop(); // transient — durable reconnects internally
    raw.deliver({ t: "frame", seq: 2, payload: ACP_NOTIFY }); // post-reconnect frame still flows
    const { value, done } = await reader.read();
    expect(done).toBe(false);
    expect(value).toEqual(ACP_NOTIFY);
  });
});
