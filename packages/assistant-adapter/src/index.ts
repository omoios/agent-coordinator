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
  CreateSessionInput,
  RepoSpec,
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
export interface AgentctlToolPart {
  type: "agentctl-tool";
  toolCallId: string;
  toolName: string;
  argsText: string;
  result: string;
  status: string;
}

/** Every part the adapter can yield: stock assistant-ui parts plus our tool part. */
export type AdapterMessagePart = ThreadAssistantMessagePart | AgentctlToolPart;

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

// Combine the adapter's separate `repo` ("owner/name") + `branch` into a single
// RepoSpec the SDK honours. CreateSessionInput carries the branch ONLY inside
// the repo object — a bare "owner/name" string defaults base_branch to "main",
// which silently drops opts.branch and clones the wrong branch (e.g.
// octocat/Hello-World is `master`, so a "main" clone fails fatally). A malformed
// repo is returned as-is so the SDK surfaces one consistent parse error.
function buildRepoArg(repo: string | undefined, branch: string | undefined): RepoSpec | undefined {
  if (!repo) return undefined;
  if (!branch) return repo;
  const slash = repo.indexOf("/");
  if (slash <= 0 || slash === repo.length - 1) return repo;
  return { owner: repo.slice(0, slash), name: repo.slice(slash + 1), branch };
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

/**
 * Folds a sequence of `StreamEvent`s into ordered assistant-ui content parts:
 * reasoning first, then tool calls in first-seen order, then the accumulated
 * text. Single source of truth for the StreamEvent→part mapping — used both
 * incrementally by the live adapter (`createAdapter` below) and one-shot by
 * `foldStreamEventsToParts` for history rehydration, so the two cannot drift.
 * Token/reasoning `accumulated` is last-writer-wins; tool calls merge by callId.
 */
export class AssistantPartsBuilder {
  private text = "";
  private reasoning = "";
  private readonly toolCalls = new Map<string, ToolCallState>();
  private readonly toolCallOrder: string[] = [];

  /**
   * Apply one event. Returns true when it changed rendered state, so a live
   * consumer knows to re-yield. `done` reconciles the final text; `step_*` and
   * `error` events are not rendered as parts and return false.
   */
  apply(ev: StreamEvent): boolean {
    switch (ev.type) {
      case "token":
        if (ev.accumulated === this.text) return false;
        this.text = ev.accumulated;
        return true;
      case "reasoning":
        if (ev.accumulated === this.reasoning) return false;
        this.reasoning = ev.accumulated;
        return true;
      case "tool_call": {
        const prev = this.toolCalls.get(ev.callId);
        if (!prev) this.toolCallOrder.push(ev.callId);
        this.toolCalls.set(ev.callId, {
          callId: ev.callId,
          tool: ev.tool || prev?.tool || "",
          args: ev.args ?? prev?.args ?? {},
          status: ev.status || prev?.status || "",
          output: ev.output ?? prev?.output ?? "",
        });
        return true;
      }
      case "done":
        if (ev.text && ev.text !== this.text) {
          this.text = ev.text;
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  /** True when nothing renderable has been accumulated yet. */
  isEmpty(): boolean {
    return !this.text && !this.reasoning && this.toolCallOrder.length === 0;
  }

  /** Ordered content parts. Always non-empty (falls back to an empty text part). */
  parts(): AdapterMessagePart[] {
    const parts: AdapterMessagePart[] = [];
    if (this.reasoning) parts.push({ type: "reasoning", text: this.reasoning });
    for (const id of this.toolCallOrder) {
      const tc = this.toolCalls.get(id);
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
    if (this.text) parts.push({ type: "text", text: this.text });
    if (!parts.length) parts.push({ type: "text", text: "" });
    return parts;
  }
}

/**
 * One-shot fold of a full event sequence into content parts. Reconstructs a
 * historical assistant turn from a persisted event log (mapped via the SDK's
 * `eventRowsToStreamEvents`).
 */
export function foldStreamEventsToParts(
  events: Iterable<StreamEvent>,
): AdapterMessagePart[] {
  const builder = new AssistantPartsBuilder();
  for (const ev of events) builder.apply(ev);
  return builder.parts();
}

/** Shown as the assistant's first content on the turn that spawns the sandbox.
 *  A cold Modal start (image pull + repo clone + opencode boot) can take a
 *  minute or more, during which the DO holds the prompt and no tokens stream;
 *  this placeholder gives progress instead of a dead screen and is overwritten
 *  by the first real streamed content. Only the spawning turn shows it — warm
 *  follow-up turns on the same session stream normally. */
const SPAWNING_MESSAGE =
  "_Starting the sandbox — on a first run this can take a minute or two while the repo is cloned and the agent boots…_";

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
        const input: CreateSessionInput = {
          title: opts.title ?? "agent-coordinator",
          model: opts.model,
        };
        const repoArg = buildRepoArg(opts.repo, opts.branch);
        if (repoArg !== undefined) input.repo = repoArg;
        session = await client.sessions.create(input);
        opts.onSessionReady?.(session.id);
      }
      const spawnedThisTurn = !sessionStarted;
      if (spawnedThisTurn) {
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

      const builder = new AssistantPartsBuilder();
      // `agentctl-tool` is a custom part outside the stock assistant-ui union,
      // so a single widening cast is unavoidable at this boundary. Confined to
      // one place (was `as never`, which erased all checking).
      const yieldState = (): ChatModelRunResult => ({
        content: builder.parts() as readonly ThreadAssistantMessagePart[],
      });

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

      // First turn only: the sandbox is spawning and the DO holds the prompt
      // until it dials back, so nothing streams until then. Surface a placeholder
      // so a cold start shows progress instead of a dead screen; the first real
      // streamed content overwrites it.
      if (spawnedThisTurn) {
        yield {
          content: [
            { type: "text", text: SPAWNING_MESSAGE },
          ] as readonly ThreadAssistantMessagePart[],
        };
      }

      try {
        for await (const ev of stream) {
          if (ev.type === "token" || ev.type === "reasoning") {
            if (builder.apply(ev)) yield yieldState();
          } else if (ev.type === "tool_call") {
            builder.apply(ev);
            yield yieldState();
          } else if (ev.type === "error") {
            // Surface backend/bridge error events as a thrown error rather
            // than silently swallowing them and ending the turn empty.
            throw new Error(ev.message || "agent stream reported an error");
          } else if (ev.type === "done") {
            // Final reconciliation — `ev.text` may be authoritative even when
            // we already streamed the same content via tokens.
            if (builder.apply(ev)) {
              yield yieldState();
            } else if (builder.isEmpty()) {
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
