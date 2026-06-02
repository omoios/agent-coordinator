import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useState, type ReactNode } from "react";
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessage,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { FileReadCard } from "../FileReadCard.js";

/**
 * SMALLEST EXPERIMENT — derisk the fully-native pivot before touching adapters.
 *
 * Proves three things in one render:
 *   1. `MessagePrimitive.Parts components.tools.by_name[toolName]` routes a
 *      tool-call part to the registered component (by tool name).
 *   2. The component receives the assistant-ui ToolCallMessagePartProps shape
 *      ({ toolName, args, result, argsText, status }) — enough to drive our
 *      existing cards with a thin wrapper.
 *   3. Unregistered tools fall through to `Fallback`.
 *
 * If this passes, the registry approach works and the full refactor is
 * (mechanically) just: wrap 16 cards + emit tool-call parts from the adapters.
 */

// Thin tool-UI wrapper: assistant-ui props -> our existing FileReadCard.
function ReadToolUI({ args, result }: ToolCallMessagePartProps) {
  const filePath = (args?.file_path ?? args?.path ?? "") as string;
  return <FileReadCard filePath={filePath} content={(result as string) ?? ""} />;
}

function ToolFallback({ toolName }: ToolCallMessagePartProps) {
  return <div data-testid="tool-fallback">unregistered: {toolName}</div>;
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root data-role="assistant">
      <MessagePrimitive.Parts
        components={{
          tools: { by_name: { Read: ReadToolUI }, Fallback: ToolFallback },
        }}
      />
    </MessagePrimitive.Root>
  );
}

function Harness({ messages }: { messages: ThreadMessage[] }): ReactNode {
  const [msgs] = useState(messages);
  const runtime = useExternalStoreRuntime({
    messages: msgs,
    isRunning: false,
    onNew: async () => {},
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root>
        <ThreadPrimitive.Viewport>
          <ThreadPrimitive.Messages
            components={{ UserMessage: () => null, AssistantMessage }}
          />
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

const message = {
  id: "m1",
  role: "assistant" as const,
  status: { type: "complete" as const, reason: "stop" as const },
  createdAt: new Date(),
  metadata: { unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [], custom: {} },
  content: [
    {
      type: "tool-call" as const,
      toolCallId: "t1",
      toolName: "Read",
      args: { file_path: "src/index.ts" },
      argsText: '{"file_path":"src/index.ts"}',
      result: "export const x = 1;",
    },
    {
      type: "tool-call" as const,
      toolCallId: "t2",
      toolName: "SomeUnknownTool",
      args: { foo: "bar" },
      argsText: '{"foo":"bar"}',
    },
  ],
} as unknown as ThreadMessage;

describe("EXPERIMENT: assistant-ui tools.by_name registry", () => {
  it("routes a tool-call part to the registered card by tool name", () => {
    render(<Harness messages={[message]} />);
    // FileReadCard renders the file path from the tool args.
    expect(screen.getByText("src/index.ts")).toBeInTheDocument();
  });

  it("routes unregistered tools to the Fallback", () => {
    render(<Harness messages={[message]} />);
    expect(screen.getByTestId("tool-fallback")).toHaveTextContent(
      "unregistered: SomeUnknownTool",
    );
  });
});
