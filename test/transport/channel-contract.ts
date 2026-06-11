/**
 * Shared TransportChannel contract harness.
 *
 * Imported by per-implementation test suites (InProcessChannel,
 * DoWebSocketChannel) to prove every adapter satisfies the port contract.
 * Exercises ONLY the 5 public surface members: name, send, recv, ack,
 * pendingCritical. Fake-only diagnostics (bufferSize, evicted, inject)
 * stay in each adapter's own test file.
 *
 * Each test suite supplies a makeHarness() that returns:
 *   { channel, injectInbound, confirmAck, delivered }
 * where injectInbound pushes a ChannelCommand, confirmAck simulates an
 * ack from the peer, and delivered returns the frames fanned out.
 */

import { describe, it, expect } from "vitest";
import type { ChannelCommand, ChannelEvent, TransportChannel } from "../../src/lib/transport/transport";

export interface ChannelHarness {
  channel: TransportChannel;
  /** Push a command into the channel's inbound queue. */
  injectInbound: (cmd: ChannelCommand) => void;
  /**
   * Simulate the peer acknowledging a critical event. For
   * DoWebSocketChannel this calls channel.ack(id); for demo fakes
   * it may do the same plus record the ack.
   */
  confirmAck: (id: string) => Promise<void>;
  /** Frames that were fanned out to sockets (for assertion). */
  delivered: () => Array<{ id: string; type: string; critical?: boolean }>;
}

export function runChannelContract(
  label: string,
  makeHarness: () => ChannelHarness,
): void {
  describe(`TransportChannel contract — ${label}`, () => {
    // ── name ────────────────────────────────────────────────────

    it("has a non-empty name", () => {
      const { channel } = makeHarness();
      expect(channel.name.length).toBeGreaterThan(0);
    });

    // ── send ─────────────────────────────────────────────────────

    it("send fans out an event frame", () => {
      const h = makeHarness();
      h.channel.send({ id: "ev1", type: "test", payload: {} });
      const frames = h.delivered();
      expect(frames).toHaveLength(1);
      expect(frames[0].id).toBe("ev1");
    });

    it("duplicate event id is silently dropped", async () => {
      const h = makeHarness();
      await h.channel.send({ id: "dup", type: "x", payload: {} });
      await h.channel.send({ id: "dup", type: "x", payload: {} });
      expect(h.delivered()).toHaveLength(1);
    });

    it("critical events are tracked in pendingCritical", async () => {
      const h = makeHarness();
      await h.channel.send({
        id: "crit1",
        type: "execution_complete",
        critical: true,
        payload: {},
      });
      expect(h.channel.pendingCritical()).toBe(1);
    });

    it("non-critical events do not increment pendingCritical", async () => {
      const h = makeHarness();
      await h.channel.send({ id: "nc", type: "token", payload: {} });
      expect(h.channel.pendingCritical()).toBe(0);
    });

    // ── recv ─────────────────────────────────────────────────────

    it("recv returns null when inbox is empty", async () => {
      const h = makeHarness();
      expect(await h.channel.recv()).toBeNull();
    });

    it("recv returns the next inbound command in FIFO order", async () => {
      const h = makeHarness();
      h.injectInbound({ id: "cmd1", type: "ack" });
      h.injectInbound({ id: "cmd2", type: "cancel" });
      expect(await h.channel.recv()).toEqual({ id: "cmd1", type: "ack" });
      expect(await h.channel.recv()).toEqual({ id: "cmd2", type: "cancel" });
      expect(await h.channel.recv()).toBeNull();
    });

    // ── ack / pendingCritical ─────────────────────────────────────

    it("ack clears the pending critical", async () => {
      const h = makeHarness();
      await h.channel.send({
        id: "ackme",
        type: "stop",
        critical: true,
        payload: {},
      });
      expect(h.channel.pendingCritical()).toBe(1);
      await h.channel.ack("ackme");
      expect(h.channel.pendingCritical()).toBe(0);
    });

    it("ack of unknown id is a no-op", async () => {
      const h = makeHarness();
      await h.channel.ack("never-sent");
      expect(h.channel.pendingCritical()).toBe(0);
    });

    it("confirmAck via inbound simulates peer acknowledgement", async () => {
      const h = makeHarness();
      await h.channel.send({
        id: "peer-ack",
        type: "stop",
        critical: true,
        payload: {},
      });
      expect(h.channel.pendingCritical()).toBe(1);
      await h.confirmAck("peer-ack");
      expect(h.channel.pendingCritical()).toBe(0);
    });
  });
}
