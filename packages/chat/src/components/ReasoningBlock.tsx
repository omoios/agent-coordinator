import { useState } from "react";

/**
 * Live "thinking" indicator while text streams; collapsible block after.
 * Tracks expanded state per-instance — each message manages its own.
 */
export function ReasoningBlock({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  const stats = `${lines.length} line${lines.length === 1 ? "" : "s"} · ${text.length} chars`;

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-2 text-xs text-zinc-400 hover:text-zinc-200"
      >
        <span className="text-zinc-500">{expanded ? "▾" : "▸"}</span>
        <span className="font-medium uppercase tracking-wider">Reasoning</span>
        <span className="text-zinc-500">{stats}</span>
      </button>
      {expanded && (
        <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded border border-zinc-800 bg-zinc-900/50 p-3 text-xs text-zinc-300">
          {text}
        </pre>
      )}
    </div>
  );
}
