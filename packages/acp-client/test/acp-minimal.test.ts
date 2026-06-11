import { describe, it, expect } from "vitest";
import { AcpClient } from "../src/client.js";

function createTestAgent(
  agentStream: { writable: WritableStream; readable: ReadableStream },
  config: { chunks?: Array<Record<string, unknown>> } = {},
) {
  const reader = agentStream.readable.getReader();
  const writer = agentStream.writable.getWriter();

  return (async () => {
    try {
      while (true) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { value: msg, done } = await (reader as any).read();
        if (done) break;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const m = msg as any;
        if (m.id == null) continue;
        const id = m.id;
        switch (m.method) {
          case "initialize":
            await writer.write({ jsonrpc: "2.0", id, result: { protocolVersion: 1, capabilities: {}, serverInfo: { name: "test", version: "1" } } });
            break;
          case "session/new":
            await writer.write({ jsonrpc: "2.0", id, result: { sessionId: "s1" } });
            break;
          case "session/prompt": {
            for (const chunk of config.chunks ?? [
              { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello" } },
            ]) {
              await writer.write({
                jsonrpc: "2.0", method: "session/update",
                params: { sessionId: m.params.sessionId, update: chunk },
              });
            }
            await writer.write({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
            await writer.close();
            return;
          }
          case "session/close":
            await writer.write({ jsonrpc: "2.0", id, result: {} });
            await writer.close();
            return;
          default:
            await writer.write({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown: ${m.method}` } });
        }
      }
    } finally {
      try { reader.releaseLock(); } catch { /* */ }
      try { writer.releaseLock(); } catch { /* */ }
    }
  })();
}

describe("AcpClient end-to-end", () => {
  it("full lifecycle", async () => {
    const c2a = new TransformStream();
    const a2c = new TransformStream();

    const updates: unknown[] = [];
    const client = new AcpClient({
      stream: { writable: c2a.writable, readable: a2c.readable },
      handler: { onSessionUpdate: (u) => updates.push(u) },
    });
    const agentP = createTestAgent({ writable: a2c.writable, readable: c2a.readable });

    const init = await client.initialize();
    expect(init.protocolVersion).toBe(1);

    const sess = await client.newSession({ cwd: "/test" });
    expect(sess.sessionId).toBe("s1");

    const result = await client.prompt(sess.sessionId, { prompt: [{ type: "text", text: "hi" }] });
    expect(result.updates.length).toBeGreaterThanOrEqual(1);
    expect(result.response.stopReason).toBe("end_turn");
    expect(updates.length).toBeGreaterThanOrEqual(1);

    try { await sess.close(); } catch { /* stream closed */ }
    await agentP;
  });

  it("streams multiple chunks in order", async () => {
    const c2a = new TransformStream();
    const a2c = new TransformStream();

    const client = new AcpClient({ stream: { writable: c2a.writable, readable: a2c.readable } });
    const agentP = createTestAgent({ writable: a2c.writable, readable: c2a.readable }, {
      chunks: [
        { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "first" } },
        { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "second" } },
      ],
    });

    await client.initialize();
    const sess = await client.newSession({ cwd: "/test" });

    const { updates } = await client.prompt(sess.sessionId, { prompt: [{ type: "text", text: "test" }] });
    expect(updates.length).toBe(2);
    expect(updates[0].update).toMatchObject({ content: { type: "text", text: "first" } });
    expect(updates[1].update).toMatchObject({ content: { type: "text", text: "second" } });

    try { await sess.close(); } catch { /* */ }
    await agentP;
  });
});
