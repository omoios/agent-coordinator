import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { TerminalCard } from "../TerminalCard";

describe("TerminalCard", () => {
  it("renders the command", () => {
    render(<TerminalCard command="ls -la" exitCode={0} />);
    expect(screen.getByText("ls -la")).toBeInTheDocument();
  });

  it("shows green badge for exit code 0", () => {
    render(<TerminalCard command="ls" exitCode={0} />);
    const badge = screen.getByText("0");
    expect(badge).toHaveClass("text-emerald-400");
  });

  it("shows destructive badge for non-zero exit code", () => {
    render(<TerminalCard command="bad" exitCode={1} />);
    const badge = screen.getByText("1");
    expect(badge).toHaveClass("text-destructive");
  });

  it("shows duration when provided", () => {
    render(<TerminalCard command="ls" exitCode={0} durationMs={42} />);
    expect(screen.getByText("took 42ms")).toBeInTheDocument();
  });

  it("shows stdout when expanded", () => {
    render(<TerminalCard command="ls" exitCode={0} stdout="file.txt" />);
    expect(screen.getByText("file.txt")).toBeInTheDocument();
  });

  it("shows stderr in red block when present", () => {
    render(
      <TerminalCard command="cmd" exitCode={1} stdout="out" stderr="error msg" />,
    );
    expect(screen.getByText("error msg")).toBeInTheDocument();
  });

  it("starts collapsed when stdout exceeds 50 lines", () => {
    const longOutput = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n");
    render(<TerminalCard command="big" exitCode={0} stdout={longOutput} />);
    expect(screen.queryByText("line 0")).not.toBeInTheDocument();
  });

  it("starts expanded when stdout is short", () => {
    render(<TerminalCard command="ls" exitCode={0} stdout="short output" />);
    expect(screen.getByText("short output")).toBeInTheDocument();
  });

  it("toggles expand/collapse", () => {
    render(<TerminalCard command="ls" exitCode={0} stdout="hello" />);
    const btn = screen.getByRole("button");
    expect(screen.getByText("hello")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText("hello")).not.toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByText("hello")).toBeInTheDocument();
  });
});
