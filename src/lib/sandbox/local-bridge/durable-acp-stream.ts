/**
 * durableAcpStream (T1) — presents a `FrameTransport` (wrap it in
 * `DurableFrameTransport` first) as the ACP SDK `Stream`. This is the durable
 * REPLACEMENT for `packages/acp-client`'s `createWebSocketTransport` /
 * `cfWsToStream`: the one load-bearing difference is that a transient WS drop does
 * NOT close the readable — the durable transport reconnects internally, so the ACP
 * connection survives. Only a terminal close ends the stream.
 *
 * Usage (T2/T3):
 *   const durable = new DurableFrameTransport(rawWs, { isCritical: acpIsCritical });
 *   await durable.connect();
 *   const client = new AcpClient({ stream: durableAcpStream(durable), handler });
 */
import type { Stream, AnyMessage } from "@agentclientprotocol/sdk";
import type { FrameTransport } from "./frame-transport";

export function durableAcpStream(transport: FrameTransport): Stream {
  let readController: ReadableStreamDefaultController<AnyMessage> | undefined;
  let closed = false;

  const readable = new ReadableStream<AnyMessage>({
    start(controller) {
      readController = controller;
      transport.onFrame((frame) => {
        if (!closed) readController?.enqueue(frame as AnyMessage);
      });
      // Fires ONLY on terminal close (the durable transport handles transient
      // drops internally). A transient reconnect never reaches here, so the ACP
      // connection survives it — the whole point of L2.
      transport.onClose(() => {
        if (closed) return;
        closed = true;
        try {
          readController?.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      void transport.close();
    },
  });

  const writable = new WritableStream<AnyMessage>({
    write(msg) {
      return transport.send(msg);
    },
    close() {
      return transport.close();
    },
    abort() {
      return transport.close();
    },
  });

  return { readable, writable };
}
