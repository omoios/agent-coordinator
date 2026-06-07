/**
 * Non-idempotent retry tripwire — proves the transport layer deduplicates
 * by event ID so a consumer never receives duplicate events.
 *
 * InProcessChannel buffers events in a FIFO queue. A consumer reads from
 * that buffer. The dedup Set (#seen) in send() ensures sending the same
 * event id twice only inserts one copy — the consumer processes each
 * unique event id at most once.
 *
 * If someone removes the `#seen.has(event.id)` early-return in
 * InProcessChannel.send() (src/lib/transport/in-process-channel.ts:57),
 * a duplicate event id would buffer a second copy, and the consumer
 * would process the same event twice — violating the idempotency
 * guarantee (port-catalog.md §3).
 *
 * @rule R19, R22 — idempotency (R9–R22 lifecycle, event sourcing, effects)
 */

import { describe, it, expect } from "vitest";
import { InProcessChannel } from "../../../src/lib/transport/in-process-channel";
import type { ChannelEvent } from "../../../src/lib/transport/transport";

// ---------------------------------------------------------------------------
// Consumer helper
// ---------------------------------------------------------------------------

/**
 * Thin consumer wrapper around InProcessChannel.
 *
 * A "consumer" reads events from the channel's buffer. This wrapper
 * tracks which unique events were actually delivered to the buffer
 * (i.e. passed the dedup gate in send()).
 */
class ChannelConsumer {
  readonly #channel: InProcessChannel;

  /** Events that were delivered to the consumer (one per unique id). */
  readonly received: ChannelEvent[] = [];

  constructor() {
    this.#channel = new InProcessChannel();
  }

  /**
   * Send an event through the channel and record it as delivered when
   * it passes the dedup gate and lands in the consumer's buffer.
   */
  async send(event: ChannelEvent): Promise<void> {
    const before = this.#channel.bufferSize;
    await this.#channel.send(event);
    // buffer grew → event was not a duplicate and entered the consumer queue.
    if (this.#channel.bufferSize > before) {
      this.received.push(event);
    }
  }
}

// ---------------------------------------------------------------------------
// Tripwire
// ---------------------------------------------------------------------------

describe("tripwire — non-idempotent retry", () => {
  it("same event id sent twice delivers only one event to consumer", async () => {
    const consumer = new ChannelConsumer();

    await consumer.send({ id: "dup", type: "ping", critical: false, payload: {} });
    await consumer.send({ id: "dup", type: "ping", critical: false, payload: {} });

    // Tripwire: if the #seen dedup Set in InProcessChannel.send() is
    // removed, the consumer buffer grows to 2 and this assertion fails.
    expect(consumer.received).toHaveLength(1);
  });

  it("different event ids both reach the consumer", async () => {
    const consumer = new ChannelConsumer();

    await consumer.send({ id: "a", type: "first", critical: false, payload: {} });
    await consumer.send({ id: "b", type: "second", critical: false, payload: {} });

    // Proves the dedup gate doesn't interfere with distinct events.
    expect(consumer.received).toHaveLength(2);
  });
});
