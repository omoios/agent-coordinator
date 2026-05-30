import { useLocalRuntime, AssistantRuntimeProvider } from "@assistant-ui/react";
import { createMockRuntime } from "../src/lib/mock-adapter.js";
import { Thread } from "../src/components/thread.js";

function ChatPage() {
  const runtime = useLocalRuntime(createMockRuntime({ tokenDelayMs: 30 }));
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread />
    </AssistantRuntimeProvider>
  );
}

export default ChatPage;
