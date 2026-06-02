import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { FileCreateCard } from "../FileCreateCard";

describe("FileCreateCard", () => {
  it("renders the file path", () => {
    render(<FileCreateCard filePath="src/new-file.ts" />);
    expect(screen.getByTitle("src/new-file.ts")).toBeInTheDocument();
  });

  it("shows 'created' badge", () => {
    render(<FileCreateCard filePath="src/new-file.ts" />);
    expect(screen.getByText("created")).toBeInTheDocument();
  });

  it("renders language badge when provided", () => {
    render(<FileCreateCard filePath="src/new-file.ts" language="typescript" />);
    expect(screen.getByText("typescript")).toBeInTheDocument();
  });

  it("omits language badge when not provided", () => {
    render(<FileCreateCard filePath="src/new-file.ts" />);
    expect(screen.queryByText("typescript")).not.toBeInTheDocument();
  });

  it("renders creation accent (green border)", () => {
    const { container } = render(<FileCreateCard filePath="src/new-file.ts" />);
    const card = container.firstChild as HTMLElement;
    expect(card.className).toContain("emerald");
  });
});
