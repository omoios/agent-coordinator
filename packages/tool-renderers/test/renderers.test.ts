import { describe, expect, it } from "vitest";
import {
  fallbackRenderer,
  renderers,
  safeParse,
  splitDiffLines,
  statusVisual,
  type ToolCallPart,
} from "../src/index.js";

function makeTc(overrides: Partial<ToolCallPart> = {}): ToolCallPart {
  return {
    type: "agentctl-tool",
    toolCallId: "call_test",
    toolName: overrides.toolName ?? "read",
    argsText: overrides.argsText,
    result: overrides.result,
    status: overrides.status,
    ...overrides,
  };
}

describe("safeParse", () => {
  it("returns {} for undefined / empty / invalid JSON", () => {
    expect(safeParse(undefined)).toEqual({});
    expect(safeParse("")).toEqual({});
    expect(safeParse("{not json")).toEqual({});
  });

  it("returns {} for non-object JSON primitives and null", () => {
    expect(safeParse("42")).toEqual({});
    expect(safeParse('"a string"')).toEqual({});
    expect(safeParse("null")).toEqual({});
  });

  it("parses object JSON into a record", () => {
    expect(safeParse('{"a":1,"b":"x"}')).toEqual({ a: 1, b: "x" });
  });
});

describe("read renderer", () => {
  it("shows basename + line/byte count when result is present", () => {
    const args = { filePath: "/workspace/Hello-World/README.md" };
    const tc = makeTc({ toolName: "read", result: "line one\nline two\nline three\n" });
    const { summary, detail } = renderers.read(tc, args);
    expect(summary).toContain("read README.md");
    // 3 lines (trailing newline does not inflate to 4) + char count.
    expect(summary).toContain("3L · ");
    expect(detail).toEqual({ kind: "content", text: "line one\nline two\nline three\n" });
  });

  it("drops the size suffix and detail while running", () => {
    const args = { path: "/workspace/foo.txt" };
    const tc = makeTc({ toolName: "read" });
    const { summary, detail } = renderers.read(tc, args);
    expect(summary).toBe("read foo.txt");
    expect(detail).toBeNull();
  });

  it("falls back to the raw path when no separator is present", () => {
    const args = { file: "scratch" };
    const { summary } = renderers.read(makeTc({ toolName: "read" }), args);
    expect(summary).toBe("read scratch");
  });
});

describe("write renderer", () => {
  it("reports added line count from content", () => {
    const args = { filePath: "/workspace/new.ts", content: "a\nb\nc\n" };
    const { summary, detail } = renderers.write(makeTc({ toolName: "write" }), args);
    expect(summary).toContain("write new.ts");
    expect(summary).toContain("+3L");
    expect(detail).toEqual({ kind: "content", text: "a\nb\nc\n" });
  });

  it("omits the +NL suffix and detail when content is empty", () => {
    const args = { filePath: "/workspace/empty.ts" };
    const { summary, detail } = renderers.write(makeTc({ toolName: "write" }), args);
    expect(summary).toBe("write empty.ts");
    expect(detail).toBeNull();
  });
});

describe("edit renderer", () => {
  it("reports a counts-only diff summary and a diff detail", () => {
    const args = {
      filePath: "/workspace/foo.ts",
      oldString: "const a = 1;\nconst b = 2;",
      newString: "const a = 42;",
    };
    const { summary, detail } = renderers.edit(makeTc({ toolName: "edit" }), args);
    expect(summary).toContain("edit foo.ts");
    expect(summary).toContain("−2 +1");
    expect(detail).toEqual({
      kind: "diff",
      oldStr: "const a = 1;\nconst b = 2;",
      newStr: "const a = 42;",
    });
  });

  it("supports snake_case arg aliases", () => {
    const args = { path: "x.ts", old_string: "a", new_string: "b\nc" };
    const { summary } = renderers.edit(makeTc({ toolName: "edit" }), args);
    expect(summary).toContain("−1 +2");
  });

  it("returns no detail when both strings are empty", () => {
    const { detail } = renderers.edit(makeTc({ toolName: "edit" }), { path: "x.ts" });
    expect(detail).toBeNull();
  });
});

describe("bash renderer", () => {
  it("collapses whitespace and truncates long commands", () => {
    const args = { command: "find . -name '*.ts' | xargs wc -l   |  sort -n  | tail" };
    const { summary } = renderers.bash(makeTc({ toolName: "bash" }), args);
    expect(summary.startsWith("bash  ")).toBe(true);
    expect(summary).toContain("find . -name");
    expect(summary).not.toContain("   ");
  });

  it("truncates to a single line with an ellipsis", () => {
    const args = { command: "x".repeat(200) };
    const { summary } = renderers.bash(makeTc({ toolName: "bash" }), args);
    expect(summary.length).toBeLessThan(100);
    expect(summary).toContain("…");
  });
});

describe("grep renderer", () => {
  it("reports match count once a result lands", () => {
    const args = { pattern: "TODO", path: "src/app.ts" };
    const tc = makeTc({
      toolName: "grep",
      result: "src/a.ts:12:TODO\nsrc/b.ts:34:TODO\n\n",
    });
    const { summary } = renderers.grep(tc, args);
    expect(summary).toContain("grep TODO");
    expect(summary).toContain("in app.ts");
    expect(summary).toContain("2 matches");
  });

  it("omits match count while running", () => {
    const { summary } = renderers.grep(makeTc({ toolName: "grep" }), { pattern: "x" });
    expect(summary).toBe("grep x");
  });
});

describe("glob renderer", () => {
  it("counts matched files", () => {
    const tc = makeTc({ toolName: "glob", result: "a.ts\nb.ts\n" });
    const { summary } = renderers.glob(tc, { pattern: "**/*.ts" });
    expect(summary).toContain("glob **/*.ts");
    expect(summary).toContain("2 files");
  });
});

describe("list renderer", () => {
  it("counts entries and shows the basename", () => {
    const tc = makeTc({ toolName: "list", result: "one\ntwo\nthree" });
    const { summary } = renderers.list(tc, { path: "/workspace/src" });
    expect(summary).toContain("list src");
    expect(summary).toContain("3 entries");
  });

  it("defaults to '.' when no path is given", () => {
    const { summary } = renderers.list(makeTc({ toolName: "list" }), {});
    expect(summary).toBe("list .");
  });
});

describe("webfetch renderer", () => {
  it("shows url + payload size", () => {
    const args = { url: "https://example.com/api/long-resource" };
    const tc = makeTc({ toolName: "webfetch", result: "x".repeat(4321) });
    const { summary } = renderers.webfetch(tc, args);
    expect(summary).toContain("webfetch https://example.com");
    expect(summary).toContain("4321B");
  });
});

describe("websearch renderer", () => {
  it("shows the truncated query", () => {
    const { summary } = renderers.websearch(makeTc({ toolName: "websearch" }), {
      query: "best practices for durable objects",
    });
    expect(summary).toContain("websearch best practices");
  });
});

describe("task renderer", () => {
  it("uses description or prompt", () => {
    expect(renderers.task(makeTc({ toolName: "task" }), { description: "audit gaps" }).summary).toContain(
      "task  audit gaps",
    );
    expect(renderers.task(makeTc({ toolName: "task" }), { prompt: "fix bug" }).summary).toContain(
      "task  fix bug",
    );
  });
});

describe("newly-added renderers (handle, dispatch, notify, plan, think)", () => {
  it("handle summarizes its target instead of falling through", () => {
    const { summary } = renderers.handle(makeTc({ toolName: "handle" }), { target: "queue-job" });
    expect(summary).toBe("handle  queue-job");
  });

  it("dispatch summarizes the agent/target", () => {
    const { summary } = renderers.dispatch(makeTc({ toolName: "dispatch" }), { agent: "reviewer" });
    expect(summary).toBe("dispatch  reviewer");
  });

  it("notify shows the message and surfaces it as detail", () => {
    const { summary, detail } = renderers.notify(makeTc({ toolName: "notify" }), {
      message: "build finished",
    });
    expect(summary).toBe("notify  build finished");
    expect(detail).toEqual({ kind: "content", text: "build finished" });
  });

  it("notify has no detail when there is no message", () => {
    const { detail } = renderers.notify(makeTc({ toolName: "notify" }), {});
    expect(detail).toBeNull();
  });

  it("plan reports a line count and surfaces the plan body", () => {
    const args = { plan: "step one\nstep two\nstep three\n" };
    const { summary, detail } = renderers.plan(makeTc({ toolName: "plan" }), args);
    expect(summary).toBe("plan  3L");
    expect(detail).toEqual({ kind: "content", text: "step one\nstep two\nstep three\n" });
  });

  it("plan has no line count or detail when empty", () => {
    const { summary, detail } = renderers.plan(makeTc({ toolName: "plan" }), {});
    expect(summary).toBe("plan");
    expect(detail).toBeNull();
  });

  it("think shows the thought", () => {
    const { summary, detail } = renderers.think(makeTc({ toolName: "think" }), {
      thought: "we should batch the writes",
    });
    expect(summary).toBe("think  we should batch the writes");
    expect(detail).toEqual({ kind: "content", text: "we should batch the writes" });
  });

  it("the new tool names are no longer routed to the fallback", () => {
    for (const name of ["handle", "dispatch", "notify", "plan", "think"]) {
      expect(typeof renderers[name]).toBe("function");
    }
  });
});

describe("fallbackRenderer", () => {
  it("renders an unknown tool with truncated args from the args record", () => {
    const tc = makeTc({ toolName: "weirdtool" });
    const { summary } = fallbackRenderer(tc, { x: 1, y: "a".repeat(200) });
    expect(summary.startsWith("weirdtool")).toBe(true);
    expect(summary.length).toBeLessThan(120);
  });

  it("falls back to argsText when the args record is empty", () => {
    const tc = makeTc({ toolName: "weirdtool", argsText: "raw-args-blob" });
    const { summary } = fallbackRenderer(tc, {});
    expect(summary).toContain("raw-args-blob");
  });

  it("defaults the tool label to 'tool' when no name is set", () => {
    const tc = makeTc({ toolName: undefined });
    const { summary } = fallbackRenderer(tc, {});
    expect(summary).toBe("tool");
  });

  it("surfaces result as a content detail", () => {
    const tc = makeTc({ toolName: "weirdtool", result: "some output" });
    expect(fallbackRenderer(tc, {}).detail).toEqual({ kind: "content", text: "some output" });
  });
});

describe("lineCount via renderers (trailing-newline off-by-one fix)", () => {
  it("'a\\nb\\n' counts as 2 lines, not 3", () => {
    const { summary } = renderers.write(makeTc({ toolName: "write" }), {
      filePath: "x.ts",
      content: "a\nb\n",
    });
    expect(summary).toContain("+2L");
  });

  it("a file with no trailing newline counts every line", () => {
    const { summary } = renderers.write(makeTc({ toolName: "write" }), {
      filePath: "x.ts",
      content: "a\nb\nc",
    });
    expect(summary).toContain("+3L");
  });

  it("handles CRLF endings", () => {
    const { summary } = renderers.write(makeTc({ toolName: "write" }), {
      filePath: "x.ts",
      content: "a\r\nb\r\n",
    });
    expect(summary).toContain("+2L");
  });
});

describe("splitDiffLines (stable, collision-proof keys)", () => {
  it("produces unique keys even when old and new have equal line counts", () => {
    const lines = splitDiffLines("a\nb\nc", "x\ny\nz");
    const keys = lines.map((l) => l.key);
    expect(new Set(keys).size).toBe(keys.length); // all unique
  });

  it("namespaces keys by side", () => {
    const lines = splitDiffLines("old1\nold2", "new1");
    expect(lines).toEqual([
      { side: "old", text: "old1", key: "old:0" },
      { side: "old", text: "old2", key: "old:1" },
      { side: "new", text: "new1", key: "new:0" },
    ]);
  });

  it("returns no lines for empty inputs", () => {
    expect(splitDiffLines("", "")).toEqual([]);
  });

  it("emits the old block before the new block", () => {
    const lines = splitDiffLines("o", "n");
    expect(lines.map((l) => l.side)).toEqual(["old", "new"]);
  });
});

describe("statusVisual", () => {
  it("marks output-available / hasOutput as a green check", () => {
    expect(statusVisual("output-available", false)).toEqual({ glyph: "✓", color: "green" });
    expect(statusVisual(undefined, true)).toEqual({ glyph: "✓", color: "green" });
  });

  it("marks error / failed as a red cross", () => {
    expect(statusVisual("error", false)).toEqual({ glyph: "✗", color: "red" });
    expect(statusVisual("failed", false)).toEqual({ glyph: "✗", color: "red" });
  });

  it("marks input-streaming as a cyan ellipsis", () => {
    expect(statusVisual("input-streaming", false)).toEqual({ glyph: "…", color: "cyan" });
  });

  it("defaults to a yellow ellipsis for unknown status with no output", () => {
    expect(statusVisual(undefined, false)).toEqual({ glyph: "…", color: "yellow" });
    expect(statusVisual("pending", false)).toEqual({ glyph: "…", color: "yellow" });
  });
});
