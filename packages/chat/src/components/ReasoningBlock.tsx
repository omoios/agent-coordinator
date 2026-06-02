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
        className="flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="text-primary/80">◇</span>
        <span className="font-medium">Reasoning</span>
        <span className="text-muted-foreground/70">{stats}</span>
        <span className="text-muted-foreground/70">{expanded ? "▾" : "▸"}</span>
      </button>
      {expanded && (
        <pre className="recessed-well mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap p-3 text-xs text-muted-foreground">
          {text}
        </pre>
      )}
    </div>
  );
}
