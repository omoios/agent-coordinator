/**
 * ACP sandbox runtime — replaces the bridge-protocol runtime with pure ACP
 * JSON-RPC over a swappable FrameTransport. The CodingAgent interface is
 * preserved so the agent (fake, echo, opencode-acp, opencode-http) swaps
 * without touching the transport or router.
 *
 * Usage:
 *   const handle = await startAcpSandbox({ identity, agent, transport });
 *   // ... ACP client can now prompt via session/new + session/prompt
 *   await handle.stop("done");
 *
 * The executable entry is scripts/local-acp-sandbox-runtime.ts.
 */

import { createAcpRouter, type AcpAgentInput } from "@agent-coordinator/acp-client";
import type { FrameTransport } from "./frame-transport";
import type { CodingAgent } from "../../agent/coding-agent";
import type { BridgeIdentity } from "./bridge";

// ── Public types ───────────────────────────────────────────────────────────────

export interface AcpSandboxRuntimeConfig {
  identity: BridgeIdentity;
  agent: CodingAgent;
  transport: FrameTransport;
}

export interface AcpSandboxRuntimeHandle {
  /** Tear down the agent + transport. Safe to call multiple times. */
  stop(reason: string): Promise<void>;
  /** ACP sessions the router tracks. */
  readonly sessions: ReadonlyMap<string, import("@agent-coordinator/acp-client").AcpRouterSession>;
}

// ── Agent adapter ──────────────────────────────────────────────────────────────

/**
 * Wrap a CodingAgent (swappable: fake, echo, opencode-acp, opencode-http)
 * as an AcpAgentInput → AsyncIterable<string> generator for the ACP router.
 *
 * Each `token` event's payload.text is yielded as one chunk. Non-token
 * events (step_finish, execution_complete) are transparent — the router
 * synthesizes the terminal stopReason from the generator's completion.
 */
export function wrapCodingAgent(agent: CodingAgent): (input: AcpAgentInput) => AsyncIterable<string> {
  return async function* (input: AcpAgentInput): AsyncIterable<string> {
    for await (const ev of agent.prompt({
      content: input.promptText,
      model: null,
      messageId: input.session.id,
      meta: input.meta,
    })) {
      if (ev.kind === "token" && typeof ev.payload?.text === "string") {
        yield ev.payload.text;
      }
    }
  };
}

// ── Runtime ────────────────────────────────────────────────────────────────────

/**
 * Start an ACP sandbox: wire the agent behind the router, route frames
 * in both directions, and connect the transport.
 *
 * Keeps every abstraction swappable:
 *   - transport: in-memory (test) | DurableFrameTransport(WS) (local/cloud)
 *   - agent:    FakeCodingAgent | EchoCodingAgent | openCodeAcpAgent | OpenCodeAgent
 */
export async function startAcpSandbox(
  cfg: AcpSandboxRuntimeConfig,
): Promise<AcpSandboxRuntimeHandle> {
  // 1. Open the agent session.
  const handle = {
    provider: "local-process",
    sandboxId: cfg.identity.sandboxId,
    providerObjectId: cfg.identity.sandboxId,
  };
  await cfg.agent.startSession(handle);

  // 2. Create the ACP router. send routes back through the transport.
  const router = createAcpRouter({
    runAgent: wrapCodingAgent(cfg.agent),
    send: (msg) => {
      void cfg.transport.send(msg);
    },
  });

  // 3. Route incoming frames → router.
  //    Frame transports may deliver parsed objects OR raw JSON strings.
  //    createAcpRouter exports handleMessage (parsed) and handleText (raw).
  cfg.transport.onFrame((frame: unknown) => {
    if (typeof frame === "string") {
      router.handleText(frame);
      return;
    }
    router.handleMessage(frame as Record<string, unknown>);
  });

  // 4. Connect.
  await cfg.transport.connect();

  return {
    sessions: router.sessions,
    stop: async (reason: string) => {
      await cfg.agent.stop(reason);
      await cfg.transport.close();
    },
  };
}
