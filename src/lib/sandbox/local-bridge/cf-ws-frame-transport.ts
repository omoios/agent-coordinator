/**
 * CfWsFrameTransport (T2) — the DO-side opaque-frame `FrameTransport` over a
 * Cloudflare hibernation-safe WebSocket. A hibernating DO can't self-subscribe to
 * a socket's messages (they arrive at the DO's `webSocketMessage` handler), so
 * inbound frames are PUMPED in via `feed()` / `notifyClose()`. Wrap in
 * `DurableFrameTransport` (inbound-dedup + outbound buffer) and feed it to
 * `durableAcpStream` → `AcpClient`.
 *
 * Reconnect asymmetry (OD-4): the DO does NOT reconnect to a sandbox — when the
 * sandbox re-dials, the DO re-accepts and calls `rebind(newSocket)`. The reconnect
 * + replay of un-acked criticals is sandbox-side. So the DO's durable transport is
 * the *thin* half: dedup what the sandbox re-sends, buffer outbound commands.
 *
 * Workers-runtime only (used inside the SessionDO).
 */
import type { FrameTransport } from "./frame-transport";

/** The slice of a Cloudflare WebSocket this transport needs. */
export interface CfSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export class CfWsFrameTransport implements FrameTransport {
  #socket?: CfSocket;
  #onFrame?: (frame: unknown) => void;
  #onClose?: (info: { code: number }) => void;
  // Resolves the pending connect() the moment the sandbox re-dials (rebind).
  #awaitRebind?: () => void;

  constructor(socket: CfSocket) {
    this.#socket = socket;
  }

  /**
   * Initial socket is already accepted by ctx.acceptWebSocket → resolve at once.
   * On a RECONNECT, the wrapping `DurableFrameTransport` calls this again after a
   * `notifyClose` cleared the socket — so block until the sandbox re-dials and the
   * DO `rebind`s. That makes the durable wrapper re-flush its un-acked outbound
   * onto the NEW socket (OD-4: the DO doesn't reconnect; it re-accepts).
   */
  async connect(): Promise<void> {
    if (this.#socket) return;
    await new Promise<void>((resolve) => {
      this.#awaitRebind = resolve;
    });
  }
  async send(frame: unknown): Promise<void> {
    if (!this.#socket) throw new Error("cf-ws: no socket"); // keep criticals in #pending
    this.#socket.send(JSON.stringify(frame));
  }
  onFrame(handler: (frame: unknown) => void): void {
    this.#onFrame = handler;
  }
  onClose(handler: (info: { code: number }) => void): void {
    this.#onClose = handler;
  }
  async close(): Promise<void> {
    this.#socket?.close(1000, "do-close");
  }

  /** Re-bind to a new socket after a sandbox reconnect (DO re-accept). */
  rebind(socket: CfSocket): void {
    this.#socket = socket;
    this.#awaitRebind?.();
    this.#awaitRebind = undefined;
  }

  /** The DO pumps one inbound message here from `webSocketMessage`. */
  feed(message: string): void {
    let frame: unknown;
    try {
      frame = JSON.parse(message);
    } catch {
      return; // non-JSON noise
    }
    this.#onFrame?.(frame);
  }

  /**
   * The DO calls this from `webSocketClose`. Clear the socket so the next
   * `connect()` blocks until `rebind` — a dropped socket must not absorb sends.
   *
   * `closed` guards the reconnect race: the sandbox's re-dial (`rebind`) can land
   * BEFORE the old socket's close event. A `notifyClose` for an already-replaced
   * socket must be IGNORED, or it would nuke the freshly-rebound one and hang the
   * stream. Pass the closing socket from `webSocketClose` to opt into the guard.
   */
  notifyClose(code: number, closed?: CfSocket): void {
    if (closed && closed !== this.#socket) return; // stale close for a replaced socket
    this.#socket = undefined;
    this.#onClose?.({ code });
  }
}
