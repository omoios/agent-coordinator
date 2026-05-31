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
    const filePath = (args["file_path"] ?? args["file"] ?? args["path"] ?? props.argsText ?? "") as string;
    const content = props.result ?? "";
    const startLine = typeof args["offset"] === "number" ? args["offset"] : undefined;
    return (
      <FileReadCard
        filePath={filePath}
        content={content}
        startLine={startLine}
      />
    );
  }

  if (toolName === "edit" || toolName === "Edit") {
    const filePath = (args["file_path"] ?? args["file"] ?? args["path"] ?? "") as string;
    const oldStr = (args["old_string"] ?? args["oldStr"] ?? args["old"] ?? "") as string;
    const newStr = (args["new_string"] ?? args["newStr"] ?? args["new"] ?? "") as string;
    const oldLines = String(oldStr).split(/\r?\n/);
    const newLines = String(newStr).split(/\r?\n/);
    const hunks: { type: "added" | "removed" | "context"; content: string }[] = [
      ...oldLines.map((l) => ({ type: "removed" as const, content: l })),
      ...newLines.map((l) => ({ type: "added" as const, content: l })),
    ];
    return (
      <FileEditCard
        filePath={filePath}
        addedCount={newLines.filter(Boolean).length}
        removedCount={oldLines.filter(Boolean).length}
        hunks={hunks}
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
