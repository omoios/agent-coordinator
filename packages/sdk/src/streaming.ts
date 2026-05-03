// WebSocket streaming layer.
//
// The worker exposes /api/sessions/:id/ws (WS upgrade). The DO broadcasts
// every event the bridge sends, wrapped in a `sandbox_event` envelope.
// We translate those raw events into a typed AsyncIterable<StreamEvent>:
//   - bridge sends FULL cumulative text per part on each token/reasoning event,
//     so the SDK derives `delta` by diffing against the previous accumulated.
//   - tool_call events fire repeatedly as a call's status progresses; we
//     forward each transition unchanged so the consumer can render progress.
//   - on `execution_complete`, we yield one `done` event and close the WS.

import WebSocket from "ws";
import type { AgentCoordinator } from "./client.js";
import { BridgeError, RunTimeout } from "./errors.js";
import type {
  MessageRow,
  StreamEvent,
  StreamToolCallEvent,
} from "./types.js";

interface SandboxEnvelope {
  type: "sandbox_event";
  event: SandboxEventBody;
}

interface SandboxEventBody {
  type: string;
  messageId?: string;
  content?: string;
  text?: string;
  callId?: string;
  tool?: string;
  args?: unknown;
  status?: string;
  output?: string;
  error?: string;
  success?: boolean;
  cost?: number;
  reason?: string;
  [k: string]: unknown;
}

type WireMessage =
  | SandboxEnvelope
  | { type: "processing_status"; isProcessing: boolean; messageId?: string | null }
  | { type: "sandbox_status"; status: string }
  | { type: "sandbox_error"; error: string }
  | { type: string; [k: string]: unknown };

function wsUrl(base: string, sessionId: string): string {
  const u = base.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  return `${u}/api/sessions/${sessionId}/ws`;
}

/**
 * Async generator that opens a WS to the given session, posts the prompt,
 * and yields typed StreamEvents until execution_complete or error.
 */
export async function* runPrompt(
  client: AgentCoordinator,
  sessionId: string,
  prompt: string,
  authorId: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AsyncGenerator<StreamEvent, void, void> {
  const ws = new WebSocket(wsUrl(client.url, sessionId), {
    headers: { "x-api-key": client.apiKey },
  });

  const queue = new EventQueue<WireMessage>();
  ws.on("message", (raw) => {
    try {
      queue.push(JSON.parse(raw.toString()) as WireMessage);
    } catch {
      // ignore malformed payloads
    }
  });
  ws.on("close", () => queue.close());
  ws.on("error", () => queue.close());

  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });

  const onAbort = () => {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  let queued: MessageRow;
  try {
    queued = await client._call<MessageRow>(
      `/api/sessions/${sessionId}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ author_id: authorId, content: prompt }),
      },
    );
  } catch (e) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    throw e;
  }

  let accumulatedText = "";
  let accumulatedReasoning = "";
  const deadline = Date.now() + timeoutMs;

  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) return;
      const msg = await queue.next(deadline - Date.now());
      if (msg === null) break; // queue closed or timeout window elapsed

      if (msg.type !== "sandbox_event") continue;
      const evt = (msg as SandboxEnvelope).event;
      if (evt.messageId && evt.messageId !== queued.id) continue;

      if (evt.type === "token") {
        const next = typeof evt.content === "string" ? evt.content
                  : typeof evt.text === "string" ? evt.text
                  : "";
        if (next && next !== accumulatedText) {
          const delta = next.startsWith(accumulatedText)
            ? next.slice(accumulatedText.length)
            : next;
          accumulatedText = next;
          yield {
            type: "token",
            delta,
            accumulated: accumulatedText,
            messageId: queued.id,
          };
        }
      } else if (evt.type === "reasoning") {
        const next = typeof evt.content === "string" ? evt.content
                  : typeof evt.text === "string" ? evt.text
                  : "";
        if (next && next !== accumulatedReasoning) {
          const delta = next.startsWith(accumulatedReasoning)
            ? next.slice(accumulatedReasoning.length)
            : next;
          accumulatedReasoning = next;
          yield {
            type: "reasoning",
            delta,
            accumulated: accumulatedReasoning,
            messageId: queued.id,
          };
        }
      } else if (evt.type === "tool_call") {
        const out: StreamToolCallEvent = {
          type: "tool_call",
          callId: typeof evt.callId === "string" ? evt.callId : "",
          tool: typeof evt.tool === "string" ? evt.tool : "",
          args: evt.args,
          status: typeof evt.status === "string" ? evt.status : "",
          output:
            typeof evt.output === "string" && evt.output.length > 0
              ? evt.output
              : undefined,
          messageId: queued.id,
        };
        yield out;
      } else if (evt.type === "step_start") {
        yield { type: "step_start", messageId: queued.id };
      } else if (evt.type === "step_finish") {
        yield {
          type: "step_finish",
          messageId: queued.id,
          cost: typeof evt.cost === "number" ? evt.cost : undefined,
          reason: typeof evt.reason === "string" ? evt.reason : undefined,
        };
      } else if (evt.type === "execution_complete") {
        const success = evt.success !== false;
        if (!success) {
          throw new BridgeError(
            typeof evt.error === "string" ? evt.error : "execution failed",
          );
        }
        yield {
          type: "done",
          text: accumulatedText,
          messageId: queued.id,
          success: true,
        };
        return;
      } else if (evt.type === "error") {
        throw new BridgeError(
          typeof evt.error === "string" ? evt.error : "execution error",
        );
      }
    }
    throw new RunTimeout(`agent did not respond within ${timeoutMs}ms`);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }
}

/** Promise-resolving FIFO queue for bridging ws.on("message") to async iteration. */
class EventQueue<T> {
  private items: T[] = [];
  private waiters: Array<(v: T | null) => void> = [];
  private closed = false;

  push(v: T): void {
    if (this.closed) return;
    const w = this.waiters.shift();
    if (w) w(v);
    else this.items.push(v);
  }

  close(): void {
    this.closed = true;
    for (const w of this.waiters) w(null);
    this.waiters = [];
  }

  /** Pop the next item or null on timeout / queue close. */
  next(timeoutMs: number): Promise<T | null> {
    if (this.items.length > 0) return Promise.resolve(this.items.shift()!);
    if (this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        const ix = this.waiters.indexOf(waiter);
        if (ix >= 0) this.waiters.splice(ix, 1);
        resolve(null);
      }, Math.max(timeoutMs, 0));
      const waiter = (v: T | null) => {
        clearTimeout(t);
        resolve(v);
      };
      this.waiters.push(waiter);
    });
  }
}
