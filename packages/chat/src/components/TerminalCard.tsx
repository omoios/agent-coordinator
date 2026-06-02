import { useState } from "react";

interface TerminalCardProps {
  command: string;
  stdout?: string;
  stderr?: string;
  exitCode: number;
  durationMs?: number;
}

const COLLAPSE_LINE_THRESHOLD = 50;

export function TerminalCard({
  command,
  stdout,
  stderr,
  exitCode,
  durationMs,
}: TerminalCardProps) {
  const stdoutLines = stdout ? stdout.split("\n").length : 0;
  const isLong = stdoutLines > COLLAPSE_LINE_THRESHOLD;
  const [expanded, setExpanded] = useState(!isLong);

  const hasBody = !!stdout || !!stderr;
  const exitOk = exitCode === 0;

  return (
    <div className="recessed-well my-1.5">
      <button
        type="button"
        onClick={() => hasBody && setExpanded((v) => !v)}
        disabled={!hasBody}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs disabled:cursor-default"
      >
        <span className="text-muted-foreground">$</span>
        <span className="flex-1 truncate font-mono text-foreground">{command}</span>
        {durationMs !== undefined && (
          <span className="text-muted-foreground/70">took {durationMs}ms</span>
        )}
        <span
          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
            exitOk
              ? "bg-emerald-500/15 text-emerald-400"
              : "bg-destructive/15 text-destructive"
          }`}
        >
          {exitCode}
        </span>
        {hasBody && (
          <span className="text-muted-foreground/70">{expanded ? "▾" : "▸"}</span>
        )}
      </button>

      {expanded && hasBody && (
        <div className="space-y-2 border-t border-border/60 px-3 py-2">
          {stdout && (
            <pre className="max-h-[300px] overflow-y-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-muted-foreground">
              {stdout}
            </pre>
          )}
          {stderr && (
            <pre className="max-h-[300px] overflow-y-auto whitespace-pre-wrap rounded bg-destructive/10 px-2 py-1.5 font-mono text-xs leading-relaxed text-destructive">
              {stderr}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
