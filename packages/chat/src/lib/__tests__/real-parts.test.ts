import { describe, it, expect } from "vitest";
import { adapterPartsToNative } from "../chat-runtime-store.js";

// The real-mode adapter (shared with the CLI) emits `agentctl-tool` content
// parts. assistant-ui's <MessagePrimitive.Parts> only renders native part
// types, so the chat must translate them to native `tool-call` parts (routed by
// the tool registry / ToolFallback → ToolCard). These tests lock in that
// translation — without it, real-mode tool calls silently fail to render even
// though the agent executed them.
describe("adapterPartsToNative", () => {
  it("translates an agentctl-tool part into a native tool-call part", () => {
    const out = adapterPartsToNative([
      {
        type: "agentctl-tool",
        toolCallId: "call_1",
        toolName: "bash",
        argsText: JSON.stringify({ command: "echo hi" }),
        result: "hi\n",
        status: "completed",
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      type: "tool-call",
      toolCallId: "call_1",
      toolName: "bash",
      args: { command: "echo hi" },
      argsText: JSON.stringify({ command: "echo hi" }),
      result: "hi\n",
    });
  });

  it("passes text and reasoning parts through unchanged", () => {
    const parts = [
      { type: "reasoning", text: "thinking" },
      { type: "text", text: "done" },
    ];
    expect(adapterPartsToNative(parts)).toEqual(parts);
  });

  it("omits result when the tool produced no output", () => {
    const out = adapterPartsToNative([
      { type: "agentctl-tool", toolCallId: "c", toolName: "read", argsText: "{}", result: "" },
    ]);
    expect(out[0]).not.toHaveProperty("result");
    expect(out[0].type).toBe("tool-call");
  });

  it("falls back to empty args (preserving argsText) on malformed JSON", () => {
    const out = adapterPartsToNative([
      { type: "agentctl-tool", toolCallId: "c", toolName: "bash", argsText: "{not json" },
    ]);
    expect(out[0].args).toEqual({});
    expect(out[0].argsText).toBe("{not json");
  });

  it("returns an empty array for non-array input", () => {
    expect(adapterPartsToNative(undefined)).toEqual([]);
    expect(adapterPartsToNative(null)).toEqual([]);
    expect(adapterPartsToNative("nope")).toEqual([]);
  });
});
