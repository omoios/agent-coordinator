import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { ActivityChip } from "../ActivityChip.js";

const DETAILS = ["Loaded 3 tools", "Called filesystem.read", "Wrote output"];

describe("ActivityChip", () => {
  it("renders summary text", () => {
    render(<ActivityChip summary="3 actions completed" details={DETAILS} />);
    expect(screen.getByText("3 actions completed")).toBeInTheDocument();
  });

  it("details collapsed by default", () => {
    render(<ActivityChip summary="actions" details={DETAILS} />);
    expect(screen.queryByTestId("details-list")).not.toBeInTheDocument();
  });

  it("expands details on click", () => {
    render(<ActivityChip summary="actions" details={DETAILS} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("details-list")).toBeInTheDocument();
    for (const item of DETAILS) {
      expect(screen.getByText(item)).toBeInTheDocument();
    }
  });

  it("collapses details on second click", () => {
    render(<ActivityChip summary="actions" details={DETAILS} />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(screen.queryByTestId("details-list")).not.toBeInTheDocument();
  });

  it("button is disabled when details is empty", () => {
    render(<ActivityChip summary="nothing" details={[]} />);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("aria-expanded reflects expanded state", () => {
    render(<ActivityChip summary="actions" details={DETAILS} />);
    const btn = screen.getByRole("button");
    expect(btn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
  });
});
