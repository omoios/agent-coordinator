import { type Stream } from "@agentclientprotocol/sdk";
import type { AnyMessage } from "@agentclientprotocol/sdk";

export interface WebSocketTransportOptions {
  /** WebSocket URL to the ACP agent (e.g. "ws://localhost:8778/acp"). */
  url: string;
  /** WebSocket protocol (default: "acp"). */
  protocols?: string | string[];
  /** Extra headers (only supported in browser/non-standard WS). */
  headers?: Record<string, string>;
}

export interface WebSocketTransport {
  stream: Stream;
  /** The underlying WebSocket. */
  socket: WebSocket;
  /** Close the connection. */
  close(code?: number, reason?: string): void;
}

/**
 * Creates an ACP transport over WebSocket.
 *
 * Opens a WebSocket to the agent's ACP endpoint and wraps it into a
 * bidirectional `Stream`. The agent sends JSON-RPC messages over the
 * socket; this transport reads them as `AnyMessage` objects and writes
 * outgoing messages as JSON.
 *
 * Also supports `http://` and `https://` URLs by upgrading to `ws://`
 * and `wss://` respectively.
 */
export function createWebSocketTransport(
  opts: WebSocketTransportOptions,
): WebSocketTransport {
  const url = normalizeUrl(opts.url);
  const socket = new WebSocket(url, opts.protocols);

  // Create a ReadableStream from incoming WebSocket messages
  const readable = new ReadableStream<AnyMessage>({
    start(controller) {
      socket.addEventListener("message", (event) => {
        try {
          const msg =
            typeof event.data === "string"
              ? (JSON.parse(event.data) as AnyMessage)
              : (JSON.parse(new TextDecoder().decode(event.data as ArrayBuffer)) as AnyMessage);
          controller.enqueue(msg);
        } catch (err) {
          controller.error(err);
        }
      });

      socket.addEventListener("close", () => {
        controller.close();
      });

      socket.addEventListener("error", (err) => {
        controller.error(new Error(`WebSocket error: ${String(err)}`));
      });
    },
    cancel() {
      socket.close(1000, "client cancelled");
    },
  });

  // Create a WritableStream that sends messages over the WebSocket
  const writable = new WritableStream<AnyMessage>({
    write(msg) {
      socket.send(JSON.stringify(msg));
    },
    close() {
      socket.close(1000, "client closed stream");
    },
    abort() {
      socket.close(1000, "stream aborted");
    },
  });

  return {
    stream: { readable, writable },
    socket,
    close: (code = 1000, reason = "client closed") => socket.close(code, reason),
  };
}

/** Upgrade http(s):// to ws(s):// */
function normalizeUrl(url: string): string {
  if (url.startsWith("http://")) return url.replace("http://", "ws://");
  if (url.startsWith("https://")) return url.replace("https://", "wss://");
  return url;
}
