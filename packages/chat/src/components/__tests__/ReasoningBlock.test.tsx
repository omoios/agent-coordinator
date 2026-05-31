import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ReasoningBlock } from "../ReasoningBlock.js";

describe("ReasoningBlock", () => {
  it("renders the Reasoning label with a line/char summary", () => {
    const text = "line one\nline two\nline three";
    render(<ReasoningBlock text={text} />);
    expect(screen.getByText("Reasoning")).toBeInTheDocument();
    expect(
      screen.getByText(`3 lines · ${text.length} chars`),
    ).toBeInTheDocument();
  });

  it("uses the singular 'line' for single-line content", () => {
    const text = "just one line";
    render(<ReasoningBlock text={text} />);
    expect(screen.getByText(`1 line · ${text.length} chars`)).toBeInTheDocument();
  });

  it("hides the content until expanded, then reveals and re-collapses it", () => {
    const text = "secret reasoning content";
    render(<ReasoningBlock text={text} />);
    // Collapsed by default.
    expect(screen.queryByText(text)).not.toBeInTheDocument();
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    expect(screen.getByText(text)).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it("renders nothing for empty text (null-safe)", () => {
    const { container } = render(<ReasoningBlock text="" />);
    expect(container.firstChild).toBeNull();
  });
});
