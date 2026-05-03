// ChatModelAdapter for assistant-ui that streams real tokens out of an
// agent-coordinator session by subscribing to the worker's
// /api/sessions/:id/ws WebSocket. The DO broadcasts every sandbox_event
// (token, step_finish, execution_complete, …) as it happens, so first-token
// latency is ~50ms instead of one full poll interval.

import WebSocket from "ws";
import type { ChatModelAdapter, ChatModelRunResult } from "@assistant-ui/react-ink";
import type { Client, Config } from "./api.js";

export interface AdapterOptions {
  cfg: Config;
  /** Reuse an existing agent-coordinator session id. If omitted, a new one is created on first turn. */
  sessionId?: string;
  /** Title for newly-created sessions. */
  title?: string;
  /** Hard ceiling on a single agent turn (ms). */
  turnTimeoutMs?: number;
  /** Called once when the agent-coordinator session is created. */
  onSessionReady?: (sessionId: string) => void;
}

interface TextPart {
  type: "text";
  text: string;
}

function extractTextFromMessageParts(parts: readonly unknown[]): string {
  return parts
    .filter((p): p is TextPart => {
      if (typeof p !== "object" || p === null) return false;
      const obj = p as { type?: unknown; text?: unknown };
      return obj.type === "text" && typeof obj.text === "string";
    })
    .map((p) => p.text)
    .join("");
}

function wsUrl(httpUrl: string, sessionId: string): string {
  const u = httpUrl.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  return `${u}/api/sessions/${sessionId}/ws`;
}

interface SandboxEnvelope {
  type: "sandbox_event";
  event: {
    type: string;
    messageId?: string;
    content?: string;
    text?: string;
    error?: string;
    success?: boolean;
    [k: string]: unknown;
  };
}

type ControlMessage =
  | { type: "processing_status"; isProcessing: boolean; messageId?: string | null }
  | { type: "sandbox_status"; status: string }
  | { type: "sandbox_error"; error: string }
  | SandboxEnvelope
  | { type: string; [k: string]: unknown };

interface ToolCallState {
  callId: string;
  tool: string;
  args: unknown;
  status: string;
  output: string;
}

/** Promise-based queue that lets ws.on("message") feed an async generator. */
class EventQueue {
  private queue: ControlMessage[] = [];
  private waiters: Array<(v: ControlMessage | null) => void> = [];
  private done = false;

  push(msg: ControlMessage): void {
    if (this.done) return;
    const w = this.waiters.shift();
    if (w) w(msg);
    else this.queue.push(msg);
  }

  close(): void {
    this.done = true;
    for (const w of this.waiters) w(null);
    this.waiters = [];
  }

  async next(): Promise<ControlMessage | null> {
    if (this.queue.length > 0) return this.queue.shift()!;
    if (this.done) return null;
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

export function createAdapter(client: Client, opts: AdapterOptions): ChatModelAdapter {
  const turnTimeoutMs = opts.turnTimeoutMs ?? 180_000;
  let sessionId: string | undefined = opts.sessionId;
  let sessionStarted = !!opts.sessionId;
  let ws: WebSocket | null = null;
  let queue: EventQueue | null = null;

  /** Open WS once per adapter (= once per Chat component lifecycle). */
  async function ensureWebSocket(sid: string): Promise<{ ws: WebSocket; queue: EventQueue }> {
    if (ws && queue && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      if (ws.readyState === WebSocket.CONNECTING) {
        await new Promise<void>((resolve, reject) => {
          ws!.once("open", () => resolve());
          ws!.once("error", reject);
        });
      }
      return { ws, queue };
    }

    const url = wsUrl(opts.cfg.url, sid);
    const sock = new WebSocket(url, {
      headers: { "x-api-key": opts.cfg.key },
    });
    const q = new EventQueue();

    sock.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as ControlMessage;
        q.push(msg);
      } catch {
        // ignore malformed payloads
      }
    });
    sock.on("close", () => q.close());
    sock.on("error", () => q.close());

    await new Promise<void>((resolve, reject) => {
      sock.once("open", () => resolve());
      sock.once("error", reject);
    });

    ws = sock;
    queue = q;
    return { ws: sock, queue: q };
  }

  return {
    async *run({ messages, abortSignal }): AsyncGenerator<ChatModelRunResult, void> {
      if (!sessionId) {
        const session = await client.createSession(opts.title ?? "agentctl");
        sessionId = session.id;
        opts.onSessionReady?.(sessionId);
      }
      if (!sessionStarted) {
        await client.startSession(sessionId);
        sessionStarted = true;
      }

      const { queue: q } = await ensureWebSocket(sessionId);

      const last = messages[messages.length - 1];
      if (!last || last.role !== "user") {
        throw new Error("expected last message to be a user message");
      }
      const prompt = extractTextFromMessageParts(last.content);
      if (!prompt) throw new Error("user message had no text content to send");

      const queued = await client.postMessage(sessionId, prompt);

      const onAbort = () => {
        try {
          ws?.close();
        } catch {
          /* ignore */
        }
      };
      abortSignal.addEventListener("abort", onAbort, { once: true });

      let accumulated = "";
      let reasoning = "";
      const toolCalls = new Map<string, ToolCallState>();
      const toolCallOrder: string[] = []; // preserve emit order
      const deadline = Date.now() + turnTimeoutMs;

      const yieldState = () => {
        const parts: Array<Record<string, unknown>> = [];
        if (reasoning) parts.push({ type: "reasoning", text: reasoning });
        // Use a custom part type ("agentctl-tool") instead of assistant-ui's
        // built-in "tool-call". assistant-ui auto-renders tool-call parts via
        // its primitives — bypassing it lets us draw the card ourselves.
        for (const id of toolCallOrder) {
          const tc = toolCalls.get(id);
          if (!tc) continue;
          parts.push({
            type: "agentctl-tool",
            toolCallId: tc.callId,
            toolName: tc.tool,
            argsText: typeof tc.args === "string" ? tc.args : JSON.stringify(tc.args ?? {}),
            result: tc.output || "",
            status: tc.status,
          });
        }
        if (accumulated) parts.push({ type: "text", text: accumulated });
        if (!parts.length) parts.push({ type: "text", text: "" });
        return { content: parts as never };
      };

      try {
        while (Date.now() < deadline) {
          if (abortSignal.aborted) return;
          const msg = await Promise.race([
            q.next(),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), Math.max(deadline - Date.now(), 0)),
            ),
          ]);
          if (msg === null) {
            // queue closed (ws disconnect) or deadline elapsed
            break;
          }

          if (msg.type === "sandbox_event") {
            const evt = (msg as SandboxEnvelope).event;
            // Filter by messageId so we don't pick up tail events from prior prompts in this WS.
            if (evt.messageId && evt.messageId !== queued.id) continue;

            if (evt.type === "token") {
              // Bridge sends FULL cumulative text on each event. Replace,
              // don't append, or we'd double-concat ("TheThe user…").
              const next =
                typeof evt.content === "string"
                  ? evt.content
                  : typeof evt.text === "string"
                    ? evt.text
                    : "";
              if (next && next !== accumulated) {
                accumulated = next;
                yield yieldState();
              }
            } else if (evt.type === "reasoning") {
              const next =
                typeof evt.content === "string"
                  ? evt.content
                  : typeof evt.text === "string"
                    ? evt.text
                    : "";
              if (next && next !== reasoning) {
                reasoning = next;
                yield yieldState();
              }
            } else if (evt.type === "tool_call") {
              const e = evt as Record<string, unknown>;
              const callId = typeof e.callId === "string" ? e.callId : "";
              if (!callId) continue;
              const prev = toolCalls.get(callId);
              const next: ToolCallState = {
                callId,
                tool: typeof e.tool === "string" ? e.tool : (prev?.tool ?? ""),
                args: e.args ?? prev?.args ?? {},
                status: typeof e.status === "string" ? e.status : (prev?.status ?? ""),
                output: typeof e.output === "string" ? e.output : (prev?.output ?? ""),
              };
              if (!prev) toolCallOrder.push(callId);
              toolCalls.set(callId, next);
              yield yieldState();
            } else if (evt.type === "execution_complete") {
              if (evt.success === false) {
                throw new Error(
                  typeof evt.error === "string" ? evt.error : "execution failed",
                );
              }
              // Preserve reasoning so the user can scroll back / toggle to
              // see the chain-of-thought after the answer lands. Chat.tsx
              // collapses it by default and exposes Ctrl+R to expand.
              if (!accumulated && !reasoning) {
                yield { content: [{ type: "text", text: "" }] };
              }
              return;
            } else if (evt.type === "error") {
              throw new Error(
                typeof evt.error === "string" ? evt.error : "execution error",
              );
            }
          } else if (msg.type === "sandbox_error") {
            throw new Error(
              typeof (msg as { error?: unknown }).error === "string"
                ? (msg as { error: string }).error
                : "sandbox error",
            );
          }
          // processing_status / sandbox_status are informational; ignored here.
        }
        throw new Error(`agent did not respond within ${turnTimeoutMs}ms`);
      } finally {
        abortSignal.removeEventListener("abort", onAbort);
      }
    },
  };
}
