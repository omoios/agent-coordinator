/**
 * createAcpDoRuntime — the DO's ACP runtime composition (T2). Two variants, one
 * shared AcpClient handler (streamed `agent_message_chunk`s → `token`
 * sandbox_events):
 *
 *   • createAcpDoRuntime         — in-DO AcpRouter echo over an in-memory link
 *     (the no-LLM, no-infra stand-in; proves the ACP path with zero sandbox).
 *   • createAcpDoSandboxRuntime  — AcpClient over an INJECTED durable transport
 *     whose far end is a REAL sandbox WS (CfWsFrameTransport fed from the DO's
 *     webSocketMessage). The production variant: same AcpClient, same handler,
 *     same durable transport — only the agent moves out-of-process.
 *
 * Constructing the concrete ACP adapters here (not inline in session-do.ts) keeps
 * the DO free of adapter wiring. Runs in workerd (SDK + router are JSON-RPC over
 * web streams; no node APIs — hence the node-free sub-path imports below).
 */
// Import from sub-paths (NOT the barrel) — the barrel re-exports the node-only
// stdio transport, which workerd can't load. client + acp-router are node-free.
import { AcpClient } from "@agent-coordinator/acp-client/client";
import { createAcpRouter } from "@agent-coordinator/acp-client/acp-router";
import { DurableFrameTransport, type FrameTransport } from "../sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../sandbox/local-bridge/durable-acp-stream";

export interface AcpDoRuntimeDeps {
  broadcast: (msg: Record<string, unknown>) => void;
  persist: (event: Record<string, unknown>) => void;
  /** The agent loop; default echoes the prompt word-by-word (no LLM). */
  runAgent?: (input: { promptText: string; signal: AbortSignal }) => AsyncIterable<string>;
}

export interface AcpDoSandboxRuntimeDeps {
  broadcast: (msg: Record<string, unknown>) => void;
  persist: (event: Record<string, unknown>) => void;
  /** The DO-side opaque-frame transport over the sandbox WS (CfWsFrameTransport). */
  transport: FrameTransport;
}

export interface AcpDoRuntime {
  /** Run one prompt turn — tokens broadcast as they stream — and return the terminal stopReason. */
  prompt(messageId: string, content: string): Promise<{ stopReason: string }>;
}

/** In-memory bidirectional raw frame link between the AcpClient and the in-DO router. */
class LinkEnd implements FrameTransport {
  peer?: LinkEnd;
  #frame?: (f: unknown) => void;
  async connect(): Promise<void> {}
  async send(frame: unknown): Promise<void> {
    const peer = this.peer;
    if (peer) queueMicrotask(() => peer.#frame?.(frame));
  }
  onFrame(handler: (f: unknown) => void): void {
    this.#frame = handler;
  }
  onClose(): void {}
  async close(): Promise<void> {}
}

const echoAgent = async function* (input: { promptText: string; signal: AbortSignal }) {
  for (const word of input.promptText.split(/(\s+)/)) {
    if (input.signal.aborted) throw new DOMException("Cancelled", "AbortError");
    yield word;
  }
};

/**
 * The shared DO-side AcpClient: streamed agent chunks become `token`
 * sandbox_events on the existing persist + broadcast path. `getMessageId`
 * stamps the in-flight prompt's id onto each token.
 */
function buildAcpClient(
  durable: DurableFrameTransport,
  deps: { broadcast: (m: Record<string, unknown>) => void; persist: (e: Record<string, unknown>) => void },
  getMessageId: () => string,
): AcpClient {
  return new AcpClient({
    stream: durableAcpStream(durable),
    handler: {
      onSessionUpdate: (update: unknown) => {
        const u = (update as { update?: Record<string, unknown> }).update;
        if (u?.sessionUpdate === "agent_message_chunk") {
          const text = (u.content as { text?: string } | undefined)?.text ?? "";
          if (text) {
            const event = { type: "token", text, messageId: getMessageId() };
            deps.persist(event);
            deps.broadcast({ type: "sandbox_event", event });
          }
        }
      },
    },
  });
}

async function runPrompt(
  client: AcpClient,
  sessionId: string,
  setMessageId: (id: string) => void,
  messageId: string,
  content: string,
): Promise<{ stopReason: string }> {
  setMessageId(messageId);
  const { response } = await client.prompt(sessionId, { prompt: [{ type: "text", text: content }] });
  return { stopReason: String((response as { stopReason?: unknown }).stopReason ?? "end_turn") };
}

export async function createAcpDoRuntime(deps: AcpDoRuntimeDeps): Promise<AcpDoRuntime> {
  const a = new LinkEnd();
  const b = new LinkEnd();
  a.peer = b;
  b.peer = a;

  let currentMessageId = "";

  // DO side: AcpClient; streamed chunks → broadcast as `token` sandbox_events.
  const durableClient = new DurableFrameTransport(a, { isCritical: acpIsCritical });
  await durableClient.connect();
  const client = buildAcpClient(durableClient, deps, () => currentMessageId);

  // Agent side: AcpRouter (echo) over the durable transport.
  const durableAgent = new DurableFrameTransport(b, { isCritical: acpIsCritical });
  await durableAgent.connect();
  const router = createAcpRouter({
    send: (msg) => void durableAgent.send(msg),
    runAgent: deps.runAgent ?? echoAgent,
  });
  durableAgent.onFrame((frame) => void router.handleMessage(frame));

  await client.initialize();
  const session = await client.newSession({ cwd: "/workspace", mcpServers: [], additionalDirectories: [] });

  return {
    prompt: (messageId, content) =>
      runPrompt(client, session.sessionId, (id) => (currentMessageId = id), messageId, content),
  };
}

/**
 * Production variant: the AcpClient's far end is a REAL sandbox over the injected
 * durable transport. `initialize`/`newSession` round-trip with the sandbox; a
 * mid-run sandbox-WS drop is absorbed by the durable transport (the DO `rebind`s
 * its CfWsFrameTransport on the sandbox's re-dial) — the prompt still completes.
 */
export async function createAcpDoSandboxRuntime(deps: AcpDoSandboxRuntimeDeps): Promise<AcpDoRuntime> {
  let currentMessageId = "";
  const durable = new DurableFrameTransport(deps.transport, { isCritical: acpIsCritical });
  await durable.connect();
  const client = buildAcpClient(durable, deps, () => currentMessageId);

  await client.initialize();
  const session = await client.newSession({ cwd: "/workspace", mcpServers: [], additionalDirectories: [] });

  return {
    prompt: (messageId, content) =>
      runPrompt(client, session.sessionId, (id) => (currentMessageId = id), messageId, content),
  };
}
