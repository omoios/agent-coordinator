import type { ReactNode } from "react";
import { ThreadPrimitive } from "@assistant-ui/react";
import { UserBubble, AssistantBubble } from "./message.js";
import { ThreadWelcome } from "./thread-welcome.js";
import { Composer } from "./composer.js";

export function Thread(): ReactNode {
  return (
    <ThreadPrimitive.Root className="flex h-dvh flex-col bg-neutral-950 text-neutral-100">
      <ThreadPrimitive.Viewport className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
          <ThreadPrimitive.Empty>
            <ThreadWelcome />
          </ThreadPrimitive.Empty>

          <ThreadPrimitive.Messages
            components={{
              UserMessage: UserBubble,
              AssistantMessage: AssistantBubble,
            }}
          />

          <ThreadPrimitive.If running>
            <div className="mr-auto rounded-2xl bg-neutral-800/60 px-4 py-3 text-sm">
              <span className="inline-flex gap-1">
                <span className="animate-bounce text-neutral-400" style={{ animationDelay: "0ms" }}>·</span>
                <span className="animate-bounce text-neutral-400" style={{ animationDelay: "150ms" }}>·</span>
                <span className="animate-bounce text-neutral-400" style={{ animationDelay: "300ms" }}>·</span>
              </span>
            </div>
          </ThreadPrimitive.If>
        </div>
      </ThreadPrimitive.Viewport>

      <ThreadPrimitive.ScrollToBottom className="sticky bottom-24 ml-auto mr-4 flex h-8 w-8 items-center justify-center rounded-full border border-neutral-700 bg-neutral-900 text-neutral-400 shadow-lg transition-opacity hover:text-neutral-100">
        ↓
      </ThreadPrimitive.ScrollToBottom>

      <Composer />
    </ThreadPrimitive.Root>
  );
}
