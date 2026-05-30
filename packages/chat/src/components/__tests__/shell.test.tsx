import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ChatShell } from "../chat-shell";

describe("ChatShell", () => {
  it("renders the page shell heading", () => {
    render(<ChatShell />);
    const heading = screen.getByRole("heading", { level: 1, name: /chat/i });
    expect(heading).toBeInTheDocument();
  });

  it("wraps content in a chat-shell container", () => {
    render(<ChatShell />);
    const shell = screen.getByTestId("chat-shell");
    expect(shell).toBeInTheDocument();
  });
});
