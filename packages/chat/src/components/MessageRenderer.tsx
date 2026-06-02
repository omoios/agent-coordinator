import type { ReactNode } from "react";
import { MarkdownRenderer } from "./markdown-renderer.js";
import { ReasoningBlock } from "./ReasoningBlock.js";
import { ToolCard } from "./ToolCard.js";
import { FileReadCard } from "./FileReadCard.js";
import { FileEditCard } from "./FileEditCard.js";
import { FileCreateCard } from "./FileCreateCard.js";
import { TerminalCard } from "./TerminalCard.js";
import { ActivityChip } from "./ActivityChip.js";
import { ErrorCard } from "./ErrorCard.js";
import { SkillLoadCard } from "./SkillLoadCard.js";
import { McpCallCard } from "./McpCallCard.js";
import { SubAgentCard } from "./SubAgentCard.js";
import { QuestionCard } from "./QuestionCard.js";
import { SearchResultCard } from "./SearchResultCard.js";
import { WebResultCard } from "./WebResultCard.js";

export interface AnyPart {
  type: string;
  text?: string;
  content?: string;
  toolCallId?: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
  language?: string;
  addedCount?: number;
  removedCount?: number;
  hunks?: { type: "added" | "removed" | "context"; content: string }[];
  command?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  durationMs?: number;
  summary?: string;
  details?: string[];
  message?: string;
  stack?: string;
  skillName?: string;
  description?: string;
  serverName?: string;
  args?: Record<string, unknown>;
  agentName?: string;
  question?: string;
  options?: { label: string; description?: string; recommended?: boolean }[];
  multiple?: boolean;
  pattern?: string;
  matchCount?: number;
  url?: string;
  query?: string;
  byteCount?: number;
}

interface Props {
  part: AnyPart;
}

export function MessageRenderer({ part }: Props): ReactNode {
  if (part.type === "text") {
    return <MarkdownRenderer content={part.text ?? part.content ?? ""} />;
  }
  if (part.type === "reasoning") {
    return <ReasoningBlock text={part.text ?? part.content ?? ""} />;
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
  if (part.type === "file-read") {
    return (
      <FileReadCard
        filePath={part.filePath ?? ""}
        startLine={part.startLine}
        endLine={part.endLine}
        language={part.language}
        content={part.content ?? ""}
      />
    );
  }
  if (part.type === "file-edit") {
    return (
      <FileEditCard
        filePath={part.filePath ?? ""}
        addedCount={part.addedCount ?? 0}
        removedCount={part.removedCount ?? 0}
        hunks={part.hunks ?? []}
      />
    );
  }
  if (part.type === "file-create") {
    return (
      <FileCreateCard
        filePath={part.filePath ?? ""}
        language={part.language}
      />
    );
  }
  if (part.type === "terminal") {
    return (
      <TerminalCard
        command={part.command ?? ""}
        stdout={part.stdout}
        stderr={part.stderr}
        exitCode={part.exitCode ?? 0}
        durationMs={part.durationMs}
      />
    );
  }
  if (part.type === "activity") {
    return (
      <ActivityChip
        summary={part.summary ?? ""}
        details={part.details ?? []}
      />
    );
  }
  if (part.type === "error") {
    return <ErrorCard message={part.message ?? ""} stack={part.stack} />;
  }
  if (part.type === "skill-load") {
    return (
      <SkillLoadCard
        skillName={part.skillName ?? ""}
        description={part.description}
      />
    );
  }
  if (part.type === "mcp-call") {
    return (
      <McpCallCard
        serverName={part.serverName ?? ""}
        toolName={part.toolName ?? ""}
        args={part.args ?? {}}
        result={part.result}
      />
    );
  }
  if (part.type === "sub-agent") {
    const subAgentStatuses = ["spawning", "running", "complete", "error"] as const;
    const status = subAgentStatuses.includes(
      part.status as (typeof subAgentStatuses)[number],
    )
      ? (part.status as (typeof subAgentStatuses)[number])
      : "running";
    return (
      <SubAgentCard
        agentName={part.agentName ?? ""}
        description={part.description ?? ""}
        status={status}
      />
    );
  }
  if (part.type === "question") {
    return (
      <QuestionCard
        question={part.question ?? ""}
        options={part.options ?? []}
        multiple={part.multiple}
      />
    );
  }
  if (part.type === "tool-call") {
    return <ToolCard toolCallId={part.toolCallId ?? ""} toolName={part.toolName} argsText={part.argsText} status={part.status ?? "running"} />;
  }
  if (part.type === "tool-result") {
    return <ToolCard toolCallId={part.toolCallId ?? ""} toolName={part.toolName} result={part.result} status="complete" />;
  }
  if (part.type === "search-result") {
    return <SearchResultCard toolName={(part.toolName as "grep" | "glob" | "list") ?? "grep"} pattern={part.pattern} path={part.filePath} result={part.result ?? ""} matchCount={part.matchCount} />;
  }
  if (part.type === "web-result") {
    return <WebResultCard toolName={(part.toolName as "webfetch" | "websearch") ?? "webfetch"} url={part.url} query={part.query} result={part.result ?? ""} byteCount={part.byteCount} />;
  }
  return null;
}
