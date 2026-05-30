import { useLocalRuntime, AssistantRuntimeProvider } from "@assistant-ui/react";
import { Thread } from "../src/components/thread.js";
import { createChatRuntime } from "../src/lib/runtime.js";

function ChatPage() {
  const runtime = useLocalRuntime(
    createChatRuntime({ mock: { tokenDelayMs: 30 } }),
  );
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread />
    </AssistantRuntimeProvider>
  );
}

export default ChatPage;
