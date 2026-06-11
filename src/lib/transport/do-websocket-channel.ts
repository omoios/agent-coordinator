/**
 * DoWebSocketChannel — real TransportChannel adapter backed by the DO's sandbox
 * WebSocket hub. Fans outbound events to connected sandbox sockets and drains
 * inbound commands from a FIFO the DO's webSocketMessage handler feeds.
 *
 * Guarantees (matching InProcessChannel):
 *   - At-least-once for critical events (pending until acked, retained for replay).
 *   - Ordered delivery (FIFO outbound buffer).
 *   - Idempotent on duplicate event id (first write wins).
 *   - Buffer overflow evicts the oldest non-critical event; criticals are pinned.
 *
 * WebSocketHub seam: injects sandbox socket access for testability.
 * In production the DO supplies a ctx.getWebSockets("sandbox")-backed impl.
 *
 * Spec: src/lib/transport/transport.ts
 * Invariants: provider-neutral, DI-only, top-level import type.
 */

import type { ChannelCommand, ChannelEvent, TransportChannel } from "./transport";

// ── WebSocketHub seam ────────────────────────────────────────────────

/** Minimal socket view the adapter needs — send only, no lifecycle. */
export interface WsSocket {
  send(data: string): void;
}

/** Injection seam for sandbox WebSocket access (testable via fake hub). */
export interface WebSocketHub {
  /** Currently connected sandbox sockets. Empty when disconnected. */
  sandboxSockets(): Iterable<WsSocket>;
}

// ── Options ───────────────────────────────────────────────────────────

export interface DoWebSocketChannelOptions {
  /** Maximum number of buffered non-critical events (default 1000). */
  readonly maxBuffer?: number;
}

// ── Implementation ────────────────────────────────────────────────────

export class DoWebSocketChannel implements TransportChannel {
  readonly name = "do-websocket";

  readonly #hub: WebSocketHub;
  readonly #maxBuffer: number;

  /** Ordered outbound event buffer (FIFO). */
  readonly #buffer: ChannelEvent[] = [];
  /** Event ids already seen (idempotency guard). */
  readonly #seen = new Set<string>();
  /** Critical event ids awaiting acknowledgement. */
  readonly #pendingCritical = new Set<string>();
  /** Inbound command queue (produced by enqueueInbound, consumed by recv). */
  readonly #inbox: ChannelCommand[] = [];

  /** Count of non-critical events evicted due to buffer overflow. */
  #evicted = 0;

  constructor(hub: WebSocketHub, opts?: DoWebSocketChannelOptions) {
    this.#hub = hub;
    this.#maxBuffer = opts?.maxBuffer ?? 1000;
  }

  // ── TransportChannel ──────────────────────────────────────────────

  async send(event: ChannelEvent): Promise<void> {
    // Idempotency: duplicate id = silent no-op.
    if (this.#seen.has(event.id)) return;
    this.#seen.add(event.id);

    // Enqueue in the ordered buffer.
    this.#buffer.push(event);

    // Evict oldest non-critical if over capacity.
    while (this.#buffer.length > this.#maxBuffer) {
      const idx = this.#buffer.findIndex((e) => !(e.critical ?? false));
      if (idx === -1) break; // all remaining are critical — pinned
      this.#buffer.splice(idx, 1);
      this.#seen.delete(this.#buffer[idx]?.id ?? "");
      this.#evicted++;
    }

    // Track criticals for pending-ack set.
    if (event.critical) {
      this.#pendingCritical.add(event.id);
    }

    // Fan out to connected sandbox sockets.
    this.#fanOut(event);
  }

  async recv(): Promise<ChannelCommand | null> {
    return this.#inbox.shift() ?? null;
  }

  async ack(id: string): Promise<void> {
    this.#pendingCritical.delete(id);
  }

  pendingCritical(): number {
    return this.#pendingCritical.size;
  }

  // ── Producer (called by the DO's webSocketMessage handler) ─────────

  /** Push a command from the sandbox into the inbound queue (FIFO). */
  enqueueInbound(cmd: ChannelCommand): void {
    this.#inbox.push(cmd);
  }

  // ── Reconnection replay ────────────────────────────────────────────

  /**
   * Re-send every pending critical event to all connected sandbox sockets.
   * Idempotent on event.id (the sandbox ignores duplicates). Called when
   * the sandbox reconnects after a disconnect, so critical commands
   * (prompt, stop, snapshot) are not lost during the reconnect window.
   */
  replayPending(): void {
    for (const event of this.#buffer) {
      if ((event.critical ?? false) && this.#pendingCritical.has(event.id)) {
        this.#fanOut(event);
      }
    }
  }

  // ── Diagnostics ────────────────────────────────────────────────────

  /** Number of events currently buffered. */
  get bufferSize(): number {
    return this.#buffer.length;
  }

  /** Number of non-critical events evicted due to buffer overflow. */
  get evicted(): number {
    return this.#evicted;
  }

  // ── Internal ───────────────────────────────────────────────────────

  #fanOut(event: ChannelEvent): void {
    const frame = JSON.stringify({
      id: event.id,
      type: event.type,
      ...(event.critical ? { critical: true } : {}),
      payload: event.payload,
    });
    for (const ws of this.#hub.sandboxSockets()) {
      try {
        ws.send(frame);
      } catch {
        // Socket error — best-effort delivery. Pending criticals are
        // retained and replayed on next replayPending() call.
      }
    }
  }
}
