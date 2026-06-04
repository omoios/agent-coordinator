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
import type {
  ChatModelAdapter,
  ChatModelRunOptions,
} from "@assistant-ui/react-ink";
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

// The shared adapter's `run` parameter type, sourced from whatever
// @assistant-ui/core copy the shared package was built against. Its only
// member that structurally diverges from the CLI's copy is the
// `assistant-stream`-typed `context` (`ModelContext.tools`).
type SharedRunOptions = Parameters<
  ReturnType<typeof sharedCreateAdapter>["run"]
>[0];
type SharedModelContext = SharedRunOptions["context"];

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
  const inner = sharedCreateAdapter(client, shared);

  // Typed bridge instead of the old `as unknown as ChatModelAdapter`.
  //
  // @assistant-ui/react-ink re-exports `ChatModelAdapter` straight from
  // @assistant-ui/core, so the public surface here is fully typed. The single
  // place the structural types diverge is `ChatModelRunOptions.context`: the
  // shared package and the CLI each resolve a different `assistant-stream`
  // version, whose `ModelContext.tools` (`Tool`/`ToolResponse`, gated by an
  // opaque `TOOL_RESPONSE_SYMBOL`) are nominally unrelated. We forward the
  // real options object and re-type only that one diverging member, so the
  // rest of the run options stay type-checked end to end.
  return {
    run(options: ChatModelRunOptions) {
      const context = options.context as SharedModelContext;
      const forwarded: SharedRunOptions = { ...options, context, config: context };
      return inner.run(forwarded);
    },
  };
}
