import type { ReactNode } from "react";
import { MessagePrimitive } from "@assistant-ui/react";
import { MessageRenderer } from "./MessageRenderer.js";

interface AnyPart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

export function UserBubble(): ReactNode {
  return (
    <div className="ml-auto max-w-[80%]">
      <div className="rounded-2xl bg-accent/15 px-4 py-2.5 text-sm text-neutral-100">
        <MessagePrimitive.Parts
          components={{
            Text: ({ text }: { text: string }) => (
              <p className="whitespace-pre-wrap leading-relaxed">{text}</p>
            ),
          }}
        />
      </div>
    </div>
  );
}

export function AssistantBubble(): ReactNode {
  return (
    <div className="mr-auto max-w-[80%]">
      <div className="rounded-2xl bg-neutral-800/60 px-4 py-3 text-sm text-neutral-100">
        <MessagePrimitive.Parts>
          {({ part }) => (
            <MessageRenderer part={part as unknown as AnyPart} />
          )}
        </MessagePrimitive.Parts>
      </div>
    </div>
  );
}
