/**
 * WsBridgeTransport — the real WebSocket `BridgeTransport`: the (thin) Node-lane
 * piece that wires `LocalSandboxBridge` to an actual socket. Connects to
 * `{controlPlaneUrl}/api/sessions/{sessionId}/ws?type=sandbox` with the protocol
 * handshake headers, JSON-frames each direction, and surfaces a fatal handshake
 * status (401/403/404/410) as `FatalHandshakeError` so the bridge exits instead
 * of retrying. All resilience LOGIC lives in the bridge; this is just the wire.
 *
 * Node-runtime only (uses the `ws` package). Handlers are registered once by the
 * bridge and re-attached to each fresh socket on reconnect.
 */
import { WebSocket } from "ws";
import { BRIDGE_PROTOCOL } from "../../../schemas/bridge-protocol.generated";
import { FatalHandshakeError } from "./local-sandbox-bridge";
import type { BridgeIdentity, BridgeOutbound, BridgeTransport, ControlInbound } from "./bridge";

const FATAL_STATUS = new Set<number>(BRIDGE_PROTOCOL.fatal_handshake_statuses);

export interface WsBridgeTransportOptions {
  traceId?: string;
}

export class WsBridgeTransport implements BridgeTransport {
  readonly #identity: BridgeIdentity;
  readonly #traceId: string;
  #ws?: WebSocket;
  #onCommand?: (cmd: ControlInbound) => void;
  #onClose?: (info: { code: number }) => void;

  constructor(identity: BridgeIdentity, opts: WsBridgeTransportOptions = {}) {
    this.#identity = identity;
    this.#traceId = opts.traceId ?? identity.sandboxId;
  }

  #wsUrl(): string {
    const base = this.#identity.controlPlaneUrl.replace(/\/$/, "").replace(/^http/, "ws");
    return `${base}/api/sessions/${this.#identity.sessionId}/ws?type=sandbox`;
  }

  connect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.#wsUrl(), {
        headers: {
          Authorization: `Bearer ${this.#identity.authToken}`,
          "X-Sandbox-ID": this.#identity.sandboxId,
          "X-Trace-ID": this.#traceId,
        },
      });
      this.#ws = ws;

      const onOpen = () => {
        ws.off("error", onError);
        ws.off("unexpected-response", onUnexpected);
        // Wire the bridge's long-lived handlers onto THIS socket.
        ws.on("message", (data) => {
          try {
            this.#onCommand?.(JSON.parse(String(data)) as ControlInbound);
          } catch {
            /* ignore non-JSON frames */
          }
        });
        ws.on("close", (code: number) => {
          if (ws === this.#ws) this.#onClose?.({ code });
        });
        resolve();
      };
      const onUnexpected = (_req: unknown, res: { statusCode?: number }) => {
        const status = res?.statusCode ?? 0;
        ws.terminate();
        reject(FATAL_STATUS.has(status) ? new FatalHandshakeError(status) : new Error(`handshake failed: ${status}`));
      };
      const onError = (err: Error) => {
        // A fatal status arrives via 'unexpected-response'; a bare error is retryable.
        reject(err);
      };

      ws.once("open", onOpen);
      ws.once("unexpected-response", onUnexpected);
      ws.once("error", onError);
    });
  }

  async send(frame: BridgeOutbound): Promise<void> {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error("transport not open");
    ws.send(JSON.stringify(frame));
  }

  onCommand(handler: (cmd: ControlInbound) => void): void {
    this.#onCommand = handler;
  }

  onClose(handler: (info: { code: number }) => void): void {
    this.#onClose = handler;
  }

  async close(): Promise<void> {
    const ws = this.#ws;
    this.#ws = undefined; // so the close handler's `ws === this.#ws` guard is false → no reconnect
    ws?.close(1000, "client-close");
  }
}
