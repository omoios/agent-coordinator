// React wrapper around @agent-coordinator/tool-renderers. The shared package
// decides the summary line and typed detail; this file picks Tailwind primitives
// to paint that detail.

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

interface Props {
  toolCallId: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

const STATUS_COLOR: Record<string, string> = {
  green: "text-emerald-400",
  red: "text-red-400",
  cyan: "text-cyan-400",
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
  const args = safeParse(tc.argsText);
  const renderer = renderers[tc.toolName ?? ""] ?? fallbackRenderer;
  const { summary, detail } = renderer(tc, args);
  const { glyph, color } = statusVisual(tc.status, !!tc.result);
  const colorClass = STATUS_COLOR[color] ?? "text-zinc-400";
  const canExpand = !!detail;

  return (
    <div className="my-1.5 rounded-lg border border-zinc-800 bg-zinc-900/40">
      <button
        type="button"
        onClick={() => canExpand && setExpanded((v) => !v)}
        disabled={!canExpand}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs disabled:cursor-default"
      >
        <span className={`font-mono ${colorClass}`}>{glyph}</span>
        <span className="text-zinc-500">🔧</span>
        <span className="flex-1 truncate font-mono text-zinc-300">
          {summary}
        </span>
        {canExpand && (
          <span className="text-zinc-500">{expanded ? "▾" : "▸"}</span>
        )}
      </button>
      {expanded && detail && (
        <div className="border-t border-zinc-800 px-3 py-2">
          <DetailView detail={detail} />
        </div>
      )}
    </div>
  );
}

function DetailView({ detail }: { detail: NonNullable<ToolDetail> }) {
  if (detail.kind === "content") {
    return (
      <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap text-xs text-zinc-400">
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
      {oldStr.split(/\r?\n/).map((l, i) => (
        <div key={`o${i}`} className="text-red-400">
          {`- ${l}`}
        </div>
      ))}
      {newStr.split(/\r?\n/).map((l, i) => (
        <div key={`n${i}`} className="text-emerald-400">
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
