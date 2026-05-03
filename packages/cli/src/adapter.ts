// ChatModelAdapter for assistant-ui that drives an agent-coordinator session
// through @agent-coordinator/sdk. The adapter:
//   - lazy-creates a Session on first turn
//   - calls session.start() once (fire-and-forget Modal spawn)
//   - subscribes to session.stream() and translates StreamEvents into
//     ChatModelRunResult yields, emitting text + reasoning + tool-call parts
//
// The SDK already does the WS subscription, cumulative-text accumulation,
// and event typing — all this file does is reshape into assistant-ui's
// content-array format.

import type {
  ChatModelAdapter,
  ChatModelRunResult,
} from "@assistant-ui/react-ink";
import type { Session, AgentCoordinator } from "@agent-coordinator/sdk";
import type { Config } from "./api.js";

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

interface ToolCallState {
  callId: string;
  tool: string;
  args: unknown;
  status: string;
  output: string;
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

export function createAdapter(
  client: AgentCoordinator,
  opts: AdapterOptions,
): ChatModelAdapter {
  const turnTimeoutMs = opts.turnTimeoutMs ?? 180_000;
  let session: Session | null = null;
  let sessionStarted = false;

  if (opts.sessionId) {
    session = client.sessions.get(opts.sessionId);
    sessionStarted = true; // assume reused sessions are already spawned
  }

  return {
    async *run({ messages, abortSignal }): AsyncGenerator<ChatModelRunResult, void> {
      if (!session) {
        session = await client.sessions.create({
          title: opts.title ?? "agentctl",
          repo: opts.cfg.repo,
          branch: opts.cfg.branch,
          model: opts.cfg.model,
        } as Parameters<typeof client.sessions.create>[0]);
        opts.onSessionReady?.(session.id);
      }
      if (!sessionStarted) {
        await session.start();
        sessionStarted = true;
      }

      const last = messages[messages.length - 1];
      if (!last || last.role !== "user") {
        throw new Error("expected last message to be a user message");
      }
      const prompt = extractTextFromMessageParts(last.content);
      if (!prompt) throw new Error("user message had no text content to send");

      let accumulated = "";
      let reasoning = "";
      const toolCalls = new Map<string, ToolCallState>();
      const toolCallOrder: string[] = [];

      const yieldState = (): ChatModelRunResult => {
        const parts: Array<Record<string, unknown>> = [];
        if (reasoning) parts.push({ type: "reasoning", text: reasoning });
        for (const id of toolCallOrder) {
          const tc = toolCalls.get(id);
          if (!tc) continue;
          parts.push({
            type: "agentctl-tool",
            toolCallId: tc.callId,
            toolName: tc.tool,
            argsText:
              typeof tc.args === "string" ? tc.args : JSON.stringify(tc.args ?? {}),
            result: tc.output || "",
            status: tc.status,
          });
        }
        if (accumulated) parts.push({ type: "text", text: accumulated });
        if (!parts.length) parts.push({ type: "text", text: "" });
        return { content: parts as never };
      };

      for await (const ev of session.stream(prompt, {
        authorId: "agentctl",
        signal: abortSignal,
        timeoutMs: turnTimeoutMs,
      })) {
        if (ev.type === "token") {
          if (ev.accumulated !== accumulated) {
            accumulated = ev.accumulated;
            yield yieldState();
          }
        } else if (ev.type === "reasoning") {
          if (ev.accumulated !== reasoning) {
            reasoning = ev.accumulated;
            yield yieldState();
          }
        } else if (ev.type === "tool_call") {
          const prev = toolCalls.get(ev.callId);
          const next: ToolCallState = {
            callId: ev.callId,
            tool: ev.tool || prev?.tool || "",
            args: ev.args ?? prev?.args ?? {},
            status: ev.status || prev?.status || "",
            output: ev.output ?? prev?.output ?? "",
          };
          if (!prev) toolCallOrder.push(ev.callId);
          toolCalls.set(ev.callId, next);
          yield yieldState();
        } else if (ev.type === "done") {
          // Final reconciliation — `ev.text` may be authoritative even when
          // we already streamed the same content via tokens.
          if (ev.text && ev.text !== accumulated) {
            accumulated = ev.text;
            yield yieldState();
          } else if (!accumulated && !reasoning && !toolCallOrder.length) {
            yield { content: [{ type: "text", text: "" }] };
          }
          return;
        }
        // step_start / step_finish / error are dropped here — error throws
        // out of the SDK as BridgeError before we'd see it.
      }
    },
  };
}
