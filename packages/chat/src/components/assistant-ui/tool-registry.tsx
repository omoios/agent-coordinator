import { makeAssistantToolUI } from "@assistant-ui/react";
import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import { FileReadCard } from "../FileReadCard.js";
import { FileEditCard } from "../FileEditCard.js";
import { FileCreateCard } from "../FileCreateCard.js";
import { TerminalCard } from "../TerminalCard.js";
import { SearchResultCard } from "../SearchResultCard.js";
import { WebResultCard } from "../WebResultCard.js";
import { SubAgentCard } from "../SubAgentCard.js";
import { SkillLoadCard } from "../SkillLoadCard.js";
import { QuestionCard } from "../QuestionCard.js";
import { McpCallCard } from "../McpCallCard.js";
import { ActivityChip } from "../ActivityChip.js";
import { ErrorCard } from "../ErrorCard.js";
import { ToolCard } from "../ToolCard.js";

/**
 * assistant-ui tool-UI registry — the native replacement for the old
 * MessageRenderer `switch (part.type)` dispatch.
 *
 * Each entry is a thin wrapper that maps assistant-ui's
 * `ToolCallMessagePartProps` ({ toolName, args, result, argsText, status })
 * onto an existing card. The framework owns container creation + streaming
 * updates; these wrappers are pure presentation.
 *
 * Tool names match the real OpenCode bridge (Read/Edit/Write/Bash/Grep/…),
 * so the demo/mock data shape and production data shape are identical.
 */

type Args = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function ReadTool({ args, result }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  return (
    <FileReadCard
      filePath={str(a.file_path ?? a.path ?? a.filePath)}
      content={str(result) || str(a.content)}
      startLine={typeof a.startLine === "number" ? a.startLine : undefined}
      endLine={typeof a.endLine === "number" ? a.endLine : undefined}
      language={typeof a.language === "string" ? a.language : undefined}
    />
  );
}

function EditTool({ args }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  const hunks = Array.isArray(a.hunks)
    ? (a.hunks as { type: "added" | "removed" | "context"; content: string }[])
    : [];
  return (
    <FileEditCard
      filePath={str(a.file_path ?? a.path ?? a.filePath)}
      addedCount={typeof a.addedCount === "number" ? a.addedCount : 0}
      removedCount={typeof a.removedCount === "number" ? a.removedCount : 0}
      hunks={hunks}
    />
  );
}

function WriteTool({ args }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  return (
    <FileCreateCard
      filePath={str(a.file_path ?? a.path ?? a.filePath)}
      language={typeof a.language === "string" ? a.language : undefined}
    />
  );
}

function BashTool({ args, result }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  return (
    <TerminalCard
      command={str(a.command ?? a.cmd)}
      stdout={str(a.stdout) || str(result)}
      stderr={typeof a.stderr === "string" ? a.stderr : undefined}
      exitCode={typeof a.exitCode === "number" ? a.exitCode : 0}
      durationMs={typeof a.durationMs === "number" ? a.durationMs : undefined}
    />
  );
}

function makeSearchTool(toolName: "grep" | "glob" | "list") {
  return function SearchTool({ args, result }: ToolCallMessagePartProps) {
    const a = (args ?? {}) as Args;
    return (
      <SearchResultCard
        toolName={toolName}
        pattern={typeof a.pattern === "string" ? a.pattern : undefined}
        path={str(a.path ?? a.file_path ?? a.filePath) || undefined}
        result={str(result) || str(a.result)}
        matchCount={typeof a.matchCount === "number" ? a.matchCount : undefined}
      />
    );
  };
}

function makeWebTool(toolName: "webfetch" | "websearch") {
  return function WebTool({ args, result }: ToolCallMessagePartProps) {
    const a = (args ?? {}) as Args;
    return (
      <WebResultCard
        toolName={toolName}
        url={typeof a.url === "string" ? a.url : undefined}
        query={typeof a.query === "string" ? a.query : undefined}
        result={str(result) || str(a.result)}
        byteCount={typeof a.byteCount === "number" ? a.byteCount : undefined}
      />
    );
  };
}

function TaskTool({ args }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  const status = str(a.status);
  const safeStatus = (["spawning", "running", "complete", "error"].includes(status)
    ? status
    : "running") as "spawning" | "running" | "complete" | "error";
  return (
    <SubAgentCard
      agentName={str(a.agentName ?? a.name)}
      description={str(a.description)}
      status={safeStatus}
    />
  );
}

function SkillTool({ args }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  return (
    <SkillLoadCard
      skillName={str(a.skillName ?? a.name)}
      description={typeof a.description === "string" ? a.description : undefined}
    />
  );
}

function AskQuestionTool({ args, status, addResult }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  const options = Array.isArray(a.options)
    ? (a.options as { label: string; description?: string; recommended?: boolean }[])
    : [];
  // Human-in-the-loop: only submit back into the thread while the tool is
  // actually awaiting input. On a replayed/complete question, the card is
  // read-only (no-op submit) so the demo doesn't throw.
  const onsubmit =
    status?.type === "requires-action"
      ? (selected: string[]) => addResult({ selected } as never)
      : undefined;
  return (
    <QuestionCard
      question={str(a.question)}
      options={options}
      multiple={a.multiple === true}
      onsubmit={onsubmit}
    />
  );
}

function ActivityTool({ args }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  return (
    <ActivityChip
      summary={str(a.summary)}
      details={Array.isArray(a.details) ? (a.details as string[]) : []}
    />
  );
}

function ErrorTool({ args }: ToolCallMessagePartProps) {
  const a = (args ?? {}) as Args;
  return (
    <ErrorCard
      message={str(a.message)}
      stack={typeof a.stack === "string" ? a.stack : undefined}
      severity={a.severity === "warning" ? "warning" : "error"}
    />
  );
}

/**
 * Fallback for tools without a dedicated card. MCP tools (named
 * `mcp__<server>__<tool>`) render as McpCallCard; everything else uses the
 * generic ToolCard.
 */
function ToolFallback(props: ToolCallMessagePartProps) {
  const { toolName, args, argsText, result, toolCallId, status } = props;
  const a = (args ?? {}) as Args;

  if (toolName?.startsWith("mcp__")) {
    const segments = toolName.split("__");
    const serverName = str(a.serverName) || segments[1] || "mcp";
    const mcpToolName = str(a.toolName) || segments.slice(2).join("__") || toolName;
    const { serverName: _s, toolName: _t, ...rest } = a;
    return (
      <McpCallCard
        serverName={serverName}
        toolName={mcpToolName}
        args={rest}
        result={typeof result === "string" ? result : undefined}
      />
    );
  }

  return (
    <ToolCard
      toolCallId={toolCallId ?? ""}
      toolName={toolName}
      argsText={argsText}
      result={typeof result === "string" ? result : undefined}
      status={status?.type}
    />
  );
}

// Idiomatic registration: each tool UI is a `makeAssistantToolUI` component
// that self-registers its renderer with the runtime when mounted. Rendering
// `<ToolUIRegistry />` once inside AssistantRuntimeProvider wires them all.
// MCP (`mcp__*`) and unknown tools have no exact name, so they stay on the
// Parts-level `ToolFallback`.
const TOOL_UIS = [
  makeAssistantToolUI({ toolName: "Read", render: ReadTool }),
  makeAssistantToolUI({ toolName: "Edit", render: EditTool }),
  makeAssistantToolUI({ toolName: "Write", render: WriteTool }),
  makeAssistantToolUI({ toolName: "Bash", render: BashTool }),
  makeAssistantToolUI({ toolName: "Grep", render: makeSearchTool("grep") }),
  makeAssistantToolUI({ toolName: "Glob", render: makeSearchTool("glob") }),
  makeAssistantToolUI({ toolName: "List", render: makeSearchTool("list") }),
  makeAssistantToolUI({ toolName: "WebFetch", render: makeWebTool("webfetch") }),
  makeAssistantToolUI({ toolName: "WebSearch", render: makeWebTool("websearch") }),
  makeAssistantToolUI({ toolName: "Task", render: TaskTool }),
  makeAssistantToolUI({ toolName: "Skill", render: SkillTool }),
  makeAssistantToolUI({ toolName: "AskUserQuestion", render: AskQuestionTool }),
  makeAssistantToolUI({ toolName: "Activity", render: ActivityTool }),
  makeAssistantToolUI({ toolName: "Error", render: ErrorTool }),
];

/**
 * Registers every named tool UI with the runtime. Render once inside
 * `AssistantRuntimeProvider` (alongside `<Thread />`). Renders nothing.
 */
export function ToolUIRegistry() {
  return (
    <>
      {TOOL_UIS.map((ToolUI, i) => (
        <ToolUI key={i} />
      ))}
    </>
  );
}

/** Parts-level fallback for tools without a dedicated registered UI. */
export { ToolFallback };
