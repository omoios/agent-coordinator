// Shared assistant-ui adapter for agent-coordinator. Surface used by
// both the Ink CLI and the web SPA — neither package brings its own
// runtime; this module returns a plain `ChatModelAdapter` that any
// assistant-ui surface (react-ink, react) can drive.
//
// The adapter:
//   - lazy-creates a Session on first turn (or reuses one passed in)
//   - calls session.start() once (fire-and-forget Modal spawn)
//   - subscribes to session.stream() and translates StreamEvents into
//     assistant-ui content parts (reasoning + tool-call + text, in order)

import type {
  ChatModelAdapter,
  ChatModelRunResult,
  ThreadAssistantMessagePart,
} from "@assistant-ui/core";
import type {
  AgentCoordinator,
  Session,
  StreamEvent,
} from "@agent-coordinator/sdk";

/**
 * Custom content part emitted for agent tool calls. It is NOT part of the
 * stock assistant-ui `ThreadAssistantMessagePart` union — both consumers
 * (the Ink CLI and the web SPA) register a renderer keyed on
 * `type: "agentctl-tool"`. Keep these field names in sync with
 * `packages/chat/src/components/MessageRenderer.tsx` and the CLI renderer.
 */
interface AgentctlToolPart {
  type: "agentctl-tool";
  toolCallId: string;
  toolName: string;
  argsText: string;
  result: string;
  status: string;
}

/** Every part the adapter can yield: stock assistant-ui parts plus our tool part. */
type AdapterMessagePart = ThreadAssistantMessagePart | AgentctlToolPart;

export interface AdapterOptions {
  /** Default repo "owner/name" for newly-created sessions. */
  repo?: string;
  /** Default branch for newly-created sessions. */
  branch?: string;
  /** Default model identifier for newly-created sessions. */
  model?: string;
  /** Reuse an existing agent-coordinator session id. If omitted, a new one is created on first turn. */
  sessionId?: string;
  /** Title for newly-created sessions. */
  title?: string;
  /** Hard ceiling on a single agent turn (ms). Defaults to 180_000. */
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

/** Normalize an unknown thrown value into a readable message. */
function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return String(err);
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
  opts: AdapterOptions = {},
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
          title: opts.title ?? "agent-coordinator",
          repo: opts.repo,
          branch: opts.branch,
          model: opts.model,
        } as Parameters<typeof client.sessions.create>[0]);
        opts.onSessionReady?.(session.id);
      }
      if (!sessionStarted) {
        // The SDK `Session` has no `ready()` / readiness gate — `start()` is a
        // fire-and-forget Modal spawn that resolves with `{ status: "spawning" }`
        // before the sandbox is live. Awaiting it is the only ordering guarantee
        // available: it ensures the spawn request is accepted before we open the
        // stream. The DO buffers the first prompt until the sandbox connects, so
        // streaming immediately after is safe.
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
        const parts: AdapterMessagePart[] = [];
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
        // `agentctl-tool` is a custom part outside the stock assistant-ui
        // union, so a single widening cast is unavoidable at this boundary.
        // Confined to one place (was `as never`, which erased all checking).
        return {
          content: parts as readonly ThreadAssistantMessagePart[],
        };
      };

      // The SDK stream can throw raw transport/bridge errors out of the async
      // generator (e.g. BridgeError, WebSocket failures, timeouts). Wrap the
      // iteration so those surface as a single clean error to the caller
      // instead of leaking an opaque rejection partway through the generator.
      let stream: AsyncGenerator<StreamEvent>;
      try {
        stream = session.stream(prompt, {
          authorId: opts.title ?? "agent-coordinator",
          signal: abortSignal,
          timeoutMs: turnTimeoutMs,
        }) as AsyncGenerator<StreamEvent>;
      } catch (err) {
        throw new Error(`failed to open agent stream: ${describeError(err)}`);
      }

      try {
        for await (const ev of stream) {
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
          } else if (ev.type === "error") {
            // Surface backend/bridge error events as a thrown error rather
            // than silently swallowing them and ending the turn empty.
            throw new Error(ev.message || "agent stream reported an error");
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
          // step_start / step_finish are not surfaced.
        }
      } catch (err) {
        // An abort is an expected, clean stop — not an error to re-wrap.
        if (abortSignal?.aborted) return;
        throw new Error(`agent stream failed: ${describeError(err)}`);
      }
    },
  };
}
