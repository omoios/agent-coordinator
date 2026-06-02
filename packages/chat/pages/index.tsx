import { useCallback, useEffect, useState } from "react";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { Thread } from "../src/components/thread.js";
import { ToolUIRegistry } from "../src/components/assistant-ui/tool-registry.js";
import { Button } from "../src/components/ui/button.js";
import { useChatRuntime } from "../src/lib/chat-runtime-store.js";
import { getDemoMode } from "../src/lib/config.js";
import { useChatStore } from "../src/store/chat-store.js";

// The chat surface is fully interactive and has no SSR value. The assistant-ui
// external-store runtime is client-only (it loops if rendered in the Cloudflare
// worker SSR pass), so we mount it after hydration. SSR/first client render emit
// the same placeholder, keeping hydration clean.
function ChatApp() {
  const isDemo = getDemoMode();
  const runtime = useChatRuntime();

  const handleReset = useCallback(() => {
    useChatStore.getState().resetThread();
    useChatStore.getState().setRunning(false);
  }, []);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {/* Registers every named tool UI (Read/Edit/Bash/…) with the runtime. */}
      <ToolUIRegistry />
      <div className="flex h-full flex-col">
        {isDemo && (
          <div className="flex shrink-0 items-center justify-center border-b border-border/50 px-4 py-2">
            <Button variant="outline" size="sm" onClick={handleReset}>
              Reset demo
            </Button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          <Thread />
        </div>
      </div>
    </AssistantRuntimeProvider>
  );
}

export default function ChatPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    // SSR + first client render: an empty full-height shell (matches the dark
    // theme so there is no flash) until the client mounts the live runtime.
    return <div className="h-full bg-background" aria-hidden="true" />;
  }

  return <ChatApp />;
}
