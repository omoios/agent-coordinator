import { useState } from "react";
import {
  fallbackRenderer,
  renderers,
  safeParse,
  statusVisual,
} from "@agent-coordinator/tool-renderers";
import type {
  ToolCallPart,
  ToolDetail,
} from "@agent-coordinator/tool-renderers";
import { FileReadCard } from "./FileReadCard.js";
import { FileEditCard } from "./FileEditCard.js";
import { FileCreateCard } from "./FileCreateCard.js";
import { TerminalCard } from "./TerminalCard.js";
import { SearchResultCard } from "./SearchResultCard.js";
import { WebResultCard } from "./WebResultCard.js";
import { SubAgentCard } from "./SubAgentCard.js";
import { SkillLoadCard } from "./SkillLoadCard.js";

interface Props {
  toolCallId: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

const STATUS_COLOR: Record<string, string> = {
  green: "text-emerald-400",
  red: "text-destructive",
  cyan: "text-primary",
  yellow: "text-amber-400",
};

const LANG_BY_EXT: Record<string, string> = {
  ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript",
  py: "python", rs: "rust", go: "go", rb: "ruby", java: "java", c: "c", cpp: "cpp",
  cs: "csharp", php: "php", swift: "swift", kt: "kotlin", json: "json", md: "markdown",
  sh: "bash", yml: "yaml", yaml: "yaml", toml: "toml", css: "css", html: "html", sql: "sql",
};

function langFromPath(p: string): string | undefined {
  if (!p.includes(".")) return undefined;
  const ext = p.split(".").pop()?.toLowerCase();
  return ext ? LANG_BY_EXT[ext] : undefined;
}

function grepMatchCount(result: string): number | undefined {
  const header = result.match(/^Found (\d+) match/);
  if (header) return Number(header[1]);
  const hits = result.split(/\r?\n/).filter((l) => /^\s*Line \d+:/.test(l)).length;
  return hits || undefined;
}

function nonEmptyLineCount(s: string): number {
  return s.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
}

export function ToolCard(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const tc: ToolCallPart = {
    type: "agentctl-tool",
    toolCallId: props.toolCallId,
    toolName: props.toolName,
    argsText: props.argsText,
    result: props.result,
    status: props.status,
  };
  const args = safeParse(tc.argsText) as Record<string, unknown>;
  const toolName = tc.toolName ?? "";

  if (toolName === "read" || toolName === "Read") {
    const filePath = String(
      args["filePath"] ?? args["file_path"] ?? args["file"] ?? args["path"] ?? "",
    );
    return <FileReadCard filePath={filePath} content={props.result ?? ""} />;
  }

  if (toolName === "edit" || toolName === "Edit") {
    const filePath = String(
      args["filePath"] ?? args["file_path"] ?? args["file"] ?? args["path"] ?? "",
    );
    const oldStr = String(
      args["oldString"] ?? args["old_string"] ?? args["oldStr"] ?? args["old"] ?? "",
    );
    const newStr = String(
      args["newString"] ?? args["new_string"] ?? args["newStr"] ?? args["new"] ?? "",
    );
    const oldLines = oldStr ? oldStr.split(/\r?\n/) : [];
    const newLines = newStr ? newStr.split(/\r?\n/) : [];
    const hunks: { type: "added" | "removed" | "context"; content: string }[] =
      oldStr || newStr
        ? [
            ...oldLines.map((l) => ({ type: "removed" as const, content: l })),
            ...newLines.map((l) => ({ type: "added" as const, content: l })),
          ]
        : [];
    return (
      <FileEditCard
        filePath={filePath}
        addedCount={newLines.filter(Boolean).length}
        removedCount={oldLines.filter(Boolean).length}
        hunks={hunks}
      />
    );
  }

  if (toolName === "write" || toolName === "Write") {
    const filePath = String(args["filePath"] ?? args["file_path"] ?? args["path"] ?? "");
    return <FileCreateCard filePath={filePath} language={langFromPath(filePath)} />;
  }

  if (toolName === "bash" || toolName === "Bash") {
    return (
      <TerminalCard
        command={String(args["command"] ?? args["cmd"] ?? "")}
        stdout={props.result ?? ""}
        exitCode={0}
      />
    );
  }

  if (
    toolName === "grep" || toolName === "glob" || toolName === "list" ||
    toolName === "Grep" || toolName === "Glob" || toolName === "List"
  ) {
    const kind = toolName.toLowerCase() as "grep" | "glob" | "list";
    const result = props.result ?? "";
    const matchCount =
      kind === "grep" ? grepMatchCount(result) : result.trim() ? nonEmptyLineCount(result) : 0;
    return (
      <SearchResultCard
        toolName={kind}
        pattern={typeof args["pattern"] === "string" ? (args["pattern"] as string) : undefined}
        path={String(args["path"] ?? args["filePath"] ?? "") || undefined}
        result={result}
        matchCount={matchCount}
      />
    );
  }

  if (
    toolName === "webfetch" || toolName === "websearch" ||
    toolName === "WebFetch" || toolName === "WebSearch"
  ) {
    const kind = toolName.toLowerCase() as "webfetch" | "websearch";
    const result = props.result ?? "";
    return (
      <WebResultCard
        toolName={kind}
        url={typeof args["url"] === "string" ? (args["url"] as string) : undefined}
        query={typeof args["query"] === "string" ? (args["query"] as string) : undefined}
        result={result}
        byteCount={result.length || undefined}
      />
    );
  }

  if (toolName === "task" || toolName === "Task") {
    const s = props.status ?? "";
    const taskStatus: "spawning" | "running" | "complete" | "error" =
      s === "completed" || s === "complete"
        ? "complete"
        : s === "error" || s === "failed"
          ? "error"
          : "running";
    return (
      <SubAgentCard
        agentName={String(
          args["subagent_type"] ?? args["subagentType"] ?? args["agentName"] ?? args["name"] ?? "subagent",
        )}
        description={String(args["description"] ?? args["prompt"] ?? "")}
        status={taskStatus}
      />
    );
  }

  if (toolName === "skill" || toolName === "Skill") {
    return (
      <SkillLoadCard
        skillName={String(args["name"] ?? args["skillName"] ?? "")}
        description={typeof args["description"] === "string" ? (args["description"] as string) : undefined}
      />
    );
  }

  const renderer = renderers[toolName] ?? fallbackRenderer;
  const { summary, detail } = renderer(tc, args);
  const { glyph, color } = statusVisual(tc.status, !!tc.result);
  const colorClass = STATUS_COLOR[color] ?? "text-muted-foreground";
  const canExpand = !!detail;

  return (
    <div className="surface my-1.5 overflow-hidden">
      <button
        type="button"
        onClick={() => canExpand && setExpanded((v) => !v)}
        disabled={!canExpand}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs disabled:cursor-default"
      >
        <span className={`font-mono ${colorClass}`}>{glyph}</span>
        <span className="text-muted-foreground">🔧</span>
        <span className="flex-1 truncate font-mono text-foreground">
          {summary}
        </span>
        {canExpand && (
          <span className="text-muted-foreground">{expanded ? "▾" : "▸"}</span>
        )}
      </button>
      {expanded && detail && (
        <div className="border-t border-border/60 px-3 py-2">
          <DetailView detail={detail} />
        </div>
      )}
    </div>
  );
}

function DetailView({ detail }: { detail: NonNullable<ToolDetail> }) {
  if (detail.kind === "content") {
    return (
      <pre className="recessed-well max-h-72 overflow-y-auto whitespace-pre-wrap p-2.5 text-xs text-muted-foreground">
        {truncate(detail.text)}
      </pre>
    );
  }
  if (detail.kind === "diff") {
    return <DiffView oldStr={detail.oldStr} newStr={detail.newStr} />;
  }
  return null;
}

function DiffView({ oldStr, newStr }: { oldStr: string; newStr: string }) {
  return (
    <pre className="max-h-72 overflow-y-auto text-xs leading-relaxed">
      {oldStr.split(/\r?\n/).map((l) => (
        <div key={`o-${l}`} className="text-destructive">
          {`- ${l}`}
        </div>
      ))}
      {newStr.split(/\r?\n/).map((l) => (
        <div key={`n-${l}`} className="text-emerald-400">
          {`+ ${l}`}
        </div>
      ))}
    </pre>
  );
}

const MAX_DETAIL_CHARS = 4000;
function truncate(text: string): string {
  if (text.length <= MAX_DETAIL_CHARS) return text;
  return text.slice(0, MAX_DETAIL_CHARS) + "\n…truncated";
}
