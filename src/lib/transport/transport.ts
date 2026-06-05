/**
 * Transport / Channel port — the bidirectional event↔command pipe between the
 * control plane and an agent sandbox (port-catalog.md §3 — Coordination).
 *
 * Guarantees:
 *   - **At-least-once for critical events**: a critical event stays pending
 *     until the caller acknowledges it via ack(id).
 *   - **Ordered**: events are delivered in the order they were sent.
 *   - **Idempotent**: sending the same event id twice is a no-op.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md
 * Invariants: provider-neutral, DI-only, top-level import type, no `: any`.
 */

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

/** An event emitted by the controller toward the channel (outbound). */
export interface ChannelEvent {
  readonly id: string;
  readonly critical?: boolean;
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** A command received from the sandbox direction (inbound). */
export interface ChannelCommand {
  readonly id: string;
  readonly type: string;
}

// ---------------------------------------------------------------------------
// Port
// ---------------------------------------------------------------------------

export interface TransportChannel {
  /** Stable logical name for the channel implementation. */
  readonly name: string;

  /**
   * Buffer one event for delivery. Duplicate ids are silently dropped.
   * Critical events are tracked in a pending set until ack(id) is called
   * and are never evicted during buffer overflow.
   */
  send(event: ChannelEvent): Promise<void>;

  /** Dequeue the next inbound command, or null when the queue is empty. */
  recv(): Promise<ChannelCommand | null>;

  /**
   * Acknowledge a critical event by id, removing it from the pending set.
   * Calling ack for a non-critical or already-acked id is a no-op.
   */
  ack(id: string): Promise<void>;

  /** Number of critical events that have been sent but not yet acknowledged. */
  pendingCritical(): number;
}
