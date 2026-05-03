import { describe, expect, it } from "vitest";
import {
  fallbackRenderer,
  renderers,
  type ToolCallPart,
} from "../src/ToolCard.js";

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

describe("tool renderers · summary lines", () => {
  it("read shows basename + line/byte count when result is present", () => {
    const tc = makeTc({
      toolName: "read",
      argsText: JSON.stringify({ filePath: "/workspace/Hello-World/README.md" }),
      result: "line one\nline two\nline three\n",
    });
    const { summary } = renderers.read(tc, JSON.parse(tc.argsText!));
    expect(summary).toContain("read README.md");
    // 4 lines (including the trailing empty after \n) + char count
    expect(summary).toMatch(/\d+L · \d+B/);
  });

  it("read drops size suffix while running (no result yet)", () => {
    const tc = makeTc({
      toolName: "read",
      argsText: JSON.stringify({ filePath: "/workspace/foo.txt" }),
    });
    const { summary } = renderers.read(tc, JSON.parse(tc.argsText!));
    expect(summary).toBe("read foo.txt");
  });

  it("edit reports a counts-only diff summary", () => {
    const args = {
      filePath: "/workspace/foo.ts",
      oldString: "const a = 1;\nconst b = 2;",
      newString: "const a = 42;",
    };
    const tc = makeTc({ toolName: "edit", argsText: JSON.stringify(args) });
    const { summary } = renderers.edit(tc, args);
    expect(summary).toContain("edit foo.ts");
    expect(summary).toMatch(/−2 \+1/); // 2 old lines removed, 1 new line added
  });

  it("bash collapses whitespace and truncates long commands", () => {
    const args = { command: "find . -name '*.ts' | xargs wc -l   |  sort -n  | tail" };
    const tc = makeTc({ toolName: "bash", argsText: JSON.stringify(args) });
    const { summary } = renderers.bash(tc, args);
    expect(summary.startsWith("bash  ")).toBe(true);
    expect(summary).toContain("find . -name");
  });

  it("grep reports match count once result lands", () => {
    const args = { pattern: "TODO", path: "src/" };
    const tc = makeTc({
      toolName: "grep",
      argsText: JSON.stringify(args),
      result: "src/a.ts:12:TODO fix\nsrc/b.ts:34:TODO refactor\nsrc/c.ts:1:TODO\n",
    });
    const { summary } = renderers.grep(tc, args);
    expect(summary).toContain("grep TODO");
    expect(summary).toContain("3 matches");
  });

  it("webfetch shows url + payload size", () => {
    const args = { url: "https://example.com/api/long-resource" };
    const tc = makeTc({
      toolName: "webfetch",
      argsText: JSON.stringify(args),
      result: "x".repeat(4321),
    });
    const { summary } = renderers.webfetch(tc, args);
    expect(summary).toContain("webfetch https://example.com");
    expect(summary).toContain("4321B");
  });

  it("fallback renders an unknown tool with truncated args", () => {
    const tc = makeTc({
      toolName: "weirdtool",
      argsText: JSON.stringify({ x: 1, y: "a".repeat(200) }),
    });
    const { summary } = fallbackRenderer(tc, JSON.parse(tc.argsText!));
    expect(summary.startsWith("weirdtool")).toBe(true);
    expect(summary.length).toBeLessThan(120); // stays one-line
  });

  it("read has a `detail` block when result is present and none while running", () => {
    const argsRunning = { filePath: "/workspace/foo.txt" };
    const tcRunning = makeTc({
      toolName: "read",
      argsText: JSON.stringify(argsRunning),
    });
    expect(renderers.read(tcRunning, argsRunning).detail).toBeFalsy();

    const tcDone = makeTc({
      toolName: "read",
      argsText: JSON.stringify(argsRunning),
      result: "hi\n",
    });
    expect(renderers.read(tcDone, argsRunning).detail).toBeTruthy();
  });
});
