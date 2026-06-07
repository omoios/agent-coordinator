/**
 * createAcpDoRuntime — the DO's ACP runtime composition (T2). Builds a real
 * AcpClient over the durable transport, with an in-DO AcpRouter as the agent
 * (echoes the prompt — the no-LLM stand-in, like EchoCodingAgent in controller
 * mode). Streamed chunks are broadcast as `token` sandbox_events; the prompt
 * terminal is returned to the caller.
 *
 * The PRODUCTION variant swaps the in-DO router for a real sandbox over a
 * `CfWsFrameTransport` fed from the DO's webSocketMessage — same AcpClient, same
 * durable transport, same handler. Constructing the concrete ACP adapters here
 * (not inline in session-do.ts) keeps the DO free of adapter wiring.
 *
 * Runs in workerd (the SDK + router are JSON-RPC over web streams; no node APIs).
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

export async function createAcpDoRuntime(deps: AcpDoRuntimeDeps): Promise<AcpDoRuntime> {
  const a = new LinkEnd();
  const b = new LinkEnd();
  a.peer = b;
  b.peer = a;

  let currentMessageId = "";

  // DO side: AcpClient; streamed chunks → broadcast as `token` sandbox_events.
  const durableClient = new DurableFrameTransport(a, { isCritical: acpIsCritical });
  await durableClient.connect();
  const client = new AcpClient({
    stream: durableAcpStream(durableClient),
    handler: {
      onSessionUpdate: (update: unknown) => {
        const u = (update as { update?: Record<string, unknown> }).update;
        if (u?.sessionUpdate === "agent_message_chunk") {
          const text = (u.content as { text?: string } | undefined)?.text ?? "";
          if (text) {
            const event = { type: "token", text, messageId: currentMessageId };
            deps.persist(event);
            deps.broadcast({ type: "sandbox_event", event });
          }
        }
      },
    },
  });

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
    async prompt(messageId: string, content: string): Promise<{ stopReason: string }> {
      currentMessageId = messageId;
      const { response } = await client.prompt(session.sessionId, { prompt: [{ type: "text", text: content }] });
      return { stopReason: String((response as { stopReason?: unknown }).stopReason ?? "end_turn") };
    },
  };
}
