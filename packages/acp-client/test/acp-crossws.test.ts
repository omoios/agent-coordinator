import { describe, it, expect, vi } from "vitest";
import { acpCrossWsHooks, acpCrossWsHandler } from "../src/acp-crossws.js";

/** A crossws peer double that records every frame it is told to send. */
function fakePeer() {
  const sent: string[] = [];
  const peer = {
    send: (data: string | ArrayBuffer | Uint8Array): void => {
      sent.push(typeof data === "string" ? data : new TextDecoder().decode(data));
    },
  };
  return { peer, sent };
}

/** Parse the recorded wire frames back into objects. */
function sentJson(sent: string[]): unknown[] {
  return sent.map((s) => JSON.parse(s));
}

/**
 * Pull the sessionId out of a session/new result using only `in`/`typeof`
 * narrowing — no fabricated cast shape.
 */
function extractSessionId(messages: unknown[]): string {
  for (const m of messages) {
    if (
      m &&
      typeof m === "object" &&
      "result" in m &&
      m.result &&
      typeof m.result === "object" &&
      "sessionId" in m.result &&
      typeof m.result.sessionId === "string"
    ) {
      return m.result.sessionId;
    }
  }
  throw new Error("no sessionId found in sent messages");
}

describe("acpCrossWsHooks", () => {
  it("routes an initialize through a per-connection router", async () => {
    const { peer, sent } = fakePeer();
    const hooks = acpCrossWsHooks({});
    hooks.open?.(peer);
    await hooks.message?.(peer, {
      text: () => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } }),
    });
    expect(sentJson(sent)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          jsonrpc: "2.0",
          id: 1,
          result: expect.objectContaining({ protocolVersion: 1 }),
        }),
      ]),
    );
  });

  it("replies with an internal-error frame when a message arrives before open", async () => {
    const { peer, sent } = fakePeer();
    const hooks = acpCrossWsHooks({});
    await hooks.message?.(peer, { text: () => JSON.stringify({ jsonrpc: "2.0", id: 5, method: "initialize" }) });
    expect(sentJson(sent)).toContainEqual(
      expect.objectContaining({
        jsonrpc: "2.0",
        id: null,
        error: expect.objectContaining({ code: -32603, message: "Router not initialized" }),
      }),
    );
  });

  it("drops the router on close, so a later message is refused", async () => {
    const { peer, sent } = fakePeer();
    const hooks = acpCrossWsHooks({});
    hooks.open?.(peer);
    hooks.close?.(peer);
    sent.length = 0;
    await hooks.message?.(peer, { text: () => JSON.stringify({ jsonrpc: "2.0", id: 7, method: "initialize" }) });
    expect(sentJson(sent)).toContainEqual(
      expect.objectContaining({
        error: expect.objectContaining({ message: "Router not initialized" }),
      }),
    );
  });

  it("drops the router on error, so a later message is refused", async () => {
    // The hook logs peer errors; silence the expected log line.
    const restore = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { peer, sent } = fakePeer();
      const hooks = acpCrossWsHooks({});
      hooks.open?.(peer);
      hooks.error?.(peer, new Error("disconnected"));
      sent.length = 0;
      await hooks.message?.(peer, { text: () => JSON.stringify({ jsonrpc: "2.0", id: 9, method: "initialize" }) });
      expect(sentJson(sent)).toContainEqual(
        expect.objectContaining({
          error: expect.objectContaining({ message: "Router not initialized" }),
        }),
      );
    } finally {
      restore.mockRestore();
    }
  });

  it("isolates routers per peer (no cross-talk)", async () => {
    const a = fakePeer();
    const b = fakePeer();
    const hooks = acpCrossWsHooks({});
    hooks.open?.(a.peer);
    hooks.open?.(b.peer);
    // A creates a session; B must not see it.
    await hooks.message?.(a.peer, {
      text: () => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "session/new", params: { cwd: "/a" } }),
    });
    const aId = extractSessionId(sentJson(a.sent));
    await hooks.message?.(b.peer, {
      text: () => JSON.stringify({ jsonrpc: "2.0", id: 2, method: "session/prompt", params: { sessionId: aId, prompt: [{ type: "text", text: "hi" }] } }),
    });
    expect(sentJson(b.sent)).toContainEqual(
      expect.objectContaining({
        jsonrpc: "2.0",
        id: 2,
        error: expect.objectContaining({ code: -32602, message: "Unknown sessionId" }),
      }),
    );
  });

  it("runs the agent and streams assistant chunks for a full prompt turn", async () => {
    const { peer, sent } = fakePeer();
    const runAgent = async function* () {
      yield "Hello";
      yield " world";
    };
    const hooks = acpCrossWsHooks({ runAgent });
    hooks.open?.(peer);

    await hooks.message?.(peer, {
      text: () => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } }),
    });
    await hooks.message?.(peer, {
      text: () => JSON.stringify({ jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: "/repo" } }),
    });
    const sessionId = extractSessionId(sentJson(sent));
    await hooks.message?.(peer, {
      text: () => JSON.stringify({ jsonrpc: "2.0", id: 3, method: "session/prompt", params: { sessionId, prompt: [{ type: "text", text: "hi" }] } }),
    });

    const messages = sentJson(sent);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: "session/update",
          params: expect.objectContaining({
            update: expect.objectContaining({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Hello" },
            }),
          }),
        }),
        expect.objectContaining({
          method: "session/update",
          params: expect.objectContaining({
            update: expect.objectContaining({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: " world" },
            }),
          }),
        }),
      ]),
    );
    expect(messages).toContainEqual(
      expect.objectContaining({
        jsonrpc: "2.0",
        id: 3,
        result: { stopReason: "end_turn" },
      }),
    );
  });
});

describe("acpCrossWsHandler", () => {
  it("handles a string frame end-to-end", async () => {
    const { peer, sent } = fakePeer();
    const handler = acpCrossWsHandler({});
    handler.onOpen({}, peer);
    await handler.onMessage({
      data: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } }),
    });
    expect(sentJson(sent)).toContainEqual(
      expect.objectContaining({ jsonrpc: "2.0", id: 1, result: expect.objectContaining({ protocolVersion: 1 }) }),
    );
  });

  it("handles an ArrayBuffer frame by decoding it", async () => {
    const { peer, sent } = fakePeer();
    const handler = acpCrossWsHandler({});
    handler.onOpen({}, peer);
    const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" });
    await handler.onMessage({
      data: new TextEncoder().encode(payload).buffer,
    });
    expect(sentJson(sent)).toContainEqual(
      expect.objectContaining({ jsonrpc: "2.0", id: 1, result: expect.objectContaining({ protocolVersion: 1 }) }),
    );
  });

  it("ignores messages that arrive before onOpen", async () => {
    const { peer, sent } = fakePeer();
    const handler = acpCrossWsHandler({});
    await handler.onMessage({ data: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) });
    expect(sent).toHaveLength(0);
  });

  it("stops dispatching after onClose zeroes the router", async () => {
    const { peer, sent } = fakePeer();
    const handler = acpCrossWsHandler({});
    handler.onOpen({}, peer);
    handler.onClose();
    sent.length = 0;
    await handler.onMessage({ data: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) });
    expect(sent).toHaveLength(0);
  });

  it("stops dispatching after onError zeroes the router", async () => {
    // The handler logs connection errors; silence the expected log line.
    const restore = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { peer, sent } = fakePeer();
      const handler = acpCrossWsHandler({});
      handler.onOpen({}, peer);
      handler.onError(new Error("socket died"));
      sent.length = 0;
      await handler.onMessage({ data: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) });
      expect(sent).toHaveLength(0);
    } finally {
      restore.mockRestore();
    }
  });
});
