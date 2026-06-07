/**
 * T2 building block — the DO-side CfWsFrameTransport round-trips opaque frames
 * through the durable wrapper (the pumped-inbound / send-outbound flavor a
 * hibernating DO needs), and `rebind` swaps the socket on a sandbox reconnect.
 *
 * @rule R8 — boundary I/O: malformed inbound is dropped, not dispatched
 */
import { describe, it, expect } from "vitest";
import { CfWsFrameTransport, type CfSocket } from "../../src/lib/sandbox/local-bridge/cf-ws-frame-transport";
import { DurableFrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";

class FakeSocket implements CfSocket {
  readonly sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
}

describe("CfWsFrameTransport (DO side)", () => {
  it("sends frames as JSON and pumps inbound via feed()", async () => {
    const socket = new FakeSocket();
    const transport = new CfWsFrameTransport(socket);
    const received: unknown[] = [];
    transport.onFrame((f) => received.push(f));
    await transport.connect();

    await transport.send({ hello: "world" });
    expect(JSON.parse(socket.sent[0])).toEqual({ hello: "world" });

    transport.feed(JSON.stringify({ from: "sandbox" }));
    expect(received).toEqual([{ from: "sandbox" }]);

    transport.feed("not json"); // malformed → dropped, not dispatched
    expect(received.length).toBe(1);
  });

  it("round-trips through the durable wrapper (ACP criticality + ack)", async () => {
    const socket = new FakeSocket();
    const durable = new DurableFrameTransport(new CfWsFrameTransport(socket), { isCritical: acpIsCritical });
    await durable.connect();

    await durable.send({ jsonrpc: "2.0", id: 1, result: {} }); // critical (has id)
    const env = JSON.parse(socket.sent[0]);
    expect(env.t).toBe("frame");
    expect(env.ackId).toBeTruthy(); // critical → ack-tracked
    expect(durable.pendingAcks).toBe(1);
  });

  it("rebind swaps the underlying socket (sandbox reconnect → DO re-accept)", async () => {
    const first = new FakeSocket();
    const second = new FakeSocket();
    const transport = new CfWsFrameTransport(first);
    await transport.send({ n: 1 });
    transport.rebind(second);
    await transport.send({ n: 2 });
    expect(first.sent.length).toBe(1);
    expect(JSON.parse(second.sent[0])).toEqual({ n: 2 });
  });
});
