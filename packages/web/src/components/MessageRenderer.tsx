// Renders the parts inside an assistant message. We use the children
// render-prop form of MessagePrimitive.Parts because we surface custom
// `agentctl-tool` parts that the standard `tools` slot doesn't know
// about. text / reasoning / tool-call parts each get a tailored block.

import { MessagePrimitive } from "@assistant-ui/react";
import { ToolCard } from "./ToolCard.js";
import { ReasoningBlock } from "./ReasoningBlock.js";

interface AnyPart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

export function MessageRenderer() {
  return (
    <MessagePrimitive.Parts>
      {({ part }) => {
        // Cast: our adapter inserts `agentctl-tool` parts that aren't in
        // the standard EnrichedPartState union.
        const p = part as unknown as AnyPart;
        if (p.type === "text") {
          return (
            <p className="whitespace-pre-wrap leading-relaxed">{p.text ?? ""}</p>
          );
        }
        if (p.type === "reasoning") {
          return <ReasoningBlock text={p.text ?? ""} />;
        }
        if (p.type === "agentctl-tool") {
          return (
            <ToolCard
              toolCallId={p.toolCallId ?? ""}
              toolName={p.toolName}
              argsText={p.argsText}
              result={p.result}
              status={p.status}
            />
          );
        }
        return null;
      }}
    </MessagePrimitive.Parts>
  );
}
