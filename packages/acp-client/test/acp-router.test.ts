import { describe, it, expect } from "vitest";
import { createAcpRouter, type JsonRpcRequest, type JsonRpcResponse } from "../src/acp-router.js";

/**
 * Helper: creates a router and captures all `send` output into an array.
 */
function captureRouter(opts: Parameters<typeof createAcpRouter>[0] & { runAgent?: Parameters<typeof createAcpRouter>[0]["runAgent"] }) {
  const sent: Array<JsonRpcRequest | JsonRpcResponse> = [];
  const router = createAcpRouter({
    ...opts,
    send: (msg) => sent.push(msg as JsonRpcRequest | JsonRpcResponse),
  });
  async function sendText(text: string) {
    await router.handleText(text);
  }
  return { router, sent, sendText };
}

/** Helper: send a JSON-RPC request and get the matching response. */
async function sendRequest(
  sendText: (text: string) => Promise<void>,
  sent: Array<JsonRpcRequest | JsonRpcResponse>,
  method: string,
  params?: unknown,
  id: number | string = 1,
): Promise<unknown> {
  const req = JSON.stringify({ jsonrpc: "2.0", id, method, params });
  await sendText(req);
  // Find the response with matching id
  const resp = sent.find(
    (m) => "result" in m && m.id === id,
  ) as JsonRpcResponse & { result: unknown };
  if (!resp) {
    const errResp = sent.find(
      (m) => "error" in m && m.id === id,
    ) as JsonRpcResponse & { error?: { message: string } };
    if (errResp) throw new Error(`JSON-RPC error: ${errResp.error?.message}`);
    throw new Error(`No response found for id ${id} in ${JSON.stringify(sent)}`);
  }
  return resp.result;
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("createAcpRouter", () => {
  it("handles initialize", async () => {
    const { sendText, sent } = captureRouter({});

    const result = await sendRequest(sendText, sent, "initialize", { protocolVersion: 1 }, 0);

    expect(result).toMatchObject({
      protocolVersion: 1,
      agentCapabilities: expect.any(Object),
      agentInfo: { name: "agent-coordinator-acp" },
    });
  });

  it("handles session/new", async () => {
    const { sendText, sent } = captureRouter({});

    const result = await sendRequest(sendText, sent, "session/new", { cwd: "/test" }, 1);

    expect(result).toHaveProperty("sessionId");
    expect(typeof (result as Record<string, unknown>).sessionId).toBe("string");
  });

  it("rejects session/new without cwd", async () => {
    const { sendText, sent } = captureRouter({});

    // sendRequest expects success; for errors we check manually
    const id = 1;
    await sendText(JSON.stringify({ jsonrpc: "2.0", id, method: "session/new", params: {} }));
    const err = sent.find((m) => "error" in m && m.id === id) as JsonRpcResponse & { error: { message: string } };
    expect(err).toBeDefined();
    expect(err.error.message).toContain("cwd");
  });

  it("handles session/prompt with default agent", async () => {
    const { sendText, sent } = captureRouter({});

    // First create a session
    const sessionResult = await sendRequest(sendText, sent, "session/new", { cwd: "/test" });
    const sessionId = (sessionResult as Record<string, unknown>).sessionId as string;

    // Now prompt
    const promptPromise = sendRequest(
      sendText,
      sent,
      "session/prompt",
      { sessionId, prompt: [{ type: "text", text: "hello" }] },
      2,
    );

    const result = await promptPromise;
    expect(result).toMatchObject({ stopReason: "end_turn" });

    // Should have streamed updates
    const updates = sent.filter(
      (m) => "method" in m && (m as JsonRpcRequest).method === "session/update",
    );
    expect(updates.length).toBeGreaterThan(0);
  });

  it("streams user_message_chunk then agent_message_chunks", async () => {
    const { sendText, sent } = captureRouter({});

    const sessionResult = await sendRequest(sendText, sent, "session/new", { cwd: "/test" });
    const sessionId = (sessionResult as Record<string, unknown>).sessionId as string;

    await sendRequest(sendText, sent, "session/prompt", { sessionId, prompt: [{ type: "text", text: "test" }] }, 2);

    const updates = sent.filter(
      (m) => "method" in m && (m as JsonRpcRequest).method === "session/update",
    );

    // First update should be user message echo
    const params = updates[0] as JsonRpcRequest & { params?: Record<string, unknown> };
    expect((params.params?.update as Record<string, unknown>)?.sessionUpdate).toBe("user_message_chunk");

    // Remaining should be agent_message_chunks
    const agentChunks = updates.slice(1);
    expect(agentChunks.length).toBeGreaterThan(0);
    for (const chunk of agentChunks) {
      const p = chunk as JsonRpcRequest & { params?: Record<string, unknown> };
      expect((p.params?.update as Record<string, unknown>)?.sessionUpdate).toBe("agent_message_chunk");
    }
  });

  it("handles session/cancel (notification, no response)", async () => {
    const { sendText, sent } = captureRouter({});

    const sessionResult = await sendRequest(sendText, sent, "session/new", { cwd: "/test" });
    const sessionId = (sessionResult as Record<string, unknown>).sessionId as string;

    // Start a prompt but don't await it — cancel mid-stream
    const promptId = 2;
    sendText(JSON.stringify({ jsonrpc: "2.0", id: promptId, method: "session/prompt", params: { sessionId, prompt: [{ type: "text", text: "test" }] } }));

    // Wait a tick for the prompt to start
    await new Promise((r) => setTimeout(r, 30));

    // Send cancel (notification — no id)
    await sendText(JSON.stringify({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } }));

    // The prompt response should arrive with stopReason: cancelled
    await new Promise((r) => setTimeout(r, 30));

    const promptResponse = sent.find(
      (m) => "result" in m && m.id === promptId,
    ) as JsonRpcResponse & { result?: Record<string, unknown> };
    expect(promptResponse?.result?.stopReason).toBe("cancelled");
  });

  it("handles session/close", async () => {
    const { sendText, sent } = captureRouter({});

    const sessionResult = await sendRequest(sendText, sent, "session/new", { cwd: "/test" });
    const sessionId = (sessionResult as Record<string, unknown>).sessionId as string;

    const result = await sendRequest(sendText, sent, "session/close", { sessionId }, 2);
    expect(result).toEqual({});
  });

  it("errors on unknown sessionId", async () => {
    const { sendText, sent } = captureRouter({});

    const id = 1;
    await sendText(JSON.stringify({ jsonrpc: "2.0", id, method: "session/prompt", params: { sessionId: "nonexistent", prompt: [] } }));

    const err = sent.find((m) => "error" in m && m.id === id) as JsonRpcResponse & { error: { message: string } };
    expect(err).toBeDefined();
    expect(err.error.message).toBe("Unknown sessionId");
  });

  it("errors on unknown method", async () => {
    const { sendText, sent } = captureRouter({});

    const id = 1;
    await sendText(JSON.stringify({ jsonrpc: "2.0", id, method: "session/foobar", params: {} }));

    const err = sent.find((m) => "error" in m && m.id === id) as JsonRpcResponse & { error: { code: number } };
    expect(err?.error.code).toBe(-32601); // METHOD_NOT_FOUND
  });

  it("uses custom runAgent when provided", async () => {
    async function* customAgent(input: { signal: AbortSignal }) {
      yield "custom ";
      yield "response";
    }

    const { sendText, sent } = captureRouter({
      runAgent: customAgent as Parameters<typeof createAcpRouter>[0]["runAgent"],
    });

    const sessionResult = await sendRequest(sendText, sent, "session/new", { cwd: "/test" });
    const sessionId = (sessionResult as Record<string, unknown>).sessionId as string;

    await sendRequest(sendText, sent, "session/prompt", { sessionId, prompt: [{ type: "text", text: "hi" }] }, 2);

    const updates = sent.filter(
      (m) => "method" in m && (m as JsonRpcRequest).method === "session/update",
    );

    // Collect agent chunks (skip user_message_chunk)
    const texts: string[] = [];
    for (const u of updates) {
      const p = u as JsonRpcRequest & { params?: Record<string, unknown> };
      const update = p.params?.update as Record<string, unknown> | undefined;
      if (update?.sessionUpdate === "agent_message_chunk") {
        const content = update.content as { text?: string } | undefined;
        if (content?.text) texts.push(content.text);
      }
    }
    expect(texts.join("")).toBe("custom response");
  });
});
