import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { SubAgentCard } from "../SubAgentCard.js";

describe("SubAgentCard", () => {
  it("renders agent name and description", () => {
    render(
      <SubAgentCard
        agentName="oracle"
        description="Answers questions"
        status="running"
      />,
    );
    expect(screen.getByText("oracle")).toBeInTheDocument();
    expect(screen.getByText("Answers questions")).toBeInTheDocument();
  });

  it("shows Spawning badge with amber styling for spawning status", () => {
    render(
      <SubAgentCard agentName="agent" description="desc" status="spawning" />,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveTextContent("Spawning");
    expect(badge.className).toContain("amber");
  });

  it("shows Running badge with primary styling for running status", () => {
    render(
      <SubAgentCard agentName="agent" description="desc" status="running" />,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveTextContent("Running");
    expect(badge.className).toContain("primary");
  });

  it("shows Complete badge with green styling for complete status", () => {
    render(
      <SubAgentCard agentName="agent" description="desc" status="complete" />,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveTextContent("Complete");
    expect(badge.className).toContain("emerald");
  });

  it("shows Error badge with destructive styling for error status", () => {
    render(
      <SubAgentCard agentName="agent" description="desc" status="error" />,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveTextContent("Error");
    expect(badge.className).toContain("destructive");
  });

  it("falls back to Running for an unrecognized status without crashing", () => {
    render(
      <SubAgentCard
        agentName="agent"
        description="desc"
        // Simulate an SDK status that isn't part of the typed union.
        status={"input-available" as never}
      />,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveTextContent("Running");
    expect(badge.className).toContain("primary");
  });

  it("collapses and re-expands description on click", () => {
    render(
      <SubAgentCard agentName="agent" description="my desc" status="running" />,
    );
    const btn = screen.getByRole("button");
    expect(screen.getByText("my desc")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText("my desc")).not.toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByText("my desc")).toBeInTheDocument();
  });
});
