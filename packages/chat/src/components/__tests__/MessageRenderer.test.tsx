import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { MessageRenderer } from "../MessageRenderer.js";

describe("MessageRenderer dispatch hub", () => {
  it("renders text parts as streamdown markdown (strong emphasis)", () => {
    const { container } = render(
      <MessageRenderer part={{ type: "text", text: "**bold** words" }} />,
    );
    // streamdown emits data-streamdown markers rather than raw <strong>.
    expect(container.querySelector('[data-streamdown="strong"]')).not.toBeNull();
  });

  it("renders reasoning parts as a collapsible Reasoning block", () => {
    render(
      <MessageRenderer
        part={{ type: "reasoning", content: "thinking hard" }}
      />,
    );
    expect(screen.getByText("Reasoning")).toBeInTheDocument();
  });

  it("renders file-read parts with the file path", () => {
    render(
      <MessageRenderer
        part={{
          type: "file-read",
          filePath: "src/app.ts",
          startLine: 1,
          endLine: 5,
          language: "typescript",
          content: "const x = 1;",
        }}
      />,
    );
    expect(screen.getByText(/src\/app\.ts/)).toBeInTheDocument();
  });

  it("renders file-edit parts with the file path and counts", () => {
    render(
      <MessageRenderer
        part={{
          type: "file-edit",
          filePath: "src/edit.ts",
          addedCount: 3,
          removedCount: 1,
          hunks: [{ type: "added", content: "new" }],
        }}
      />,
    );
    expect(screen.getByText(/src\/edit\.ts/)).toBeInTheDocument();
  });

  it("renders file-create parts with the file path", () => {
    render(
      <MessageRenderer
        part={{ type: "file-create", filePath: "src/new.ts", language: "typescript" }}
      />,
    );
    expect(screen.getByText(/src\/new\.ts/)).toBeInTheDocument();
  });

  it("renders terminal parts with the command", () => {
    render(
      <MessageRenderer
        part={{ type: "terminal", command: "npm run build", stdout: "done", exitCode: 0 }}
      />,
    );
    expect(screen.getByText(/npm run build/)).toBeInTheDocument();
  });

  it("renders activity parts with the summary", () => {
    render(
      <MessageRenderer
        part={{ type: "activity", summary: "Read 3 files", details: ["Read a.ts"] }}
      />,
    );
    expect(screen.getByText(/Read 3 files/)).toBeInTheDocument();
  });

  it("renders error parts with the message and survives a null stack", () => {
    render(
      <MessageRenderer
        part={{ type: "error", message: "Something broke", stack: undefined }}
      />,
    );
    expect(screen.getByText(/Something broke/)).toBeInTheDocument();
  });

  it("renders skill-load parts with the skill name", () => {
    render(
      <MessageRenderer
        part={{ type: "skill-load", skillName: "postgres-patterns", description: "PG help" }}
      />,
    );
    expect(screen.getByText("postgres-patterns")).toBeInTheDocument();
  });

  it("renders mcp-call parts with server and tool name", () => {
    render(
      <MessageRenderer
        part={{
          type: "mcp-call",
          serverName: "code-review-graph",
          toolName: "get_impact_radius",
          args: { file: "x.ts" },
          result: "ok",
        }}
      />,
    );
    expect(screen.getByText(/code-review-graph/)).toBeInTheDocument();
  });

  it("renders sub-agent parts with the agent name", () => {
    render(
      <MessageRenderer
        part={{
          type: "sub-agent",
          agentName: "Sisyphus-Junior",
          description: "Writing tests",
          status: "running",
        }}
      />,
    );
    expect(screen.getByText("Sisyphus-Junior")).toBeInTheDocument();
  });

  it("falls back to a valid status for an unknown sub-agent status", () => {
    render(
      <MessageRenderer
        part={{
          type: "sub-agent",
          agentName: "agent",
          description: "desc",
          status: "bogus",
        }}
      />,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveTextContent("Running");
  });

  it("renders question parts with the question text", () => {
    render(
      <MessageRenderer
        part={{
          type: "question",
          question: "In-memory or D1?",
          options: [{ label: "In-memory" }, { label: "D1-backed" }],
        }}
      />,
    );
    expect(screen.getByText("In-memory or D1?")).toBeInTheDocument();
    expect(screen.getByText("In-memory")).toBeInTheDocument();
  });

  it("renders search-result parts with the pattern", () => {
    render(
      <MessageRenderer
        part={{
          type: "search-result",
          toolName: "grep",
          pattern: "rate",
          filePath: "src/",
          result: "a match",
          matchCount: 1,
        }}
      />,
    );
    expect(screen.getByText(/rate/)).toBeInTheDocument();
  });

  it("renders web-result parts with the url", () => {
    render(
      <MessageRenderer
        part={{
          type: "web-result",
          toolName: "webfetch",
          url: "https://example.com",
          result: "page body",
          byteCount: 9,
        }}
      />,
    );
    expect(screen.getByText(/example\.com/)).toBeInTheDocument();
  });

  it("renders tool-call and tool-result parts via ToolCard", () => {
    const { rerender } = render(
      <MessageRenderer
        part={{ type: "tool-call", toolCallId: "x", toolName: "bash", argsText: JSON.stringify({ command: "ls" }), status: "running" }}
      />,
    );
    expect(screen.getByText(/bash/)).toBeInTheDocument();
    rerender(
      <MessageRenderer
        part={{ type: "tool-result", toolCallId: "x", toolName: "bash", result: "ok" }}
      />,
    );
    expect(screen.getByText(/bash/)).toBeInTheDocument();
  });

  it("returns null for an unknown part type", () => {
    const { container } = render(
      <MessageRenderer part={{ type: "totally-unknown" }} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
