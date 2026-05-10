// CLI-side wrapper that maps the legacy `{ cfg, ... }` options shape onto
// the shared @agent-coordinator/assistant-adapter `createAdapter`.
//
// The interesting translation work lives in the shared package; this
// file exists so Chat.tsx and existing tests can keep calling
// `createAdapter(client, { cfg, sessionId, title, ... })`.

import {
  createAdapter as sharedCreateAdapter,
  type AdapterOptions as SharedAdapterOptions,
} from "@agent-coordinator/assistant-adapter";
import type { ChatModelAdapter } from "@assistant-ui/react-ink";
import type { AgentCoordinator } from "@agent-coordinator/sdk";
import type { Config } from "./api.js";

export interface AdapterOptions {
  cfg: Config;
  /** Reuse an existing agent-coordinator session id. */
  sessionId?: string;
  /** Title for newly-created sessions. */
  title?: string;
  /** Hard ceiling on a single agent turn (ms). */
  turnTimeoutMs?: number;
  /** Called once when the agent-coordinator session is created. */
  onSessionReady?: (sessionId: string) => void;
}

export function createAdapter(
  client: AgentCoordinator,
  opts: AdapterOptions,
): ChatModelAdapter {
  const shared: SharedAdapterOptions = {
    repo: opts.cfg.repo,
    branch: opts.cfg.branch,
    model: opts.cfg.model,
    sessionId: opts.sessionId,
    title: opts.title ?? "agentctl chat",
    turnTimeoutMs: opts.turnTimeoutMs,
    onSessionReady: opts.onSessionReady,
  };
  // Cast: the shared adapter targets @assistant-ui/core's ChatModelAdapter
  // shape, which @assistant-ui/react-ink re-exports unchanged.
  return sharedCreateAdapter(client, shared) as unknown as ChatModelAdapter;
}
