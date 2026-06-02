import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { SkillLoadCard } from "../SkillLoadCard.js";

describe("SkillLoadCard", () => {
  it("renders skill name and Loaded badge", () => {
    render(<SkillLoadCard skillName="vitest" />);
    expect(screen.getByText("vitest")).toBeInTheDocument();
    expect(screen.getByText("Loaded")).toBeInTheDocument();
  });

  it("renders description when provided", () => {
    render(
      <SkillLoadCard skillName="playwright" description="E2E testing skill" />,
    );
    expect(screen.getByText("E2E testing skill")).toBeInTheDocument();
  });

  it("omits description element when not provided", () => {
    render(<SkillLoadCard skillName="vitest" />);
    expect(screen.queryByRole("paragraph")).not.toBeInTheDocument();
  });

  it("Loaded badge has emerald color class", () => {
    render(<SkillLoadCard skillName="vitest" />);
    const badge = screen.getByText("Loaded");
    expect(badge.className).toContain("emerald");
  });
});
