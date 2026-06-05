// Real SDK-backed chat adapter. Wraps `createAdapter()` from
// @agent-coordinator/assistant-adapter and constructs a browser
// `AgentCoordinator` client from the provided config. Returns the
// same `ChatModelAdapter` interface as the mock so the swap is
// purely an import change.

import { AgentCoordinator } from "@agent-coordinator/sdk";
import {
  createAdapter,
  type AdapterOptions,
} from "@agent-coordinator/assistant-adapter";
import type { ChatModelAdapter } from "@assistant-ui/react";
import type { RealModeConfig } from "./config.js";
import { controlPlaneUrl } from "./control-plane.js";

export interface RealAdapterOptions extends RealModeConfig {}

export function createRealRuntime(opts: RealAdapterOptions): ChatModelAdapter {
  if (!opts.apiKey) {
    throw new Error(
      "createRealRuntime requires an apiKey. " +
        "Pass it via config.real.apiKey or set VITE_API_KEY.",
    );
  }

  const client = new AgentCoordinator({
    apiKey: opts.apiKey,
    url: opts.baseUrl ?? controlPlaneUrl(),
  });

  const adapterOpts: AdapterOptions = {
    repo: opts.repo,
    branch: opts.branch,
    model: opts.model,
    sessionId: opts.sessionId,
    title: opts.title,
    turnTimeoutMs: opts.turnTimeoutMs,
    onSessionReady: opts.onSessionReady,
  };

  return createAdapter(client, adapterOpts);
}
