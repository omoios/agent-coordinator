import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ErrorCard } from "../ErrorCard.js";

const STACK = "Error: fail\n  at foo (bar.ts:1:1)\n  at baz (qux.ts:2:2)";

describe("ErrorCard", () => {
  it("renders error message", () => {
    render(<ErrorCard message="Something went wrong" />);
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
  });

  it("has destructive color classes for error severity", () => {
    render(<ErrorCard message="Oops" />);
    const card = screen.getByTestId("error-card");
    expect(card.className).toContain("destructive");
  });

  it("has amber color classes for warning severity", () => {
    render(<ErrorCard message="Watch out" severity="warning" />);
    const card = screen.getByTestId("error-card");
    expect(card.className).toContain("amber");
  });

  it("stack trace collapsed by default", () => {
    render(<ErrorCard message="err" stack={STACK} />);
    expect(screen.queryByTestId("stack-content")).not.toBeInTheDocument();
  });

  it("expands stack trace on click", () => {
    render(<ErrorCard message="err" stack={STACK} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("stack-content")).toBeInTheDocument();
    expect(screen.getByTestId("stack-content").textContent).toContain("at foo");
  });

  it("collapses stack trace on second click", () => {
    render(<ErrorCard message="err" stack={STACK} />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(screen.queryByTestId("stack-content")).not.toBeInTheDocument();
  });

  it("does not render stack toggle when no stack provided", () => {
    render(<ErrorCard message="err" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
