import { describe, it, expect } from "vitest";
import {
  eventRowToStreamEvent,
  eventRowsToStreamEvents,
} from "../src/history.js";
import type { EventRow, SandboxEventData, StreamEvent } from "../src/types.js";

/** Build an EventRow with defaults so each test only spells out what matters. */
function row(
  data: SandboxEventData | null,
  overrides: Partial<EventRow> = {},
): EventRow {
  return {
    id: overrides.id ?? "ev_1",
    type: overrides.type ?? data?.type ?? "unknown",
    data,
    created_at: overrides.created_at ?? 0,
  };
}

/**
 * Narrowing helpers — the function returns `StreamEvent | null`, a tagged
 * union, so these verify the runtime shape (and let the compiler type the
 * fields) rather than asserting the shape with a cast.
 */
function requireToken(ev: StreamEvent | null) {
  if (ev && ev.type === "token") return ev;
  throw new Error(`expected token event, got ${ev === null ? "null" : ev.type}`);
}
function requireReasoning(ev: StreamEvent | null) {
  if (ev && ev.type === "reasoning") return ev;
  throw new Error(
    `expected reasoning event, got ${ev === null ? "null" : ev.type}`,
  );
}
function requireToolCall(ev: StreamEvent | null) {
  if (ev && ev.type === "tool_call") return ev;
  throw new Error(
    `expected tool_call event, got ${ev === null ? "null" : ev.type}`,
  );
}

describe("eventRowToStreamEvent — token", () => {
  it("maps a token row carrying content into a token event", () => {
    const ev = requireToken(
      eventRowToStreamEvent(
        row({ type: "token", messageId: "m1", content: "hello" }),
      ),
    );
    expect(ev).toEqual({
      type: "token",
      delta: "hello",
      accumulated: "hello",
      messageId: "m1",
    });
  });

  it("falls back to `text` when `content` is absent", () => {
    const ev = requireToken(
      eventRowToStreamEvent(
        row({ type: "token", messageId: "m1", text: "world" }),
      ),
    );
    expect(ev.delta).toBe("world");
  });

  it("prefers `content` over `text` when both are present", () => {
    const ev = requireToken(
      eventRowToStreamEvent(
        row({ type: "token", content: "content-wins", text: "text-loses" }),
      ),
    );
    expect(ev.delta).toBe("content-wins");
  });

  it("drops a token row whose content is empty", () => {
    expect(eventRowToStreamEvent(row({ type: "token", content: "" }))).toBeNull();
  });

  it("drops a token row with neither content nor text", () => {
    expect(eventRowToStreamEvent(row({ type: "token" }))).toBeNull();
  });

  it("coerces a missing/non-string messageId to empty string", () => {
    const ev = requireToken(
      eventRowToStreamEvent(
        row({ type: "token", content: "x", messageId: 42 }),
      ),
    );
    expect(ev.messageId).toBe("");
  });
});

describe("eventRowToStreamEvent — reasoning", () => {
  it("maps a reasoning row carrying text into a reasoning event", () => {
    const ev = requireReasoning(
      eventRowToStreamEvent(
        row({ type: "reasoning", messageId: "mr", text: "thinking" }),
      ),
    );
    expect(ev).toEqual({
      type: "reasoning",
      delta: "thinking",
      accumulated: "thinking",
      messageId: "mr",
    });
  });

  it("drops a reasoning row with no renderable text", () => {
    expect(eventRowToStreamEvent(row({ type: "reasoning" }))).toBeNull();
  });
});

describe("eventRowToStreamEvent — tool_call", () => {
  it("maps a fully-populated tool_call row", () => {
    const ev = requireToolCall(
      eventRowToStreamEvent(
        row({
          type: "tool_call",
          messageId: "m2",
          callId: "c1",
          tool: "shell",
          args: { cmd: "ls" },
          status: "completed",
          output: "done",
        }),
      ),
    );
    expect(ev).toEqual({
      type: "tool_call",
      callId: "c1",
      tool: "shell",
      args: { cmd: "ls" },
      status: "completed",
      output: "done",
      messageId: "m2",
    });
  });

  it("keeps a non-empty output string but drops an empty one to undefined", () => {
    const kept = requireToolCall(
      eventRowToStreamEvent(row({ type: "tool_call", tool: "t", output: "ok" })),
    );
    expect(kept.output).toBe("ok");

    const dropped = requireToolCall(
      eventRowToStreamEvent(
        row({ type: "tool_call", tool: "t", output: "" }),
      ),
    );
    expect(dropped.output).toBeUndefined();
  });

  it("defaults missing scalar fields to empty strings and passes args through", () => {
    const ev = requireToolCall(
      eventRowToStreamEvent(row({ type: "tool_call", args: ["a", "b"] })),
    );
    expect(ev.callId).toBe("");
    expect(ev.tool).toBe("");
    expect(ev.status).toBe("");
    expect(ev.messageId).toBe("");
    expect(ev.args).toEqual(["a", "b"]);
    expect(ev.output).toBeUndefined();
  });
});

describe("eventRowToStreamEvent — passthrough / null cases", () => {
  it("returns null when data is null", () => {
    expect(eventRowToStreamEvent(row(null))).toBeNull();
  });

  it.each(["step_start", "step_finish", "error", "done", "user_message"])(
    "returns null for non-renderable bridge types (%s)",
    (type) => {
      expect(eventRowToStreamEvent(row({ type }))).toBeNull();
    },
  );

  it("returns null for an unrecognized type even with content", () => {
    expect(
      eventRowToStreamEvent(row({ type: "mystery", content: "x" })),
    ).toBeNull();
  });
});

describe("eventRowsToStreamEvents", () => {
  it("filters nulls and preserves order of the renderable rows", () => {
    const rows: EventRow[] = [
      row({ type: "token", content: "a" }),
      row({ type: "step_start" }), // null
      row({ type: "token", content: "b" }),
      row({ type: "tool_call", tool: "t" }),
      row(null), // null
      row({ type: "reasoning", text: "r" }),
    ];
    const out = eventRowsToStreamEvents(rows);
    expect(out.map((e) => e.type)).toEqual([
      "token",
      "token",
      "tool_call",
      "reasoning",
    ]);
  });

  it("returns an empty array for empty input", () => {
    expect(eventRowsToStreamEvents([])).toEqual([]);
  });

  it("returns an empty array when every row is non-renderable", () => {
    expect(
      eventRowsToStreamEvents([row(null), row({ type: "step_finish" })]),
    ).toEqual([]);
  });

  it("does not mutate the input array", () => {
    const rows: EventRow[] = [row({ type: "token", content: "a" })];
    const snapshot = [...rows];
    eventRowsToStreamEvents(rows);
    expect(rows).toEqual(snapshot);
  });
});
