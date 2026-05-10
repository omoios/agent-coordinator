// Browser entry — uses the platform `WebSocket` constructor. Browsers
// cannot set custom headers on the upgrade request, so the api-key is
// delivered via a `?key=…` query parameter; the worker WS upgrade
// route accepts both. The key travels inside the encrypted wss tunnel
// alongside the path; do not log it.

import type { AgentCoordinator } from "./client.js";
import type { StreamEvent } from "./types.js";
import {
  runPromptCore,
  type SDKSocket,
  type SDKSocketHandlers,
  type WSFactory,
} from "./streaming-core.js";

const factory: WSFactory = (
  url: string,
  apiKey: string,
  handlers: SDKSocketHandlers,
): SDKSocket => {
  const sep = url.includes("?") ? "&" : "?";
  const fullUrl = `${url}${sep}key=${encodeURIComponent(apiKey)}`;
  const Ctor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!Ctor) {
    throw new Error(
      "@agent-coordinator/sdk: globalThis.WebSocket is not available in this environment",
    );
  }
  const ws = new Ctor(fullUrl);

  ws.addEventListener("open", () => handlers.onOpen(), { once: true });
  ws.addEventListener("message", (e: MessageEvent) => {
    const data = e.data;
    if (typeof data === "string") handlers.onMessage(data);
    else if (data instanceof ArrayBuffer)
      handlers.onMessage(new TextDecoder().decode(new Uint8Array(data)));
  });
  ws.addEventListener("close", () => handlers.onClose(), { once: true });
  ws.addEventListener("error", (e) => handlers.onError(e));

  return {
    close: () => ws.close(),
  };
};

export function runPrompt(
  client: AgentCoordinator,
  sessionId: string,
  prompt: string,
  authorId: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AsyncGenerator<StreamEvent, void, void> {
  return runPromptCore(
    factory,
    client,
    sessionId,
    prompt,
    authorId,
    signal,
    timeoutMs,
  );
}
