import { type Stream } from "@agentclientprotocol/sdk";
import type { AnyMessage } from "@agentclientprotocol/sdk";

/**
 * Creates an in-memory paired transport for testing.
 * Returns two `Stream` objects connected back-to-back — what one writes,
 * the other reads. Use the `client` stream for the AcpClient and inject
 * scripted responses into the `agent` stream.
 *
 * This lets you test ACP client logic without spawning a real agent process.
 */
export function createMemoryTransport(): {
  client: Stream;
  agent: Stream;
} {
  // Use TransformStream pairs for bidirectional communication
  const c2a = new TransformStream<AnyMessage, AnyMessage>();
  const a2c = new TransformStream<AnyMessage, AnyMessage>();

  const client: Stream = {
    writable: c2a.writable,
    readable: a2c.readable,
  };

  const agent: Stream = {
    writable: a2c.writable,
    readable: c2a.readable,
  };

  return { client, agent };
}
