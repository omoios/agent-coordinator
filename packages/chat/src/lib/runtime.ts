// Runtime factory — dispatches to mock or real adapter based on config.
//
// Usage:
//   import { createChatRuntime } from "./lib/runtime.js";
//   const adapter = createChatRuntime(); // reads mode from config
//   const runtime = useLocalRuntime(adapter);

import type { ChatModelAdapter } from "@assistant-ui/react";
import { getChatConfig } from "./config.js";
import { createMockRuntime, type MockAdapterOptions } from "./mock-adapter.js";
import { createRealRuntime } from "./real-adapter.js";

export interface CreateChatRuntimeOptions {
  mock?: MockAdapterOptions;
}

export function createChatRuntime(
  opts: CreateChatRuntimeOptions = {},
): ChatModelAdapter {
  const config = getChatConfig();

  if (config.mode === "real") {
    return createRealRuntime(config.real);
  }

  return createMockRuntime(opts.mock);
}
