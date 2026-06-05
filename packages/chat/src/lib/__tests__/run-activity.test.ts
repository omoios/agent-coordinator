import { describe, it, expect } from "vitest";
import type { MessageHistory, MessageRow } from "@agent-coordinator/sdk";
import { deriveRunActivity } from "../run-activity.js";

function msg(id: string, content: string): MessageRow {
  return {
    id,
    author_id: "user",
    content,
    status: "completed",
    started_at: null,
    error_message: null,
    created_at: 1000,
  };
}

// One real turn: the agent streamed a summary, edited a file (old→new), wrote a
// new test file, then a second turn whose agent persisted no events (no-op).
function sampleHistory(): MessageHistory[] {
  return [
    {
      message: msg("m1", "fix the checkout expiry"),
      events: [
        {
          id: "e1",
          type: "token",
          data: { type: "token", messageId: "m1", content: "Looking into it" },
          created_at: 1001,
        },
        {
          id: "e2",
          type: "token",
          data: {
            type: "token",
            messageId: "m1",
            content: "Fixed: expiry was in seconds, now scaled to ms.",
          },
          created_at: 1002,
        },
        {
          id: "e3",
          type: "tool_call",
          data: {
            type: "tool_call",
            messageId: "m1",
            callId: "c1",
            tool: "edit",
            args: {
              filePath: "src/checkout/session.ts",
              oldString: "expiresIn: 3600",
              newString: "expiresIn: 3600 * 1000",
            },
            status: "completed",
            output: "",
          },
          created_at: 1003,
        },
        {
          id: "e4",
          type: "tool_call",
          data: {
            type: "tool_call",
            messageId: "m1",
            callId: "c2",
            tool: "write",
            args: {
              filePath: "src/checkout/session.test.ts",
              content: "test('expiry', () => {})",
            },
            status: "completed",
            output: "",
          },
          created_at: 1004,
        },
      ],
    },
    {
      message: msg("m2", "thanks"),
      events: [],
    },
  ];
}

describe("deriveRunActivity", () => {
  it("derives the agent's final summary from the last token snapshot", () => {
    const activity = deriveRunActivity(sampleHistory());
    expect(activity.summary).toBe(
      "Fixed: expiry was in seconds, now scaled to ms.",
    );
  });

  it("derives the two file actions with paths from tool_call events", () => {
    const { actions } = deriveRunActivity(sampleHistory());
    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({
      tool: "edit",
      file: "src/checkout/session.ts",
    });
    expect(actions[1]).toMatchObject({
      tool: "write",
      file: "src/checkout/session.test.ts",
    });
  });

  it("surfaces the actual edit content the tool call carried (old→new)", () => {
    const { actions } = deriveRunActivity(sampleHistory());
    expect(actions[0].removed).toBe("expiresIn: 3600");
    expect(actions[0].added).toBe("expiresIn: 3600 * 1000");
    // write tool carries content, not old/new
    expect(actions[1].content).toBe("test('expiry', () => {})");
  });

  it("lists distinct changed files from file-editing tools only", () => {
    const { changedFiles } = deriveRunActivity(sampleHistory());
    expect(changedFiles).toEqual([
      "src/checkout/session.ts",
      "src/checkout/session.test.ts",
    ]);
  });

  it("the no-event turn contributes nothing (honest partial)", () => {
    // Only m1 produced activity; m2 (empty events) adds no actions/files.
    const { actions, changedFiles } = deriveRunActivity(sampleHistory());
    expect(actions).toHaveLength(2);
    expect(changedFiles).toHaveLength(2);
  });

  it("yields honest-empty for a run with no derivable activity", () => {
    const empty = deriveRunActivity([
      { message: msg("m1", "hi"), events: [] },
    ]);
    expect(empty.summary).toBeUndefined();
    expect(empty.actions).toEqual([]);
    expect(empty.changedFiles).toEqual([]);
  });

  it("collapses a re-persisted call (pending → completed) to one action", () => {
    const history: MessageHistory[] = [
      {
        message: msg("m1", "go"),
        events: [
          {
            id: "e1",
            type: "tool_call",
            data: {
              type: "tool_call",
              messageId: "m1",
              callId: "c1",
              tool: "edit",
              args: { filePath: "src/a.ts" },
              status: "pending",
            },
            created_at: 1,
          },
          {
            id: "e2",
            type: "tool_call",
            data: {
              type: "tool_call",
              messageId: "m1",
              callId: "c1",
              tool: "edit",
              args: {
                filePath: "src/a.ts",
                oldString: "x",
                newString: "y",
              },
              status: "completed",
            },
            created_at: 2,
          },
        ],
      },
    ];
    const { actions, changedFiles } = deriveRunActivity(history);
    expect(actions).toHaveLength(1);
    expect(actions[0].removed).toBe("x");
    expect(actions[0].added).toBe("y");
    expect(changedFiles).toEqual(["src/a.ts"]);
  });

  it("counts a non-file tool (bash) as an action but not a changed file", () => {
    const history: MessageHistory[] = [
      {
        message: msg("m1", "run tests"),
        events: [
          {
            id: "e1",
            type: "tool_call",
            data: {
              type: "tool_call",
              messageId: "m1",
              callId: "c1",
              tool: "bash",
              args: { command: "npm test" },
              status: "completed",
              output: "ok",
            },
            created_at: 1,
          },
        ],
      },
    ];
    const { actions, changedFiles } = deriveRunActivity(history);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ tool: "bash" });
    expect(actions[0].file).toBeUndefined();
    expect(changedFiles).toEqual([]);
  });
});
