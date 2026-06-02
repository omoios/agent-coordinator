import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useState, type ReactNode } from "react";
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessage,
} from "@assistant-ui/react";
import { Composer } from "../composer.js";

/**
 * Minimal external-store runtime harness. Drives `isRunning` so we can assert
 * the Send/Cancel state machine in the Composer.
 */
function Harness({
  running,
  onNew,
  onCancel,
}: {
  running: boolean;
  onNew?: (m: unknown) => Promise<void>;
  onCancel?: () => Promise<void>;
}): ReactNode {
  const [messages] = useState<ThreadMessage[]>([]);
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: running,
    onNew: onNew ?? (async () => {}),
    onCancel: onCancel ?? (async () => {}),
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Composer />
    </AssistantRuntimeProvider>
  );
}

describe("Composer", () => {
  it("renders an input with the placeholder", () => {
    render(<Harness running={false} />);
    expect(screen.getByPlaceholderText("Send a message…")).toBeInTheDocument();
  });

  it("shows the Send button when the thread is idle", () => {
    render(<Harness running={false} />);
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("shows the Cancel button while the thread is running", () => {
    render(<Harness running={true} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  });
});
