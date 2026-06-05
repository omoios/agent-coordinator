/**
 * In-process TransportChannel — buffers events in memory and exposes an inject
 * helper for test/simulation commands.
 *
 * Guarantees (port-catalog.md §3):
 *   - At-least-once for critical events (pending until acked).
 *   - Ordered delivery of events (FIFO).
 *   - Idempotent on duplicate event id (first write wins).
 *   - Buffer overflow evicts the oldest **non-critical** event; critical events
 *     are never evicted.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md
 * Invariants: DI-only, no `: any`, no `new Promise(...)`.
 */

import type { ChannelCommand, ChannelEvent, TransportChannel } from "./transport";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface InProcessChannelOptions {
  /** Maximum number of buffered events (default 1000). */
  readonly maxBuffer?: number;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class InProcessChannel implements TransportChannel {
  readonly name = "in-process";

  readonly #maxBuffer: number;
  /** Ordered event buffer (FIFO). */
  readonly #buffer: ChannelEvent[] = [];
  /** Event ids we have already seen (idempotency guard). */
  readonly #seen = new Set<string>();
  /** Critical event ids awaiting acknowledgement. */
  readonly #pendingCritical = new Set<string>();
  /** Inbound command queue (pushed via inject, consumed via recv). */
  readonly #inbox: ChannelCommand[] = [];

  /** Count of non-critical events evicted due to buffer overflow. */
  #evicted = 0;

  constructor(opts?: InProcessChannelOptions) {
    this.#maxBuffer = opts?.maxBuffer ?? 1000;
  }

  // -----------------------------------------------------------------------
  // TransportChannel
  // -----------------------------------------------------------------------

  async send(event: ChannelEvent): Promise<void> {
    // Idempotent — ignore duplicates.
    if (this.#seen.has(event.id)) return;
    this.#seen.add(event.id);

    // If the buffer is full, try to evict the oldest non-critical event.
    while (this.#buffer.length >= this.#maxBuffer) {
      const evictable = this.#buffer.findIndex(
        (e) => !e.critical && !this.#pendingCritical.has(e.id),
      );
      if (evictable === -1) {
        // Every buffered event is critical — cannot evict. The caller may
        // still proceed because the send succeeds (critical events must never
        // be dropped). The buffer is temporarily over capacity.
        break;
      }
      const removed = this.#buffer.splice(evictable, 1)[0];
      this.#seen.delete(removed.id);
      this.#evicted++;
    }

    this.#buffer.push(event);

    if (event.critical) {
      this.#pendingCritical.add(event.id);
    }
  }

  async recv(): Promise<ChannelCommand | null> {
    const cmd = this.#inbox.shift();
    return cmd ?? null;
  }

  async ack(id: string): Promise<void> {
    this.#pendingCritical.delete(id);
  }

  pendingCritical(): number {
    return this.#pendingCritical.size;
  }

  // -----------------------------------------------------------------------
  // Test helper
  // -----------------------------------------------------------------------

  /** Push a command into the inbound queue (FIFO). */
  inject(cmd: ChannelCommand): void {
    this.#inbox.push(cmd);
  }

  // -----------------------------------------------------------------------
  // Diagnostics
  // -----------------------------------------------------------------------

  /** Number of events currently buffered. */
  get bufferSize(): number {
    return this.#buffer.length;
  }

  /** Number of non-critical events evicted due to buffer overflow. */
  get evicted(): number {
    return this.#evicted;
  }
}
