import { useState } from "react";
import { PatchDiff } from "@pierre/diffs/react";
import { usePierreTheme } from "../lib/use-pierre-theme.js";

type HunkType = "added" | "removed" | "context";

interface Hunk {
  type: HunkType;
  content: string;
}

interface Props {
  filePath: string;
  addedCount: number;
  removedCount: number;
  hunks: Hunk[];
}

const COLLAPSE_THRESHOLD = 20;

function buildUnifiedPatch(filePath: string, hunks: Hunk[]): string {
  const lines: string[] = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -1,${hunks.filter((h) => h.type !== "added").length} +1,${hunks.filter((h) => h.type !== "removed").length} @@`,
  ];
  for (const hunk of hunks) {
    const prefix = hunk.type === "added" ? "+" : hunk.type === "removed" ? "-" : " ";
    for (const line of hunk.content.split(/\r?\n/)) {
      lines.push(`${prefix}${line}`);
    }
  }
  return lines.join("\n");
}

export function FileEditCard({ filePath, addedCount, removedCount, hunks }: Props) {
  const [expanded, setExpanded] = useState(hunks.length <= COLLAPSE_THRESHOLD);
  const pierreTheme = usePierreTheme();
  const patch = buildUnifiedPatch(filePath, hunks);

  return (
    <div className="surface my-1.5 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 border-b border-border/60 px-3 py-1.5 text-left"
      >
        <span className="text-xs text-muted-foreground">✏️</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={filePath}>
          {filePath}
        </span>
        <span className="shrink-0 font-mono text-xs text-emerald-400">+{addedCount}</span>
        <span className="shrink-0 font-mono text-xs text-muted-foreground">/</span>
        <span className="shrink-0 font-mono text-xs text-destructive">-{removedCount}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{expanded ? "▾" : "▸"}</span>
      </button>

      {expanded && (
        <div className="overflow-x-auto overflow-y-auto max-h-72 text-xs">
          <PatchDiff disableWorkerPool patch={patch} options={pierreTheme} />
        </div>
      )}
    </div>
  );
}
