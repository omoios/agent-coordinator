import { describe, it, expect } from "vitest";
import { ClientSideConnection, type Agent, type Client } from "@agentclientprotocol/sdk";
import { createHandler } from "../src/handler.js";

describe("SDK + createHandler sanity check", () => {
  it("works with createHandler and direct ClientSideConnection", async () => {
    const c2a = new TransformStream();
    const a2c = new TransformStream();
    const clientStream = { writable: c2a.writable, readable: a2c.readable };
    const agentStream = { writable: a2c.writable, readable: c2a.readable };

    const updates: unknown[] = [];
    const handler = createHandler({
      onSessionUpdate: (u) => updates.push(u),
    });

    const conn = new ClientSideConnection(
      (_agent: Agent) => handler as Client,
      clientStream,
    );

    // Agent simulator
    const agentP = (async () => {
      const reader = agentStream.readable.getReader();
      const writer = agentStream.writable.getWriter();
      try {
        while (true) {
          const { value: msg, done } = await reader.read();
          if (done) break;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const m = msg as any;
          if (m.id == null) continue;
          const id = m.id;
          if (m.method === "initialize")
            await writer.write({ jsonrpc: "2.0", id, result: { protocolVersion: 1, capabilities: {}, serverInfo: { name: "t", version: "1" } } });
          else if (m.method === "session/new")
            await writer.write({ jsonrpc: "2.0", id, result: { sessionId: "s1" } });
          else if (m.method === "session/prompt") {
            await writer.write({ jsonrpc: "2.0", method: "session/update", params: { sessionId: m.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } } });
            await writer.write({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
            reader.releaseLock(); writer.releaseLock(); return;
          }
        }
      } finally {
        try { reader.releaseLock(); } catch { /* */ }
        try { writer.releaseLock(); } catch { /* */ }
      }
    })();

    const init = await conn.initialize({ protocolVersion: 1, clientInfo: { name: "c", version: "1" } });
    expect(init.protocolVersion).toBe(1);

    const sess = await conn.newSession({ cwd: "/test" });
    expect(sess.sessionId).toBe("s1");

    const result = await conn.prompt({ sessionId: sess.sessionId, prompt: [{ type: "text", text: "hi" }] });
    expect(result.stopReason).toBe("end_turn");
    expect(updates.length).toBeGreaterThanOrEqual(1);

    await agentP;
  });
});
