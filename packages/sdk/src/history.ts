// Reconstruction helpers for persisted session history. A re-entered session
// has no live socket, so its prior turns are rebuilt from the DO's persisted
// event log (GET /api/sessions/:id/messages/:messageId/events). Each event row
// carries the same `SandboxEventData` payload that was broadcast live; this
// module maps a row into the typed `StreamEvent` an assistant-ui adapter folds
// into content parts — the exact mapping `runPromptCore` applies to the live
// socket (see streaming-core.ts), minus the WS/delta bookkeeping.

import type { EventRow, SandboxEventData, StreamEvent } from "./types.js";

function pickText(data: SandboxEventData): string {
  if (typeof data.content === "string") return data.content;
  if (typeof data.text === "string") return data.text;
  return "";
}

/**
 * Map a persisted event row into the typed StreamEvent the assistant adapter
 * renders, or `null` for rows that carry no renderable content (step
 * boundaries, queue/lifecycle markers, the inbound `user_message` echo,
 * execution_complete, errors handled elsewhere).
 *
 * Persisted `token`/`reasoning` rows carry the FULL accumulated text snapshot
 * in `content`/`text` (the same value `runPromptCore` treats as `accumulated`),
 * so a fold whose last writer wins on `accumulated` reproduces the final
 * rendered text without per-delta state. `delta` is set to the snapshot too;
 * the part fold ignores it.
 */
export function eventRowToStreamEvent(row: EventRow): StreamEvent | null {
  const data = row.data;
  if (!data) return null;
  const messageId = typeof data.messageId === "string" ? data.messageId : "";

  switch (data.type) {
    case "token": {
      const text = pickText(data);
      if (!text) return null;
      return { type: "token", delta: text, accumulated: text, messageId };
    }
    case "reasoning": {
      const text = pickText(data);
      if (!text) return null;
      return { type: "reasoning", delta: text, accumulated: text, messageId };
    }
    case "tool_call":
      return {
        type: "tool_call",
        callId: typeof data.callId === "string" ? data.callId : "",
        tool: typeof data.tool === "string" ? data.tool : "",
        args: data.args,
        status: typeof data.status === "string" ? data.status : "",
        output:
          typeof data.output === "string" && data.output.length > 0
            ? data.output
            : undefined,
        messageId,
      };
    default:
      return null;
  }
}

/** Map a message's persisted event log into the renderable StreamEvent stream. */
export function eventRowsToStreamEvents(rows: readonly EventRow[]): StreamEvent[] {
  const out: StreamEvent[] = [];
  for (const row of rows) {
    const ev = eventRowToStreamEvent(row);
    if (ev) out.push(ev);
  }
  return out;
}
