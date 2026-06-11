import { describe, it, expect } from "vitest";
import { ClientSideConnection, type Agent, type Client } from "@agentclientprotocol/sdk";
import { createMemoryTransport } from "../src/memory-transport.js";
import type { Stream } from "@agentclientprotocol/sdk";

/**
 * Minimal agent that responds over a Stream to ACP requests.
 */
async function runAgent(
  stream: Stream,
  sessionId = "test-session-1",
): Promise<void> {
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();

  try {
    while (true) {
      const { value: msg, done } = await reader.read();
      if (done) break;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const m = msg as any;
      if (m.id == null) continue; // skip notifications

      const id = m.id;
      switch (m.method) {
        case "initialize":
          await writer.write({
            jsonrpc: "2.0", id,
            result: { protocolVersion: 1, capabilities: {}, serverInfo: { name: "test", version: "1" } },
          });
          break;
        case "session/new":
          await writer.write({ jsonrpc: "2.0", id, result: { sessionId } });
          break;
        case "session/prompt":
          // Send one update, then respond
          await writer.write({
            jsonrpc: "2.0", method: "session/update",
            params: {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              sessionId: (m.params as any).sessionId,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello" } },
            },
          });
          await writer.write({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
          reader.releaseLock();
          writer.releaseLock();
          return;
        case "session/close":
          await writer.write({ jsonrpc: "2.0", id, result: {} });
          reader.releaseLock();
          writer.releaseLock();
          return;
        default:
          await writer.write({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown: ${m.method}` } });
      }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* */ }
    try { writer.releaseLock(); } catch { /* */ }
  }
}

describe("SDK ClientSideConnection directly", () => {
  it("initialize → newSession → prompt (without AcpClient wrapper)", async () => {
    const transport = createMemoryTransport();

    // Start the agent
    const agentDone = runAgent(transport.agent);

    // Collect session/update notifications
    const updates: unknown[] = [];

    // Build a minimal Client handler
    const client: Client = {
      sessionUpdate: (params) => {
        updates.push(params);
        return Promise.resolve();
      },
      requestPermission: () => Promise.resolve({ outcome: { outcome: "cancelled" } }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    const conn = new ClientSideConnection((_agent: Agent) => client, transport.client);

    // Initialize
    const init = await conn.initialize({ protocolVersion: 1, clientInfo: { name: "test-client", version: "1" } });
    expect(init.protocolVersion).toBe(1);

    // New session
    const session = await conn.newSession({ cwd: "/test" });
    expect(session.sessionId).toBe("test-session-1");

    // Prompt
    const promptPromise = conn.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hi" }] });
    const promptResult = await promptPromise;
    expect(promptResult.stopReason).toBe("end_turn");

    // The session/update notification should have arrived by now
    expect(updates.length).toBeGreaterThanOrEqual(1);

    // Close
    await conn.closeSession({ sessionId: session.sessionId });
    await agentDone;
  });
});
