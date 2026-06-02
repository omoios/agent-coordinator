import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { WebResultCard } from "../WebResultCard";

describe("WebResultCard", () => {
  it("renders webfetch summary with url", () => {
    render(
      <WebResultCard
        toolName="webfetch"
        url="https://example.com"
        result="some content"
      />,
    );
    expect(screen.getByText(/webfetch https:\/\/example\.com/)).toBeInTheDocument();
  });

  it("renders websearch summary with query", () => {
    render(
      <WebResultCard toolName="websearch" query="react hooks" result="results here" />,
    );
    expect(screen.getByText(/websearch "react hooks"/)).toBeInTheDocument();
  });

  it("shows formatted byte count in summary", () => {
    render(
      <WebResultCard
        toolName="webfetch"
        url="https://example.com"
        result="content"
        byteCount={4300}
      />,
    );
    expect(screen.getByText(/· 4\.2KB/)).toBeInTheDocument();
  });

  it("truncates result at 500 chars and shows Show more button", () => {
    const longResult = "a".repeat(600);
    render(<WebResultCard toolName="webfetch" result={longResult} />);
    expect(screen.getByRole("button", { name: /show more/i })).toBeInTheDocument();
  });

  it("does not show Show more for short result", () => {
    render(<WebResultCard toolName="webfetch" result="short" />);
    expect(screen.queryByRole("button", { name: /show more/i })).not.toBeInTheDocument();
  });

  it("expands full text on Show more click", () => {
    const longResult = "a".repeat(600);
    render(<WebResultCard toolName="webfetch" result={longResult} />);
    const showMore = screen.getByRole("button", { name: /show more/i });
    fireEvent.click(showMore);
    expect(screen.getByRole("button", { name: /show less/i })).toBeInTheDocument();
  });

  it("renders URLs as clickable links", () => {
    render(
      <WebResultCard
        toolName="webfetch"
        result="Visit https://example.com for more"
      />,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://example.com");
  });

  it("collapses and re-expands the card", () => {
    render(<WebResultCard toolName="webfetch" result="hello world" />);
    const btn = screen.getByRole("button");
    expect(screen.getByText("hello world")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText("hello world")).not.toBeInTheDocument();
  });
});
