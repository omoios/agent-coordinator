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

  it("renders a generic tool summary via the fallback/named renderer", () => {
    render(
      <ToolCard
        toolCallId="t3"
        toolName="bash"
        argsText={JSON.stringify({ command: "npm test" })}
        result="ok"
        status="complete"
      />,
    );
    expect(screen.getByText(/bash/)).toBeInTheDocument();
    expect(screen.getByText(/npm test/)).toBeInTheDocument();
  });

  it("expands to reveal detail content when a result is present", () => {
    render(
      <ToolCard
        toolCallId="t4"
        toolName="bash"
        argsText={JSON.stringify({ command: "echo hi" })}
        result="hello world output"
        status="complete"
      />,
    );
    // Detail is hidden until expanded.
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
});
