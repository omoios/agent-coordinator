import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ToolCard } from "../ToolCard.js";

describe("ToolCard", () => {
  it("routes a `read` tool to the FileReadCard", () => {
    render(
      <ToolCard
        toolCallId="t1"
        toolName="read"
        argsText={JSON.stringify({ file_path: "src/app.ts" })}
        result={"line one\nline two"}
        status="complete"
      />,
    );
    // FileReadCard renders the file path.
    expect(screen.getByText(/src\/app\.ts/)).toBeInTheDocument();
  });

  it("routes an `edit` tool to the FileEditCard with computed line counts", () => {
    render(
      <ToolCard
        toolCallId="t2"
        toolName="edit"
        argsText={JSON.stringify({
          file_path: "src/app.ts",
          old_string: "old line",
          new_string: "new line\nsecond new line",
        })}
        status="complete"
      />,
    );
    expect(screen.getByText(/src\/app\.ts/)).toBeInTheDocument();
    // 2 added (non-empty), 1 removed — FileEditCard shows +N / -M counts.
    expect(screen.getByText(/\+2/)).toBeInTheDocument();
    expect(screen.getByText(/[-−]1/)).toBeInTheDocument();
  });

  it("renders a generic tool summary via the fallback renderer", () => {
    render(
      <ToolCard
        toolCallId="t3"
        toolName="customproc"
        argsText={JSON.stringify({ pattern: "x" })}
        result="ok"
        status="complete"
      />,
    );
    expect(screen.getByText(/customproc/)).toBeInTheDocument();
  });

  it("expands to reveal detail content when a result is present", () => {
    render(
      <ToolCard
        toolCallId="t4"
        toolName="customproc"
        argsText={JSON.stringify({})}
        result="hello world output"
        status="complete"
      />,
    );
    // Detail is hidden until expanded (generic ToolCard).
    expect(screen.queryByText("hello world output")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("hello world output")).toBeInTheDocument();
  });

  it("disables expansion when there is no detail/result", () => {
    render(
      <ToolCard
        toolCallId="t5"
        toolName="someUnknownTool"
        argsText={JSON.stringify({})}
        status="running"
      />,
    );
    const btn = screen.getByRole("button");
    expect(btn).toBeDisabled();
  });

  it("does not crash on empty/missing args (null-safe)", () => {
    render(<ToolCard toolCallId="t6" toolName="read" />);
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("renders a fallback summary for an unknown tool with args", () => {
    render(
      <ToolCard
        toolCallId="t7"
        toolName="customThing"
        argsText={JSON.stringify({ foo: "bar" })}
        status="complete"
      />,
    );
    expect(screen.getByText(/customThing/)).toBeInTheDocument();
  });

  it("uses the camelCase filePath arg for a read tool (not the raw JSON)", () => {
    render(
      <ToolCard
        toolCallId="t8"
        toolName="read"
        argsText={JSON.stringify({ filePath: "src/main.ts", limit: 12, offset: 0 })}
        result={"1: const a = 1;"}
        status="complete"
      />,
    );
    expect(screen.getByTitle("src/main.ts")).toBeInTheDocument();
    // The raw args JSON must NOT be used as the title.
    expect(screen.queryByText(/"filePath"/)).not.toBeInTheDocument();
  });

  it("builds a diff for an edit tool from camelCase oldString/newString", () => {
    render(
      <ToolCard
        toolCallId="t9"
        toolName="edit"
        argsText={JSON.stringify({
          filePath: "src/main.ts",
          oldString: "const a = 1;",
          newString: "const a = 2;\nconst b = 3;",
        })}
        status="complete"
      />,
    );
    expect(screen.getByTitle("src/main.ts")).toBeInTheDocument();
    expect(screen.getByText(/\+2/)).toBeInTheDocument();
    expect(screen.getByText(/[-−]1/)).toBeInTheDocument();
  });

  it("routes a bash tool to the TerminalCard", () => {
    render(
      <ToolCard
        toolCallId="b1"
        toolName="bash"
        argsText={JSON.stringify({ command: "pwd && ls -la", description: "list" })}
        result={"/workspace\nREADME"}
        status="complete"
      />,
    );
    expect(screen.getByText("pwd && ls -la")).toBeInTheDocument();
    expect(screen.getByText(/\/workspace/)).toBeInTheDocument();
  });

  it("routes a write tool to the FileCreateCard", () => {
    render(
      <ToolCard
        toolCallId="w1"
        toolName="write"
        argsText={JSON.stringify({ filePath: "src/new.ts", content: "x" })}
        result="Wrote file successfully."
        status="complete"
      />,
    );
    expect(screen.getByTitle("src/new.ts")).toBeInTheDocument();
    expect(screen.getByText("created")).toBeInTheDocument();
  });

  it("routes a grep tool to the SearchResultCard with a parsed match count", () => {
    render(
      <ToolCard
        toolCallId="g1"
        toolName="grep"
        argsText={JSON.stringify({ pattern: "the" })}
        result={"Found 77 matches\n/a/b.ts:\n  Line 3: the thing"}
        status="complete"
      />,
    );
    expect(screen.getByText(/grep/)).toBeInTheDocument();
    expect(screen.getByText(/· 77 matches/)).toBeInTheDocument();
  });

  it("routes a glob tool to the SearchResultCard counting result lines", () => {
    render(
      <ToolCard
        toolCallId="gl1"
        toolName="glob"
        argsText={JSON.stringify({ pattern: "**/*.ts" })}
        result={"/a/b.ts\n/a/c.ts\n/a/d.ts"}
        status="complete"
      />,
    );
    expect(screen.getByText(/glob/)).toBeInTheDocument();
    expect(screen.getByText(/· 3 matches/)).toBeInTheDocument();
  });

  it("routes a webfetch tool to the WebResultCard", () => {
    render(
      <ToolCard
        toolCallId="wf1"
        toolName="webfetch"
        argsText={JSON.stringify({ url: "https://example.com" })}
        result={"<html>hi</html>"}
        status="complete"
      />,
    );
    expect(screen.getByText(/webfetch/)).toBeInTheDocument();
  });

  it("routes a task tool to the SubAgentCard", () => {
    render(
      <ToolCard
        toolCallId="tk1"
        toolName="task"
        argsText={JSON.stringify({ subagent_type: "explore", description: "map the code" })}
        status="complete"
      />,
    );
    expect(screen.getByText("explore")).toBeInTheDocument();
    expect(screen.getByText("map the code")).toBeInTheDocument();
  });

  it("routes a skill tool to the SkillLoadCard", () => {
    render(
      <ToolCard
        toolCallId="sk1"
        toolName="skill"
        argsText={JSON.stringify({ name: "pdf" })}
        status="complete"
      />,
    );
    expect(screen.getByText("pdf")).toBeInTheDocument();
    expect(screen.getByText("Loaded")).toBeInTheDocument();
  });
});
