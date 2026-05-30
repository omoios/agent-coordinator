// Part-type dispatcher — surfaces text, reasoning, and tool parts within
// an assistant message. The existing assistant-ui integration provides the
// part enumeration; this file decides what React node each part becomes.

import type { ReactNode } from "react";
import { MarkdownRenderer } from "./markdown-renderer.js";
import { ReasoningBlock } from "./ReasoningBlock.js";
import { ToolCard } from "./ToolCard.js";

interface AnyPart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

interface Props {
  part: AnyPart;
}

export function MessageRenderer({ part }: Props): ReactNode {
  if (part.type === "text") {
    return <MarkdownRenderer content={part.text ?? ""} />;
  }
  if (part.type === "reasoning") {
    return <ReasoningBlock text={part.text ?? ""} />;
  }
  if (part.type === "agentctl-tool") {
    return (
      <ToolCard
        toolCallId={part.toolCallId ?? ""}
        toolName={part.toolName}
        argsText={part.argsText}
        result={part.result}
        status={part.status}
      />
    );
  }
  return null;
}
