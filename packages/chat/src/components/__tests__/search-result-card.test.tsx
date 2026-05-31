import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { SearchResultCard } from "../SearchResultCard";

describe("SearchResultCard", () => {
  it("renders grep summary with pattern, path, and match count", () => {
    render(
      <SearchResultCard
        toolName="grep"
        pattern="rate"
        path="src/"
        result="src/index.ts:12: rate limit"
        matchCount={3}
      />,
    );
    expect(screen.getByText(/grep 'rate' in src\/ · 3 matches/)).toBeInTheDocument();
  });

  it("renders glob icon and summary", () => {
    render(
      <SearchResultCard toolName="glob" pattern="*.ts" result="src/index.ts\nsrc/app.ts" />,
    );
    expect(screen.getByText(/glob '.*\.ts'/)).toBeInTheDocument();
  });

  it("renders list summary without pattern", () => {
    render(
      <SearchResultCard toolName="list" result="src/\nsrc/index.ts" />,
    );
    expect(screen.getByText("list")).toBeInTheDocument();
  });

  it("shows result body when expanded (default)", () => {
    render(
      <SearchResultCard toolName="grep" result="src/foo.ts:5: hello" />,
    );
    expect(screen.getByText(/src\/foo\.ts/)).toBeInTheDocument();
  });

  it("collapses and expands on button click", () => {
    render(
      <SearchResultCard toolName="grep" result="src/foo.ts:5: hello" />,
    );
    const btn = screen.getByRole("button");
    expect(screen.getByText(/src\/foo\.ts/)).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText(/src\/foo\.ts/)).not.toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByText(/src\/foo\.ts/)).toBeInTheDocument();
  });

  it("uses singular 'match' for matchCount=1", () => {
    render(
      <SearchResultCard toolName="grep" result="x" matchCount={1} />,
    );
    expect(screen.getByText(/· 1 match$/)).toBeInTheDocument();
  });
});
