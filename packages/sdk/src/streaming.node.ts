// Node entry — uses the `ws` package and delivers the api-key via the
// standard `x-api-key` request header (Node's `ws` supports custom
// headers; the browser WebSocket constructor does not).

import NodeWS from "ws";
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
  const ws = new NodeWS(url, {
    headers: { "x-api-key": apiKey },
  });

  ws.once("open", () => handlers.onOpen());
  ws.on("message", (raw) => handlers.onMessage(raw.toString()));
  ws.once("close", () => handlers.onClose());
  ws.on("error", (err) => handlers.onError(err));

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
