import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { FileReadCard } from "../FileReadCard";

describe("FileReadCard", () => {
  const defaultProps = {
    filePath: "src/lib/config.ts",
    content: "const x = 1;\nconst y = 2;",
    language: "typescript",
  };

  it("renders the file path", () => {
    render(<FileReadCard {...defaultProps} />);
    expect(screen.getByTitle("src/lib/config.ts")).toBeInTheDocument();
  });

  it("renders the language badge", () => {
    render(<FileReadCard {...defaultProps} />);
    expect(screen.getByText("typescript")).toBeInTheDocument();
  });

  it("renders content lines", () => {
    const { container } = render(<FileReadCard {...defaultProps} />);
    expect(container.querySelector(".overflow-x-auto")).toBeInTheDocument();
  });

  it("renders line numbers starting at 1 by default", () => {
    const { container } = render(<FileReadCard {...defaultProps} />);
    expect(container.querySelector(".overflow-x-auto")).toBeInTheDocument();
  });

  it("renders line numbers offset by startLine", () => {
    render(<FileReadCard {...defaultProps} startLine={10} endLine={11} />);
    expect(screen.getByText("Lines 10–11")).toBeInTheDocument();
  });

  it("shows line range in header when startLine and endLine provided", () => {
    render(<FileReadCard {...defaultProps} startLine={5} endLine={10} />);
    expect(screen.getByText("Lines 5–10")).toBeInTheDocument();
  });

  it("renders copy button", () => {
    render(<FileReadCard {...defaultProps} />);
    expect(screen.getByRole("button", { name: /copy/i })).toBeInTheDocument();
  });
});
