/**
 * WsFrameTransport (T3) — a generic opaque-frame WebSocket `FrameTransport` for
 * the sandbox side. The sandbox dials the DO and wraps this in
 * `DurableFrameTransport`; all reconnect/ack/replay lives in the durable wrapper,
 * so this is just the raw socket (open, JSON frames each way, fatal-status detect).
 *
 * Node-runtime only (`ws`). The DO side supplies its own CF-WebSocket FrameTransport
 * (T2) — this is the node twin.
 */
import { WebSocket } from "ws";
import { FatalHandshakeError } from "./local-sandbox-bridge";
import { BRIDGE_PROTOCOL } from "../../../schemas/bridge-protocol.generated";
import type { FrameTransport } from "./frame-transport";

const FATAL_STATUS = new Set<number>(BRIDGE_PROTOCOL.fatal_handshake_statuses);

export interface WsFrameTransportOptions {
  /** Full ws:// or wss:// URL to the control plane sandbox endpoint. */
  url: string;
  /** Handshake headers (Authorization, X-Sandbox-ID, X-Trace-ID). */
  headers?: Record<string, string>;
}

export class WsFrameTransport implements FrameTransport {
  readonly #opts: WsFrameTransportOptions;
  #ws?: WebSocket;
  #onFrame?: (frame: unknown) => void;
  #onClose?: (info: { code: number }) => void;

  constructor(opts: WsFrameTransportOptions) {
    this.#opts = opts;
  }

  connect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.#opts.url, { headers: this.#opts.headers });
      this.#ws = ws;
      const onUnexpected = (_req: unknown, res: { statusCode?: number }) => {
        const status = res?.statusCode ?? 0;
        ws.terminate();
        reject(FATAL_STATUS.has(status) ? new FatalHandshakeError(status) : new Error(`handshake failed: ${status}`));
      };
      ws.once("open", () => {
        ws.off("unexpected-response", onUnexpected);
        ws.on("message", (data) => {
          try {
            this.#onFrame?.(JSON.parse(String(data)));
          } catch {
            /* ignore non-JSON */
          }
        });
        ws.on("close", (code: number) => {
          if (ws === this.#ws) this.#onClose?.({ code });
        });
        resolve();
      });
      ws.once("unexpected-response", onUnexpected);
      ws.once("error", (err: Error) => reject(err));
    });
  }

  async send(frame: unknown): Promise<void> {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error("transport not open");
    ws.send(JSON.stringify(frame));
  }

  onFrame(handler: (frame: unknown) => void): void {
    this.#onFrame = handler;
  }

  onClose(handler: (info: { code: number }) => void): void {
    this.#onClose = handler;
  }

  async close(): Promise<void> {
    const ws = this.#ws;
    this.#ws = undefined; // so the close handler's `ws === this.#ws` guard is false
    ws?.close(1000, "client-close");
  }
}
