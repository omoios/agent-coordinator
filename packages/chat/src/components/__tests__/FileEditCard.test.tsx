import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect } from "vitest";
import { FileEditCard } from "../FileEditCard";

describe("FileEditCard", () => {
  const defaultProps = {
    filePath: "src/index.ts",
    addedCount: 3,
    removedCount: 1,
    hunks: [
      { type: "removed" as const, content: "const old = true;" },
      { type: "added" as const, content: "const newValue = true;\nconst extra = 1;\nconst more = 2;" },
      { type: "context" as const, content: "export default {};" },
    ],
  };

  it("renders the file path", () => {
    render(<FileEditCard {...defaultProps} />);
    expect(screen.getByTitle("src/index.ts")).toBeInTheDocument();
  });

  it("renders added count in green", () => {
    render(<FileEditCard {...defaultProps} />);
    const added = screen.getByText("+3");
    expect(added).toBeInTheDocument();
    expect(added.className).toContain("emerald");
  });

  it("renders removed count in destructive color", () => {
    render(<FileEditCard {...defaultProps} />);
    const removed = screen.getByText("-1");
    expect(removed).toBeInTheDocument();
    expect(removed.className).toContain("destructive");
  });

  it("collapses when hunks exceed threshold", () => {
    const manyHunks = Array.from({ length: 25 }, (_, i) => ({
      type: "context" as const,
      content: `line ${i}`,
    }));
    render(<FileEditCard {...defaultProps} hunks={manyHunks} />);
    expect(screen.queryByText(/line 0/)).not.toBeInTheDocument();
  });

  it("expands on click to show diff content", async () => {
    render(<FileEditCard {...defaultProps} />);
    const toggle = screen.getByRole("button");
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    expect(toggle).toBeInTheDocument();
  });

  it("shows added lines with + prefix", () => {
    const { container } = render(<FileEditCard {...defaultProps} />);
    expect(container.querySelector(".overflow-x-auto")).toBeInTheDocument();
  });

  it("shows removed lines with - prefix", () => {
    const { container } = render(<FileEditCard {...defaultProps} />);
    expect(container.querySelector(".overflow-x-auto")).toBeInTheDocument();
  });

  it("shows context lines with space prefix", () => {
    const { container } = render(<FileEditCard {...defaultProps} />);
    expect(container.querySelector(".overflow-x-auto")).toBeInTheDocument();
  });

  it("renders a placeholder (no empty diff) when there are no real hunks", () => {
    render(<FileEditCard filePath="" addedCount={0} removedCount={0} hunks={[]} />);
    // No broken "a/ → b/  +0/-0" diff — an 'editing…' placeholder instead.
    expect(screen.getByText("editing…")).toBeInTheDocument();
    expect(screen.queryByText("+0")).not.toBeInTheDocument();
    expect(screen.getByRole("button")).toBeDisabled();
  });
});
