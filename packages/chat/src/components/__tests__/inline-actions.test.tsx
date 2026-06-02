import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { InlineActions } from "../inline-actions";

describe("InlineActions", () => {
  it("renders default action buttons", () => {
    render(<InlineActions />);
    expect(screen.getByText("Run code")).toBeInTheDocument();
    expect(screen.getByText("Create file")).toBeInTheDocument();
    expect(screen.getByText("Search docs")).toBeInTheDocument();
  });

  it("renders custom actions", () => {
    render(
      <InlineActions
        actions={[{ id: "deploy", label: "Deploy", icon: "🚀" }]}
      />,
    );
    expect(screen.getByText("Deploy")).toBeInTheDocument();
    expect(screen.queryByText("Run code")).not.toBeInTheDocument();
  });

  it("calls onAction when clicked", () => {
    const onAction = vi.fn();
    render(<InlineActions onAction={onAction} />);
    fireEvent.click(screen.getByText("Run code"));
    expect(onAction).toHaveBeenCalledWith("run-code");
  });

  it("shows toast on click then removes it", () => {
    vi.useFakeTimers();
    render(<InlineActions />);
    fireEvent.click(screen.getByText("Create file"));
    expect(screen.getByText("Create file triggered")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(
      screen.queryByText("Create file triggered"),
    ).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
