import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useState, type ReactNode } from "react";
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessage,
} from "@assistant-ui/react";
import { ThreadWelcome } from "../thread-welcome.js";

function Harness({ onNew }: { onNew: (m: unknown) => Promise<void> }): ReactNode {
  const [messages] = useState<ThreadMessage[]>([]);
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew,
    onCancel: async () => {},
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadWelcome />
    </AssistantRuntimeProvider>
  );
}

describe("ThreadWelcome", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the welcome heading", () => {
    render(<Harness onNew={async () => {}} />);
    expect(screen.getByText("Start a conversation")).toBeInTheDocument();
  });

  it("renders exactly three suggestion chips", () => {
    render(<Harness onNew={async () => {}} />);
    // The heading is an <h1>; chips are <button>s.
    const chips = screen.getAllByRole("button");
    expect(chips).toHaveLength(3);
  });

  it("selects chips from the known prompt pool", () => {
    // Deterministic shuffle so we know which prompts appear.
    vi.spyOn(Math, "random").mockReturnValue(0);
    render(<Harness onNew={async () => {}} />);
    const pool = [
      "Explain the repository structure",
      "Show me how to run the tests",
      "What does this codebase do?",
      "Read the main entry file and explain it",
      "Find all error handling patterns in the codebase",
      "Show me the tool calling implementation",
      "What skills are available? Load one",
      "Search for authentication patterns",
      "Run the build and fix any errors",
      "Review the security of the API endpoints",
      "Deploy to production with a summary",
      "Create a new component with tests",
      "Show me the database schema",
      "What MCP servers are configured?",
    ];
    for (const chip of screen.getAllByRole("button")) {
      expect(pool).toContain(chip.textContent);
    }
  });

  it("sends the chip prompt through the runtime when clicked", async () => {
    const onNew = vi.fn().mockResolvedValue(undefined);
    render(<Harness onNew={onNew} />);
    const chip = screen.getAllByRole("button")[0];
    const prompt = chip.textContent ?? "";
    fireEvent.click(chip);
    // runtime.send() routes the composer text into onNew.
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
    const appended = onNew.mock.calls[0][0] as { content: { type: string; text: string }[] };
    const text = appended.content.find((p) => p.type === "text")?.text;
    expect(text).toBe(prompt);
  });
});
