/**
 * @agent-coordinator/acp-client — generic ACP client for connecting to any
 * ACP-speaking coding agent (OpenCode, Claude Code, Gemini CLI, etc.),
 * AND a minimal ACP v1 agent router for serving ACP agents over any transport.
 */

// ── Client (SDK-backed, connects TO an ACP agent) ──────────────────────────
export { AcpClient } from "./client.js";
export type { AcpClientOptions, AcpSession, PromptResult } from "./client.js";

export { createMemoryTransport } from "./memory-transport.js";
export { createStdioTransport } from "./stdio-transport.js";
export type { StdioTransportOptions } from "./stdio-transport.js";
export { createWebSocketTransport } from "./ws-transport.js";
export type { WebSocketTransportOptions } from "./ws-transport.js";

export { createHandler } from "./handler.js";
export type { HandlerCallbacks } from "./handler.js";

// ── Router (zero-dep, acts AS an ACP agent) ───────────────────────────────
export { createAcpRouter } from "./acp-router.js";
export type {
  JsonRpcId, JsonRpcRequest, JsonRpcResponse, SendJson,
  AcpSession as AcpRouterSession,
  AcpAgentInput, CreateAcpRouterOptions,
} from "./acp-router.js";

export { acpCrossWsHooks, acpCrossWsHandler } from "./acp-crossws.js";
export type { AcpCrossWsOptions } from "./acp-crossws.js";
