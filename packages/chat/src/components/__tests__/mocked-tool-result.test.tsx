import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import {
  MockedToolResult,
  MOCK_DIFF,
  MOCK_TABLE,
  MOCK_WEATHER,
} from "../mocked-tool-result";

describe("MockedToolResult", () => {
  it("renders the diff variant with file path", () => {
    render(<MockedToolResult variant="diff" />);
    expect(screen.getByText(/Diff: src\/lib\/auth\.ts/)).toBeInTheDocument();
  });

  it("renders the table variant with all rows", () => {
    render(<MockedToolResult variant="table" />);
    expect(screen.getByText("Endpoint Latency Report")).toBeInTheDocument();
    for (const row of MOCK_TABLE.rows) {
      expect(screen.getByText(row[0])).toBeInTheDocument();
    }
  });

  it("renders the weather variant with location", () => {
    render(<MockedToolResult variant="weather" />);
    expect(screen.getByText(MOCK_WEATHER.location)).toBeInTheDocument();
    expect(
      screen.getByText(`${MOCK_WEATHER.temperature}${MOCK_WEATHER.unit}`),
    ).toBeInTheDocument();
  });

  it("diff variant toggles expansion", () => {
    render(<MockedToolResult variant="diff" />);
    const btn = screen.getByRole("button");
    const hunk = MOCK_DIFF.hunks[0];
    expect(screen.queryByText(`- ${hunk.oldLines[0]}`)).not.toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByText(`- ${hunk.oldLines[0]}`)).toBeInTheDocument();
  });

  it("exposes deterministic mock data", () => {
    expect(MOCK_DIFF.filePath).toBe("src/lib/auth.ts");
    expect(MOCK_TABLE.headers).toHaveLength(3);
    expect(MOCK_TABLE.rows).toHaveLength(4);
    expect(MOCK_WEATHER.temperature).toBe(62);
    expect(MOCK_WEATHER.forecast).toHaveLength(3);
  });

  it("applies custom className", () => {
    const { container } = render(
      <MockedToolResult variant="weather" className="my-custom" />,
    );
    expect(container.firstChild).toHaveClass("my-custom");
  });
});
