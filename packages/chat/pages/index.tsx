import { useCallback, useEffect, useState } from "react";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { ErrorBoundary, type FallbackProps } from "react-error-boundary";
import { Thread } from "@/components/thread";
import { ToolUIRegistry } from "@/components/assistant-ui/tool-registry";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { useChatRuntime } from "@/lib/chat-runtime-store";
import { getChatMode, getDemoMode, setChatMode } from "@/lib/config";
import { useChatStore } from "@/store/chat-store";
import { SessionSwitcher } from "@/components/session-switcher";

function ChatErrorFallback({ error, resetErrorBoundary }: FallbackProps) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
      <p className="text-sm text-destructive">
        Chat session encountered an error
      </p>
      <pre className="max-w-md truncate rounded bg-muted p-2 text-xs text-muted-foreground">
        {message}
      </pre>
      <Button variant="outline" size="sm" onClick={resetErrorBoundary}>
        Retry
      </Button>
    </div>
  );
}

// The chat surface is fully interactive and has no SSR value. The assistant-ui
// external-store runtime is client-only (it loops if rendered in the Cloudflare
// worker SSR pass), so we mount it after hydration. The AppShell chrome (nav +
// header) is static and SSR-safe, so it renders immediately; only the live
// runtime waits for the client.
function ChatApp() {
  const runtime = useChatRuntime();

  return (
    <ErrorBoundary FallbackComponent={ChatErrorFallback}>
      <AssistantRuntimeProvider runtime={runtime}>
        {/* Registers every named tool UI (Read/Edit/Bash/…) with the runtime. */}
        <ToolUIRegistry />
        <div className="flex h-full flex-col">
          <div className="min-h-0 flex-1">
            <Thread />
          </div>
        </div>
      </AssistantRuntimeProvider>
    </ErrorBoundary>
  );
}

export default function ChatPage() {
  const isDemo = getDemoMode();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Pick up a session created on the Start page (e.g. /?sessionId=<id>) and
  // bridge it into the chat runtime config before the runtime is created.
  // Clean the URL so a refresh doesn't reuse a stale session id.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("sessionId");
    if (!sessionId) return;
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    if (isReal) {
      // A new session must start with a clean thread (no cross-session bleed).
      useChatStore.getState().ensureSession(sessionId);
      // The Start page stashed the typed task here so it survives the full-page
      // navigation; pull it into config so the runtime auto-sends it once.
      const promptKey = `ac:start-prompt:${sessionId}`;
      const pendingPrompt = window.sessionStorage.getItem(promptKey) ?? undefined;
      if (pendingPrompt) window.sessionStorage.removeItem(promptKey);
      setChatMode("real", { sessionId, pendingPrompt });
    }
    // Mock/demo builds ignore a stray ?sessionId= (no real sessions); the URL is
    // cleaned below. Do NOT flip to real mode here or the mock composer breaks
    // (createRealRuntime throws without VITE_API_KEY).
    window.history.replaceState({}, "", "/");
  }, []);

  const handleReset = useCallback(() => {
    useChatStore.getState().resetThread();
    useChatStore.getState().setRunning(false);
  }, []);

  return (
    <AppShell
      active="chat"
      title="Chat"
      fullHeight
      actions={
        getChatMode() === "real" ? (
          <SessionSwitcher />
        ) : isDemo ? (
          <Button variant="outline" size="sm" onClick={handleReset}>
            Reset demo
          </Button>
        ) : undefined
      }
    >
      {/* SSR + first client render: a full-height shell (matches the dark theme
          so there is no flash) until the client mounts the live runtime. */}
      {mounted ? <ChatApp /> : <div className="h-full bg-background" aria-hidden="true" />}
    </AppShell>
  );
}
