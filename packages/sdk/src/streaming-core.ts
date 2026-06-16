// WebSocket-agnostic streaming protocol. The browser and node entries
// both bind their respective WS implementation onto the small Socket
// shape below; everything else (queue, deltas, deadlines, typed events)
// lives here so the two entries stay one-liners.

import type { AgentCoordinator } from "./client.js";
import { AgentCoordinatorError, BridgeError, RunTimeout } from "./errors.js";
import type {
  MessageRow,
  SandboxEventData,
  StreamEvent,
  StreamToolCallEvent,
} from "./types.js";

interface SandboxEnvelope {
  type: "sandbox_event";
  event: SandboxEventData;
}

type WireMessage =
  | SandboxEnvelope
  | { type: "processing_status"; isProcessing: boolean; messageId?: string | null }
  | { type: "sandbox_status"; status: string }
  | { type: "sandbox_error"; error: string }
  | { type: string; [k: string]: unknown };

/** Minimum WS contract the core needs — both browser and node adapters fit. */
export interface SDKSocket {
  close(): void;
}

/** Handler bundle the factory wires onto its WS impl. */
export interface SDKSocketHandlers {
  onOpen(): void;
  onMessage(raw: string): void;
  onClose(): void;
  onError(err: unknown): void;
}

/** Open a websocket adapter for the given URL + api-key. */
export type WSFactory = (
  url: string,
  apiKey: string,
  handlers: SDKSocketHandlers,
) => SDKSocket;

export function wsUrl(base: string, sessionId: string): string {
  const u = base.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  return `${u}/api/sessions/${sessionId}/ws`;
}

/**
 * Run a prompt against an open WS adapter. Yields typed StreamEvents
 * until execution_complete, error, abort, or timeout.
 */
export async function* runPromptCore(
  factory: WSFactory,
  client: AgentCoordinator,
  sessionId: string,
  prompt: string,
  authorId: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AsyncGenerator<StreamEvent, void, void> {
  const queue = new EventQueue<WireMessage>();
  let openResolve: (() => void) | null = null;
  let openReject: ((err: unknown) => void) | null = null;
  let opened = false;

  const sock = factory(wsUrl(client.url, sessionId), client.apiKey, {
    onOpen: () => {
      opened = true;
      const r = openResolve;
      openResolve = null;
      openReject = null;
      r?.();
    },
    onMessage: (raw) => {
      try {
        queue.push(JSON.parse(raw) as WireMessage);
      } catch {
        // malformed payload — drop
      }
    },
    onClose: () => queue.close(),
    onError: (err) => {
      if (!opened && openReject) {
        const j = openReject;
        openResolve = null;
        openReject = null;
        j(err ?? new Error("websocket error"));
      }
      queue.close();
    },
  });

  await new Promise<void>((resolve, reject) => {
    openResolve = resolve;
    openReject = reject;
  });

  const onAbort = () => {
    try {
      sock.close();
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
      sock.close();
    } catch {
      /* ignore */
    }
    throw e;
  }

  let accumulatedText = "";
  let accumulatedReasoning = "";
  // Inactivity (idle) timeout, NOT a fixed wall: `deadline` is pushed forward on
  // every frame the DO sends (prompt_queued, processing_status, sandbox_*), so a
  // slow-but-alive turn — or a long COLD sandbox spawn while the prompt sits
  // queued in the DO — never trips it. Only true silence for `timeoutMs`, or a
  // dropped socket, ends the run. Before this, a fixed 180s wall fired ~19s
  // before a ~200s cold spawn finished, so the chat "timed out" while the run
  // actually completed server-side.
  let deadline = Date.now() + timeoutMs;

  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) return;
      const msg = await queue.next(deadline - Date.now());
      if (msg === null) {
        if (queue.isClosed())
          throw new AgentCoordinatorError("agent stream closed before completion");
        break; // idle window elapsed with the socket still open → RunTimeout below
      }
      deadline = Date.now() + timeoutMs; // any frame = liveness → reset idle window

      if (msg.type !== "sandbox_event") continue;
      const evt = (msg as SandboxEnvelope).event;
      if (evt.messageId && evt.messageId !== queued.id) continue;

      if (evt.type === "token") {
        const next =
          typeof evt.content === "string"
            ? evt.content
            : typeof evt.text === "string"
              ? evt.text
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
        const next =
          typeof evt.content === "string"
            ? evt.content
            : typeof evt.text === "string"
              ? evt.text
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
    throw new RunTimeout(`agent produced no activity for ${timeoutMs}ms`);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      sock.close();
    } catch {
      /* ignore */
    }
  }
}

/** Promise-resolving FIFO queue for bridging onMessage to async iteration. */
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

  isClosed(): boolean {
    return this.closed;
  }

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
