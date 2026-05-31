import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QuestionCard } from "../QuestionCard.js";

const OPTIONS = [
  { label: "Option A", description: "First choice" },
  { label: "Option B", recommended: true },
  { label: "Option C" },
];

describe("QuestionCard", () => {
  it("renders question text", () => {
    render(<QuestionCard question="Which approach?" options={OPTIONS} />);
    expect(screen.getByText("Which approach?")).toBeInTheDocument();
  });

  it("renders all option labels", () => {
    render(<QuestionCard question="Q?" options={OPTIONS} />);
    expect(screen.getByText("Option A")).toBeInTheDocument();
    expect(screen.getByText("Option B")).toBeInTheDocument();
    expect(screen.getByText("Option C")).toBeInTheDocument();
  });

  it("renders description for option with description", () => {
    render(<QuestionCard question="Q?" options={OPTIONS} />);
    expect(screen.getByText("First choice")).toBeInTheDocument();
  });

  it("shows recommended badge on recommended option", () => {
    render(<QuestionCard question="Q?" options={OPTIONS} />);
    expect(screen.getByTestId("recommended-badge")).toBeInTheDocument();
    expect(screen.getByTestId("recommended-badge")).toHaveTextContent("Recommended");
  });

  it("submit is disabled initially", () => {
    render(<QuestionCard question="Q?" options={OPTIONS} />);
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
  });

  it("selecting an option enables submit", () => {
    render(<QuestionCard question="Q?" options={OPTIONS} />);
    fireEvent.click(screen.getByLabelText("Option A", { exact: false }) ?? screen.getAllByRole("radio")[0]);
    expect(screen.getByRole("button", { name: "Submit" })).not.toBeDisabled();
  });

  it("calls onsubmit with selected label", () => {
    const onsubmit = vi.fn();
    render(<QuestionCard question="Q?" options={OPTIONS} onsubmit={onsubmit} />);
    const radios = screen.getAllByRole("radio");
    fireEvent.click(radios[0]);
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(onsubmit).toHaveBeenCalledWith(["Option A"]);
  });

  it("multiple mode uses checkboxes", () => {
    render(<QuestionCard question="Q?" options={OPTIONS} multiple />);
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
  });

  it("multiple mode allows selecting multiple options", () => {
    const onsubmit = vi.fn();
    render(
      <QuestionCard question="Q?" options={OPTIONS} multiple onsubmit={onsubmit} />,
    );
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(onsubmit).toHaveBeenCalledWith(["Option A", "Option B"]);
  });
});
