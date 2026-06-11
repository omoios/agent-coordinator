/**
 * DoWebSocketChannel conformance + fault tests.
 *
 * Runs the shared TransportChannel contract harness against the real
 * DoWebSocketChannel adapter with a fake WebSocketHub. Also exercises
 * the 6-fault catalog: disconnection, reconnection-replay,
 * buffer-overflow-eviction, out-of-order, duplicate-critical.
 *
 * The fake hub records sent frames so assertions can inspect what
 * was fanned out to sandbox sockets.
 */

import { describe, it, expect } from "vitest";
import {
  DoWebSocketChannel,
  type WebSocketHub,
  type WsSocket,
} from "../../src/lib/transport/do-websocket-channel";
import { runChannelContract, type ChannelHarness } from "./channel-contract";

// ── Fake WebSocketHub ────────────────────────────────────────────────

interface FakeSocket extends WsSocket {
  readonly frames: Array<{ id: string; type: string; critical?: boolean }>;
}

class FakeHub implements WebSocketHub {
  #sockets: FakeSocket[] = [];

  connect(): FakeSocket {
    const sock: FakeSocket = {
      frames: [],
      send(data: string) {
        const parsed = JSON.parse(data) as {
          id: string;
          type: string;
          critical?: boolean;
        };
        this.frames.push({
          id: parsed.id,
          type: parsed.type,
          critical: parsed.critical,
        });
      },
    };
    this.#sockets.push(sock);
    return sock;
  }

  disconnectAll(): void {
    this.#sockets = [];
  }

  sandboxSockets(): Iterable<WsSocket> {
    return this.#sockets;
  }

  /** All frames sent across all sockets. */
  allFrames(): Array<{ id: string; type: string; critical?: boolean }> {
    return this.#sockets.flatMap((s) => s.frames);
  }
}

// ── Harness factory ──────────────────────────────────────────────────

function makeHarness(): {
  channel: DoWebSocketChannel;
  hub: FakeHub;
  harness: ChannelHarness;
} {
  const hub = new FakeHub();
  hub.connect(); // one connected socket by default
  const channel = new DoWebSocketChannel(hub, { maxBuffer: 3 }); // small buffer for eviction tests
  return {
    channel,
    hub,
    harness: {
      channel,
      injectInbound: (cmd) => channel.enqueueInbound(cmd),
      confirmAck: async (id) => channel.ack(id),
      delivered: () => hub.allFrames(),
    },
  };
}

// ── Shared contract ──────────────────────────────────────────────────

runChannelContract("DoWebSocketChannel (fake hub)", () => makeHarness().harness);

// ── Fault tests ──────────────────────────────────────────────────────

describe("DoWebSocketChannel — faults", () => {
  // ── Disconnection ──────────────────────────────────────────────

  it("disconnection: send buffers without throwing, pendingCritical retained", async () => {
    const { channel, hub } = makeHarness();
    hub.disconnectAll();

    await channel.send({
      id: "dc1",
      type: "stop",
      critical: true,
      payload: {},
    });

    // No sockets → no frames delivered, but event is buffered + pending
    expect(hub.allFrames()).toHaveLength(0);
    expect(channel.pendingCritical()).toBe(1);
  });

  // ── Reconnection replay ────────────────────────────────────────

  it("reconnection-replay: pending criticals re-sent on reconnect", async () => {
    const { channel, hub } = makeHarness();
    hub.disconnectAll();

    await channel.send({
      id: "replay1",
      type: "stop",
      critical: true,
      payload: {},
    });
    await channel.send({
      id: "replay2",
      type: "snapshot",
      critical: true,
      payload: {},
    });

    // Reconnect
    hub.connect();
    channel.replayPending();

    const frames = hub.allFrames();
    expect(frames).toHaveLength(2);
    expect(frames.map((f) => f.id)).toContain("replay1");
    expect(frames.map((f) => f.id)).toContain("replay2");
  });

  it("reconnection-replay: re-sends pending criticals each time called", async () => {
    const { channel, hub } = makeHarness();
    hub.disconnectAll();

    await channel.send({
      id: "idem",
      type: "stop",
      critical: true,
      payload: {},
    });

    hub.connect();
    channel.replayPending();
    channel.replayPending(); // second replay — re-sends (idempotency is on send(), not replayPending())

    // Each replay fans out the pending critical event
    expect(hub.allFrames()).toHaveLength(2);
  });

  // ── Buffer overflow — non-critical eviction ────────────────────

  it("buffer-overflow: oldest non-critical evicted, criticals pinned", async () => {
    const { channel, hub } = makeHarness();

    // Fill buffer with 3 events (maxBuffer=3)
    await channel.send({ id: "nc1", type: "token", payload: {} });
    await channel.send({ id: "nc2", type: "token", payload: {} });
    await channel.send({
      id: "crit",
      type: "stop",
      critical: true,
      payload: {},
    });

    expect(channel.bufferSize).toBe(3);

    // 4th non-critical event → oldest non-critical evicted (nc1)
    await channel.send({ id: "nc3", type: "token", payload: {} });

    expect(channel.bufferSize).toBe(3);
    expect(channel.evicted).toBe(1);

    // Critical event is still pending
    expect(channel.pendingCritical()).toBe(1);
    // nc3 was delivered (the eviction happened before fan-out of the 4th event)
    const frames = hub.allFrames();
    expect(frames.some((f) => f.id === "nc3")).toBe(true);
  });

  // ── Out-of-order ───────────────────────────────────────────────

  it("out-of-order: recv returns commands in FIFO order regardless of send order", async () => {
    const { channel } = makeHarness();

    channel.enqueueInbound({ id: "a", type: "ack" });
    channel.enqueueInbound({ id: "b", type: "cancel" });
    channel.enqueueInbound({ id: "c", type: "ack" });

    expect(await channel.recv()).toEqual({ id: "a", type: "ack" });
    expect(await channel.recv()).toEqual({ id: "b", type: "cancel" });
    expect(await channel.recv()).toEqual({ id: "c", type: "ack" });
  });

  // ── Duplicate critical ─────────────────────────────────────────

  it("duplicate-critical: same id sent twice = one pending, one frame", async () => {
    const { channel, hub } = makeHarness();

    await channel.send({
      id: "dup-crit",
      type: "stop",
      critical: true,
      payload: {},
    });
    await channel.send({
      id: "dup-crit",
      type: "stop",
      critical: true,
      payload: {},
    });

    expect(channel.pendingCritical()).toBe(1);
    expect(hub.allFrames()).toHaveLength(1);
  });

  // ── Socket error tolerance ─────────────────────────────────────

  it("socket error: send continues after one socket throws", () => {
    const { channel, hub } = makeHarness();
    const badSock: FakeSocket = {
      frames: [],
      send(_data: string) {
        throw new Error("socket closed");
      },
    };
    // Replace hub's internal list (hack via disconnect+manual)
    hub.disconnectAll();
    // Connect a good socket after the bad one
    const goodSock = hub.connect();
    // Push the bad socket in directly via sandboxSockets override
    // (The fake hub doesn't expose this — test via constructor injection)
    // Instead: verify the try/catch in #fanOut by constructing a hub
    // that returns a mix of throwing and non-throwing sockets.
    const hub2 = new (class implements WebSocketHub {
      *sandboxSockets() {
        yield {
          send(_: string) {
            throw new Error("boom");
          },
        };
        yield goodSock;
      }
    })();
    const ch2 = new DoWebSocketChannel(hub2);
    ch2.send({ id: "err-test", type: "token", payload: {} });

    // The good socket still got the frame
    expect(goodSock.frames).toHaveLength(1);
    expect(goodSock.frames[0].id).toBe("err-test");
  });
});
