/**
 * Minimal ACP v1 agent router — transport-agnostic JSON-RPC 2.0 handler.
 *
 * Implements the Agent side of the Agent Client Protocol baseline:
 *   initialize, session/new, session/prompt, session/cancel, session/close.
 *
 * session/update is used for streaming output; session/cancel is a
 * notification (no response) that aborts the active prompt turn.
 *
 * Wire into any transport (WebSocket, stdio, HTTP POST) by providing `send`
 * and a `runAgent` generator.  No dependency on @agentclientprotocol/sdk.
 */

// ── JSON-RPC types ─────────────────────────────────────────────────────────

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: unknown;
}

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export type SendJson = (msg: JsonRpcResponse | JsonRpcRequest) => void;

// ── Session ────────────────────────────────────────────────────────────────

export interface AcpSession {
  id: string;
  cwd: string;
  additionalDirectories: string[];
  mcpServers: unknown[];
  history: Array<{ role: "user" | "assistant"; text: string }>;
  activeTurn?: {
    requestId: JsonRpcId;
    abortController: AbortController;
  };
}

// ── Router options ─────────────────────────────────────────────────────────

export interface AcpAgentInput {
  session: AcpSession;
  promptText: string;
  signal: AbortSignal;
  /** Per-turn metadata from the client's PromptRequest._meta (e.g. { userId }). */
  meta?: Record<string, unknown>;
}

export interface CreateAcpRouterOptions {
  /** Transport send callback. */
  send: SendJson;

  /**
   * The actual agent loop.  Yield strings as assistant message chunks.
   * Each chunk is sent to the client as a session/update notification with
   * sessionUpdate: "agent_message_chunk".
   *
   * Throw a DOMException("Cancelled", "AbortError") to trigger
   * stopReason: "cancelled".
   */
  runAgent?: (input: AcpAgentInput) => AsyncIterable<string>;
}

// ── Error codes ────────────────────────────────────────────────────────────

const JSONRPC_PARSE_ERROR = -32700;
const JSONRPC_INVALID_REQUEST = -32600;
const JSONRPC_METHOD_NOT_FOUND = -32601;
const JSONRPC_INVALID_PARAMS = -32602;
const JSONRPC_INTERNAL_ERROR = -32603;

// ── Router factory ─────────────────────────────────────────────────────────

export function createAcpRouter(options: CreateAcpRouterOptions) {
  const sessions = new Map<string, AcpSession>();

  const sendResult = (id: JsonRpcId, result: unknown) =>
    options.send({ jsonrpc: "2.0", id, result });

  const sendError = (id: JsonRpcId, code: number, message: string, data?: unknown) =>
    options.send({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });

  const notify = (method: string, params: unknown) =>
    options.send({ jsonrpc: "2.0", method, params });

  /** Default agent loop — echoes user input. Replace with real LLM. */
  const defaultRunAgent = async function* (input: AcpAgentInput) {
    const response = `You said: ${input.promptText}\n\nReplace runAgent with your LLM/tool pipeline.`;
    for (const word of response.split(/(\s+)/)) {
      if (input.signal.aborted) throw new DOMException("Cancelled", "AbortError");
      yield word;
      await sleep(20);
    }
  };

  const runAgent = options.runAgent ?? defaultRunAgent;

  // ── handlePrompt ──────────────────────────────────────────────────────

  async function handlePrompt(msg: JsonRpcRequest) {
    const params = asRecord(msg.params);
    const sessionId = expectString(params.sessionId, "sessionId");
    const session = sessions.get(sessionId);

    if (!session) {
      sendError(msg.id!, JSONRPC_INVALID_PARAMS, "Unknown sessionId");
      return;
    }

    if (session.activeTurn) {
      sendError(msg.id!, JSONRPC_INVALID_REQUEST, "Session already has an active prompt turn");
      return;
    }

    const promptText = extractPromptText(params.prompt);

    const abortController = new AbortController();
    session.activeTurn = { requestId: msg.id!, abortController };

    const userMessageId = `msg_user_${crypto.randomUUID()}`;
    const assistantMessageId = `msg_agent_${crypto.randomUUID()}`;

    session.history.push({ role: "user", text: promptText });

    // Echo user message into client timeline
    notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: userMessageId,
        content: { type: "text", text: promptText },
      },
    });

    let assistantText = "";

    try {
      for await (const chunk of runAgent({
        session,
        promptText,
        signal: abortController.signal,
        meta: params._meta as Record<string, unknown> | undefined,
      })) {
        if (abortController.signal.aborted) throw new DOMException("Cancelled", "AbortError");
        assistantText += chunk;
        notify("session/update", {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: assistantMessageId,
            content: { type: "text", text: chunk },
          },
        });
      }

      session.history.push({ role: "assistant", text: assistantText });
      sendResult(msg.id!, { stopReason: "end_turn" });
    } catch (error: unknown) {
      if (abortController.signal.aborted || isAbortError(error)) {
        notify("session/update", {
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", messageId: assistantMessageId, content: { type: "text", text: "\n\nCancelled." } },
        });
        sendResult(msg.id!, { stopReason: "cancelled" });
        return;
      }
      sendError(msg.id!, JSONRPC_INTERNAL_ERROR, error instanceof Error ? error.message : "Prompt failed");
    } finally {
      if (session.activeTurn?.requestId === msg.id) delete session.activeTurn;
    }
  }

  // ── Message dispatch ──────────────────────────────────────────────────

  async function handleMessage(msg: unknown) {
    if (!isJsonRpcRequest(msg)) {
      sendError(null, JSONRPC_INVALID_REQUEST, "Invalid JSON-RPC request");
      return;
    }

    const isNotification = msg.id === undefined;

    try {
      switch (msg.method) {
        case "initialize": {
          if (isNotification) return;
          const params = asRecord(msg.params);
          const requestedProtocolVersion = typeof params.protocolVersion === "number" ? params.protocolVersion : 1;
          const protocolVersion = requestedProtocolVersion >= 1 ? 1 : requestedProtocolVersion;

          sendResult(msg.id!, {
            protocolVersion,
            agentCapabilities: {
              loadSession: false,
              promptCapabilities: { image: false, audio: false, embeddedContext: false },
              mcpCapabilities: { http: false, sse: false },
              sessionCapabilities: { close: {}, additionalDirectories: {} },
            },
            agentInfo: { name: "agent-coordinator-acp", title: "Agent Coordinator", version: "1.0.0" },
            authMethods: [],
          });
          return;
        }

        case "session/new": {
          if (isNotification) return;
          const params = asRecord(msg.params);
          const cwd = expectString(params.cwd, "cwd");
          const mcpServers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
          const additionalDirectories = Array.isArray(params.additionalDirectories)
            ? params.additionalDirectories.filter((item): item is string => typeof item === "string")
            : [];

          const sessionId = `sess_${crypto.randomUUID()}`;
          sessions.set(sessionId, { id: sessionId, cwd, additionalDirectories, mcpServers, history: [] });
          sendResult(msg.id!, { sessionId });
          return;
        }

        case "session/prompt": {
          if (isNotification) return;
          await handlePrompt(msg);
          return;
        }

        case "session/cancel": {
          const params = asRecord(msg.params);
          const sessionId = expectString(params.sessionId, "sessionId");
          const session = sessions.get(sessionId);
          session?.activeTurn?.abortController.abort();
          return; // notification — no response
        }

        case "session/close": {
          if (isNotification) return;
          const params = asRecord(msg.params);
          const sessionId = expectString(params.sessionId, "sessionId");
          const session = sessions.get(sessionId);

          if (!session) { sendError(msg.id!, JSONRPC_INVALID_PARAMS, "Unknown sessionId"); return; }
          session.activeTurn?.abortController.abort();
          sessions.delete(sessionId);
          sendResult(msg.id!, {});
          return;
        }

        default: {
          if (!isNotification) sendError(msg.id!, JSONRPC_METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
        }
      }
    } catch (error: unknown) {
      if (!isNotification) {
        sendError(msg.id!, JSONRPC_INTERNAL_ERROR, error instanceof Error ? error.message : "Internal error");
      }
    }
  }

  /** Parse raw text (one JSON-RPC message or a batch array) and dispatch. */
  async function handleText(raw: string) {
    let msg: unknown;
    try { msg = JSON.parse(raw); } catch {
      sendError(null, JSONRPC_PARSE_ERROR, "Parse error");
      return;
    }
    if (Array.isArray(msg)) {
      await Promise.all(msg.map((item) => handleMessage(item)));
      return;
    }
    await handleMessage(msg);
  }

  return { handleText, handleMessage, sessions };
}

// ── Helpers ────────────────────────────────────────────────────────────────

function extractPromptText(prompt: unknown): string {
  if (!Array.isArray(prompt)) throw new Error("params.prompt must be an array");
  const chunks: string[] = [];
  for (const block of prompt) {
    const item = asRecord(block);
    if (item.type === "text" && typeof item.text === "string") { chunks.push(item.text); continue; }
    if (item.type === "resource_link") {
      const r = asRecord(item.resource);
      if (typeof r.uri === "string") chunks.push(`[resource: ${r.uri}]`);
      continue;
    }
    if (item.type === "resource") {
      const r = asRecord(item.resource);
      if (typeof r.text === "string") chunks.push(r.text);
      else if (typeof r.uri === "string") chunks.push(`[resource: ${r.uri}]`);
    }
  }
  return chunks.join("\n\n").trim();
}

function isJsonRpcRequest(value: unknown): value is JsonRpcRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return r.jsonrpc === "2.0" && typeof r.method === "string" &&
    (r.id === undefined || typeof r.id === "string" || typeof r.id === "number" || r.id === null);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function expectString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`params.${name} must be a non-empty string`);
  return value;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
