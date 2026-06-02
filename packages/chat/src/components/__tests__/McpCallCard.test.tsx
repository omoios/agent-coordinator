import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { McpCallCard } from "../McpCallCard.js";

const ARGS = { path: "/src/lib", recursive: true };

describe("McpCallCard", () => {
  it("renders server and tool name header", () => {
    render(
      <McpCallCard serverName="filesystem" toolName="list_files" args={ARGS} />,
    );
    expect(screen.getByText("MCP: filesystem.list_files")).toBeInTheDocument();
  });

  it("args are collapsed by default", () => {
    render(
      <McpCallCard serverName="fs" toolName="read" args={ARGS} />,
    );
    expect(screen.queryByTestId("args-content")).not.toBeInTheDocument();
  });

  it("expands args on click", () => {
    render(
      <McpCallCard serverName="fs" toolName="read" args={ARGS} />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("args-content")).toBeInTheDocument();
    expect(screen.getByTestId("args-content").textContent).toContain("/src/lib");
  });

  it("collapses args on second click", () => {
    render(<McpCallCard serverName="fs" toolName="read" args={ARGS} />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(screen.queryByTestId("args-content")).not.toBeInTheDocument();
  });

  it("renders result when provided", () => {
    render(
      <McpCallCard serverName="fs" toolName="read" args={{}} result="file content here" />,
    );
    expect(screen.getByText("file content here")).toBeInTheDocument();
  });

  it("does not render arguments section when args is empty", () => {
    render(<McpCallCard serverName="fs" toolName="ping" args={{}} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
