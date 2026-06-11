/**
 * OpenCodeAgent — CodingAgent that drives an OpenCode server over HTTP at the
 * sandbox tunnel URL (decoupled-architecture.md §4).
 *
 * Port of the Python AgentBridge SSE streaming logic from
 * packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py.
 *
 * The agent:
 *   - Binds to a running sandbox via startSession (creates or reuses an OpenCode
 *     session via POST/GET /session).
 *   - Streams prompts through prompt() using SSE on /event + POST prompt_async.
 *   - Normalizes OpenCode part messages into AgentEvent kinds.
 *   - Aborts the in-flight fetch on stop().
 *   - Health-checks via status().
 */

import type { AgentEvent, CodingAgent } from "./coding-agent";
import type { SandboxHandle } from "../sandbox/provider";

// ─── Constants ─────────────────────────────────────────────────────────────

/** Coalesce streaming token/reasoning deltas to ~5 events/sec. Each emitted
 *  event carries the full cumulative text, so dropping intermediate emits is
 *  lossless — the next emit or the final reconcile supersedes it. */
const TOKEN_DELTA_THROTTLE_MS = 200;

/** Inactivity timeout for the SSE stream (no data received). */
const SSE_INACTIVITY_TIMEOUT_MS = 120_000;

/** Timeout for individual HTTP requests to the OpenCode API. */
const OPENCODE_REQUEST_TIMEOUT_MS = 30_000;

/** Maximum number of pending part events buffered before dropping.
 *  Prevents unbounded memory when parts arrive before their parent message
 *  is authorized via message.updated. */
const MAX_PENDING_PART_EVENTS = 2000;

/** OpenCode API paths. */
const SESSION_PATH = "/session";
const EVENT_PATH = "/event";

// ─── OpenCode ascending ID generator ───────────────────────────────────────

// Module-level monotonic state (mirrors OpenCodeIdentifier from bridge.py).
let _lastTs = 0;
let _counter = 0;
const BASE62 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const PREFIX_MAP: Record<string, string> = {
  session: "ses",
  message: "msg",
  part: "prt",
};

/**
 * Generate an OpenCode-compatible ascending ID.
 *
 * Format: `{prefix}_{timestamp_hex}{14-base62-chars}`. IDs are monotonically
 * increasing so new user messages always lexicographically exceed prior
 * assistant message IDs (required by OpenCode's prompt loop guard).
 */
export function opencodeId(
  prefix: string,
  now: () => number,
  random: () => number,
): string {
  const prefixStr = PREFIX_MAP[prefix];
  if (!prefixStr) {
    throw new Error(`Unknown OpenCode ID prefix: ${prefix}`);
  }

  const nowVal = now();
  if (nowVal !== _lastTs) {
    _lastTs = nowVal;
    _counter = 0;
  }
  _counter += 1;

  // 48-bit ceiling (mirrors Python's `encoded & 0xFFFFFFFFFFFF`)
  const encoded = BigInt(nowVal) * BigInt(0x1000) + BigInt(_counter);
  const mask48 = (BigInt(1) << BigInt(48)) - BigInt(1);
  const tsHex = (encoded & mask48).toString(16).padStart(12, "0");

  const suffix = Array.from({ length: 14 }, () =>
    BASE62[Math.floor(random() * 62)],
  ).join("");

  return `${prefixStr}_${tsHex}${suffix}`;
}

// ─── NamedError extraction ────────────────────────────────────────────────

function extractErrorMessage(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const rec = error as Record<string, unknown>;

  // OpenCode NamedError: { "name": "...", "data": { "message": "..." } }
  const data = rec["data"];
  if (typeof data === "object" && data !== null) {
    const msg = (data as Record<string, unknown>)["message"];
    if (typeof msg === "string") return msg;
  }

  const message = rec["message"];
  if (typeof message === "string") return message;

  const name = rec["name"];
  if (typeof name === "string") return name;

  return undefined;
}

// ─── SSE stream parser ────────────────────────────────────────────────────

/**
 * Read an SSE stream from a fetch Response body, yielding parsed JSON event
 * objects. The reader is released when the stream ends or the signal is
 * aborted.
 *
 * Wire format (RFC 8895 style):
 *   data: { "type": "...", "properties": { ... } }
 *
 *   data: { "type": "...", ... }
 */
async function* parseSseStream(
  body: ReadableStream<Uint8Array> | null,
  signal: AbortSignal,
): AsyncGenerator<Readonly<Record<string, unknown>>> {
  if (!body) return;

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal.aborted) break;

      buffer += decoder.decode(value, { stream: true });

      // Extract complete events separated by double newlines.
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const eventStr = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);

        const dataLines: string[] = [];
        for (const line of eventStr.split("\n")) {
          if (line.startsWith("data:")) {
            const content = line.slice(5).trimStart();
            if (content) dataLines.push(content);
          }
        }

        if (dataLines.length > 0) {
          try {
            const parsed = JSON.parse(dataLines.join("\n")) as Record<
              string,
              unknown
            >;
            yield parsed;
          } catch {
            // Malformed JSON — skip.
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ─── OpenCodeAgent ────────────────────────────────────────────────────────

export class OpenCodeAgent implements CodingAgent {
  readonly name = "opencode";

  // R33 — nondeterminism behind injected ports so ids/timestamps are replayable.
  // Bare references (not calls) keep the defaults out of the lint; tests pass fakes.
  readonly #now: () => number;
  readonly #random: () => number;

  private baseUrl = "";
  private sessionId = "";
  /** Current prompt's abort controller — set at the start of prompt() and
   *  cleared in its finally block. stop() aborts this to interrupt the fetch. */
  private abortController: AbortController | null = null;

  constructor(deps: { now?: () => number; random?: () => number } = {}) {
    this.#now = deps.now ?? Date.now;
    this.#random = deps.random ?? Math.random;
  }

  // ─── startSession ─────────────────────────────────────────────────────

  async startSession(
    handle: SandboxHandle,
  ): Promise<{ agentSessionId: string }> {
    const tunnel = handle.tunnelUrl;
    if (!tunnel) {
      throw new Error(
        "SandboxHandle.tunnelUrl is required for OpenCodeAgent.startSession",
      );
    }
    this.baseUrl = tunnel.replace(/\/+$/, "");

    // Try to reuse the most recent existing session.
    const sessionsResp = await fetch(`${this.baseUrl}${SESSION_PATH}`, {
      signal: AbortSignal.timeout(OPENCODE_REQUEST_TIMEOUT_MS),
    });
    if (!sessionsResp.ok) {
      throw new Error(
        `OpenCode session list failed: ${sessionsResp.status} ${await sessionsResp.text()}`,
      );
    }
    const sessions = (await sessionsResp.json()) as ReadonlyArray<{
      id: string;
    }>;

    if (Array.isArray(sessions) && sessions.length > 0) {
      // Reuse the last session (assumed to be the most recent).
      this.sessionId = sessions[sessions.length - 1].id;
    } else {
      const createResp = await fetch(`${this.baseUrl}${SESSION_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(OPENCODE_REQUEST_TIMEOUT_MS),
      });
      if (!createResp.ok) {
        throw new Error(
          `Failed to create OpenCode session: ${createResp.status} ${await createResp.text()}`,
        );
      }
      const data = (await createResp.json()) as { id: string };
      this.sessionId = data.id;
    }

    return { agentSessionId: this.sessionId };
  }

  // ─── prompt ───────────────────────────────────────────────────────────

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
  }): AsyncGenerator<AgentEvent> {
    if (!this.sessionId) {
      throw new Error("OpenCodeAgent not started — call startSession first");
    }

    const ac = new AbortController();
    this.abortController = ac;
    const { content, model, messageId } = input;

    try {
      // 1. Subscribe to the SSE event stream.
      const sseResp = await fetch(`${this.baseUrl}${EVENT_PATH}`, {
        signal: ac.signal,
      });
      if (!sseResp.ok) {
        throw new Error(`SSE connection failed: ${sseResp.status}`);
      }

      // 2. Build and send the prompt.
      const ocMsgId = opencodeId("message", this.#now, this.#random);
      const body = this._buildPromptBody(content, model, ocMsgId);
      const promptResp = await fetch(
        `${this.baseUrl}/session/${this.sessionId}/prompt_async`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: ac.signal,
        },
      );
      if (promptResp.status !== 200 && promptResp.status !== 204) {
        throw new Error(
          `Async prompt failed: ${promptResp.status} - ${await promptResp.text()}`,
        );
      }

      // ── SSE streaming state ─────────────────────────────────────────

      /** Cumulative text per part-id / delta-key, used for lossless coalescing. */
      const cumulativeText: Record<string, string> = {};
      let lastTokenEmitMs = 0;
      let currentPartType = "";
      let currentPartId = "";
      /** Deduplicate tool state emissions by session+call+status. */
      const emittedToolStates = new Set<string>();
      /** Assistant messages authorized to emit events. */
      const allowedAssistantMsgIds = new Set<string>();
      /** Parts buffered before their parent message is authorized. */
      const pendingParts: Record<
        string,
        Array<{ part: Record<string, unknown>; delta: unknown }>
      > = {};
      let pendingPartsTotal = 0;
      let dropLogged = false;
      /** Child (sub‑task) session IDs discovered during this prompt. */
      const trackedChildSessionIds = new Set<string>();
      let compactionOccurred = false;
      /** Monotonic seq counter per messageId. */
      const seqState = { value: 0 };

      // ── Helpers ───────────────────────────────────────────────────

      const bufferPart = (
        ocMsgId: string,
        part: Record<string, unknown>,
        delta: unknown,
      ): void => {
        if (pendingPartsTotal >= MAX_PENDING_PART_EVENTS) {
          if (!dropLogged) dropLogged = true;
          return;
        }
        (pendingParts[ocMsgId] ??= []).push({ part, delta });
        pendingPartsTotal++;
      };

      const handlePart = (
        part: Record<string, unknown>,
        delta: unknown,
        isSubtask = false,
      ): AgentEvent[] => {
        const partType = part["type"] as string | undefined;
        const partId = (part["id"] as string) ?? "";
        const events: AgentEvent[] = [];

        if (partType === "text") {
          if (isSubtask) return events;
          const text = (part["text"] as string) ?? "";
          if (delta) {
            cumulativeText[partId] =
              (cumulativeText[partId] ?? "") + (delta as string);
          } else {
            cumulativeText[partId] = text;
          }
          const cum = cumulativeText[partId];
          if (cum) {
            events.push({
              kind: "token",
              messageId,
              seq: seqState.value++,
              payload: { content: cum },
            });
          }
        } else if (partType === "tool") {
          const state = part["state"] as
            | Record<string, unknown>
            | undefined;
          const status = (state?.["status"] as string) ?? "";
          const toolInput = state?.["input"];
          const callId = (part["callID"] as string) ?? "";
          const tool = (part["tool"] as string) ?? "";
          const output = (state?.["output"] as string) ?? "";
          const partSid = (part["sessionID"] as string) ?? "";
          const toolKey = `tool:${partSid}:${callId}:${status}`;

          if (emittedToolStates.has(toolKey)) return events;
          emittedToolStates.add(toolKey);

          if (status === "done" && output) {
            events.push({
              kind: "tool_result",
              messageId,
              seq: seqState.value++,
              payload: { tool, callId, args: toolInput, output },
            });
          } else {
            events.push({
              kind: "tool_call",
              messageId,
              seq: seqState.value++,
              payload: {
                tool,
                callId,
                args: toolInput,
                status,
              },
            });
          }
        } else if (partType === "step-finish") {
          events.push({
            kind: "step_finish",
            messageId,
            seq: seqState.value++,
            payload: {
              cost: part["cost"],
              tokens: part["tokens"],
              reason: part["reason"],
            },
          });
        }

        if (isSubtask) {
          for (const ev of events) {
            ev.payload = Object.freeze({ ...ev.payload, isSubtask: true });
          }
        }
        return events;
      };

      // ── Event loop ────────────────────────────────────────────────

      for await (const event of parseSseStream(sseResp.body, ac.signal)) {
        const eventType = event["type"] as string;
        const props = (event["properties"] ?? {}) as Record<string, unknown>;

        if (
          eventType === "server.connected" ||
          eventType === "server.heartbeat"
        ) {
          continue;
        }

        // Track child sessions.
        if (eventType === "session.created") {
          const info = props["info"] as
            | Record<string, unknown>
            | undefined;
          const childId = info?.["id"] as string | undefined;
          const childParent = info?.["parentID"] as string | undefined;
          if (childId && childParent === this.sessionId) {
            trackedChildSessionIds.add(childId);
          }
          continue;
        }

        const eventSessionId =
          (props["sessionID"] as string) ??
          (
            (props["part"] as Record<string, unknown> | undefined)?.[
              "sessionID"
            ] as string | undefined
          );

        const isChild = eventSessionId
          ? trackedChildSessionIds.has(eventSessionId)
          : false;

        if (
          !eventSessionId ||
          eventSessionId === this.sessionId ||
          isChild
        ) {
          // ── message.updated ──────────────────────────────────────
          if (eventType === "message.updated") {
            const info = props["info"] as
              | Record<string, unknown>
              | undefined;
            const msgSessionId = info?.["sessionID"] as
              | string
              | undefined;

            if (msgSessionId === this.sessionId) {
              const ocMsgId = (info?.["id"] as string) ?? "";
              const parentId = (info?.["parentID"] as string) ?? "";
              const role = (info?.["role"] as string) ?? "";
              const isSummary =
                (info?.["summary"] as boolean) ?? false;

              const parentMatches = parentId === ocMsgId;

              if (role === "assistant" && ocMsgId) {
                if (
                  parentMatches ||
                  (compactionOccurred && !isSummary)
                ) {
                  allowedAssistantMsgIds.add(ocMsgId);
                  const pending = pendingParts[ocMsgId];
                  if (pending) {
                    delete pendingParts[ocMsgId];
                    pendingPartsTotal -= pending.length;
                    for (const { part, delta } of pending) {
                      for (const pe of handlePart(part, delta)) {
                        yield pe;
                      }
                    }
                  }
                }
              }
              // finish signal is informational only.
            } else if (
              msgSessionId &&
              trackedChildSessionIds.has(msgSessionId)
            ) {
              const ocMsgId = (info?.["id"] as string) ?? "";
              const role = (info?.["role"] as string) ?? "";
              if (role === "assistant" && ocMsgId) {
                allowedAssistantMsgIds.add(ocMsgId);
                const pending = pendingParts[ocMsgId];
                if (pending) {
                  delete pendingParts[ocMsgId];
                  pendingPartsTotal -= pending.length;
                  for (const { part, delta } of pending) {
                    for (const ev of handlePart(
                      part,
                      delta,
                      true,
                    )) {
                      yield ev;
                    }
                  }
                }
              }
            }
          }
          // ── message.part.updated ─────────────────────────────────
          else if (eventType === "message.part.updated") {
            const part = (props["part"] ?? {}) as Record<
              string,
              unknown
            >;
            const delta = props["delta"];
            const ocMsgId =
              (part["messageID"] as string | undefined) ?? "";
            const partSessionId =
              (part["sessionID"] as string | undefined) ?? "";

            // Remember active part kind for delta classification.
            const pt = part["type"] as string;
            const pid = part["id"] as string | undefined;
            if (pt) {
              currentPartType = pt;
              currentPartId = pid ?? "";
            }

            // Discover child sessions from task tool metadata.
            if (
              part["tool"] === "task" &&
              partSessionId === this.sessionId
            ) {
              const metadata = part["metadata"] as
                | Record<string, unknown>
                | undefined;
              const childSid = metadata?.["sessionId"] as
                | string
                | undefined;
              if (
                childSid &&
                !trackedChildSessionIds.has(childSid)
              ) {
                trackedChildSessionIds.add(childSid);
              }
            }

            if (ocMsgId && allowedAssistantMsgIds.has(ocMsgId)) {
              if (
                partSessionId &&
                trackedChildSessionIds.has(partSessionId)
              ) {
                for (const ev of handlePart(
                  part,
                  delta,
                  true,
                )) {
                  yield ev;
                }
              } else {
                for (const pe of handlePart(part, delta)) {
                  yield pe;
                }
              }
            } else if (ocMsgId) {
              bufferPart(ocMsgId, part, delta);
            }
          }
          // ── message.part.delta ───────────────────────────────────
          else if (eventType === "message.part.delta") {
            const delta = (props["delta"] as string) ?? "";
            if (!delta) continue;

            let wireType: "token" | "reasoning" | null = null;
            if (currentPartType === "text") {
              wireType = "token";
            } else if (currentPartType === "reasoning") {
              wireType = "reasoning";
            }

            if (wireType) {
              const key = `${wireType}:${currentPartId || "anon"}`;
              cumulativeText[key] =
                (cumulativeText[key] ?? "") + delta;
              const nowMs = this.#now();
              if (
                nowMs - lastTokenEmitMs >= TOKEN_DELTA_THROTTLE_MS
              ) {
                yield {
                  kind: wireType,
                  messageId,
                  seq: seqState.value++,
                  payload: { content: cumulativeText[key] },
                };
                lastTokenEmitMs = nowMs;
              }
            }
          }
          // ── session.idle ─────────────────────────────────────────
          else if (eventType === "session.idle") {
            const idleSid = props["sessionID"] as string | undefined;
            if (idleSid === this.sessionId) {
              yield* this._fetchFinalState(
                messageId,
                ocMsgId,
                cumulativeText,
                allowedAssistantMsgIds,
                compactionOccurred,
                ac.signal,
                seqState,
              );
              yield {
                kind: "execution_complete",
                messageId,
                seq: seqState.value++,
                payload: {},
              };
              return;
            }
          }
          // ── session.status (idle) ────────────────────────────────
          else if (eventType === "session.status") {
            const statusSid =
              props["sessionID"] as string | undefined;
            const status = props["status"] as
              | Record<string, unknown>
              | undefined;
            if (
              statusSid === this.sessionId &&
              status?.["type"] === "idle"
            ) {
              yield* this._fetchFinalState(
                messageId,
                ocMsgId,
                cumulativeText,
                allowedAssistantMsgIds,
                compactionOccurred,
                ac.signal,
                seqState,
              );
              yield {
                kind: "execution_complete",
                messageId,
                seq: seqState.value++,
                payload: {},
              };
              return;
            }
          }
          // ── session.error ────────────────────────────────────────
          else if (eventType === "session.error") {
            const errorSid =
              props["sessionID"] as string | undefined;
            if (errorSid === this.sessionId) {
              const errorMsg =
                extractErrorMessage(props["error"]) ??
                "Unknown error";
              yield {
                kind: "error",
                messageId,
                seq: seqState.value++,
                payload: { error: errorMsg },
              };
              return;
            }
            if (
              errorSid &&
              trackedChildSessionIds.has(errorSid)
            ) {
              const errorMsg =
                extractErrorMessage(props["error"]) ??
                "Sub-task error";
              yield {
                kind: "error",
                messageId,
                seq: seqState.value++,
                payload: { error: errorMsg, isSubtask: true },
              };
            }
          }
          // ── session.compacted ────────────────────────────────────
          else if (eventType === "session.compacted") {
            const compactedSid =
              props["sessionID"] as string | undefined;
            if (compactedSid === this.sessionId) {
              compactionOccurred = true;
            }
          }
        }
      }
    } catch (e: unknown) {
      if (
        e instanceof Error && e.name === "AbortError"
      ) {
        // Normal stop requested — no error event.
        return;
      }
      const errMessage =
        e instanceof Error ? e.message : String(e);
      yield {
        kind: "error",
        messageId,
        seq: 0,
        payload: { error: errMessage },
      };
      return;
    } finally {
      if (this.abortController === ac) {
        this.abortController = null;
      }
      ac.abort();
    }
  }

  // ─── stop ─────────────────────────────────────────────────────────────

  async stop(reason: string): Promise<void> {
    // Interrupt any in-flight fetch.
    this.abortController?.abort();

    // Best-effort: tell OpenCode to abort the current generation.
    if (!this.sessionId) return;
    try {
      await fetch(
        `${this.baseUrl}/session/${this.sessionId}/abort`,
        {
          method: "POST",
          signal: AbortSignal.timeout(OPENCODE_REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      // Best-effort.
    }
  }

  // ─── status ───────────────────────────────────────────────────────────

  async status(): Promise<{ healthy: boolean; detail?: string }> {
    if (!this.sessionId) {
      return {
        healthy: false,
        detail: "No session — call startSession first",
      };
    }
    try {
      const resp = await fetch(
        `${this.baseUrl}${SESSION_PATH}/${this.sessionId}`,
        {
          signal: AbortSignal.timeout(OPENCODE_REQUEST_TIMEOUT_MS),
        },
      );
      if (resp.ok) {
        return { healthy: true, detail: "session_active" };
      }
      return {
        healthy: false,
        detail: `session check returned ${resp.status}`,
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      return { healthy: false, detail: msg };
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────

  private _deriveProvider(model: string | null): string {
    if (!model) return "unknown";
    const idx = model.indexOf("/");
    return idx >= 0 ? model.slice(0, idx) : "unknown";
  }

  private _buildPromptBody(
    content: string,
    model: string | null,
    opencodeMessageId: string,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      parts: [{ type: "text", text: content }],
    };

    body["messageID"] = opencodeMessageId;

    if (model) {
      const providerId = this._deriveProvider(model);
      const modelId = model.includes("/")
        ? model.slice(model.indexOf("/") + 1)
        : model;
      body["model"] = { providerID: providerId, modelID: modelId };
    }

    return body;
  }

  /**
   * Fetch the final message state from OpenCode after session idle.
   * Reconciles any text / reasoning parts that may have been truncated by
   * the delta throttle, emitting updated AgentEvents when the authoritative
   * part text is longer than what was already streamed.
   */
  private async *_fetchFinalState(
    messageId: string,
    opencodeMessageId: string,
    cumulativeText: Record<string, string>,
    trackedMsgIds: Set<string>,
    compactionOccurred: boolean,
    signal: AbortSignal,
    seqState: { value: number },
  ): AsyncGenerator<AgentEvent> {
    try {
      const resp = await fetch(
        `${this.baseUrl}/session/${this.sessionId}/message`,
        { signal },
      );
      if (!resp.ok) return;

      const messages = (await resp.json()) as ReadonlyArray<{
        info?: Record<string, unknown>;
        parts?: ReadonlyArray<Record<string, unknown>>;
      }>;

      for (const msg of messages) {
        const info = msg["info"];
        const role = info?.["role"] as string | undefined;
        if (role !== "assistant") continue;

        const msgId = info?.["id"] as string | undefined;
        const parentId = info?.["parentID"] as string | undefined;
        const isSummary = (info?.["summary"] as boolean) ?? false;

        const parentMatches = parentId === opencodeMessageId;
        const inTracked = msgId ? trackedMsgIds.has(msgId) : false;
        const shouldAccept =
          parentMatches ||
          inTracked ||
          (compactionOccurred && !isSummary);
        if (!shouldAccept) continue;

        const parts = msg["parts"] ?? [];
        for (const part of parts) {
          const partType = part["type"] as string;
          const partId = (part["id"] as string) ?? "";

          if (partType === "text") {
            const text = (part["text"] as string) ?? "";
            const prev = cumulativeText[partId] ?? "";
            if (text.length > prev.length) {
              cumulativeText[partId] = text;
              yield {
                kind: "token",
                messageId,
                seq: seqState.value++,
                payload: { content: text },
              };
            }
          } else if (partType === "reasoning") {
            const text = (part["text"] as string) ?? "";
            const key = `reasoning:${partId}`;
            const prev = cumulativeText[key] ?? "";
            if (text.length > prev.length) {
              cumulativeText[key] = text;
              yield {
                kind: "reasoning",
                messageId,
                seq: seqState.value++,
                payload: { content: text },
              };
            }
          }
        }
      }
    } catch {
      // Best-effort — the streamed events are already sufficient.
    }
  }
}
