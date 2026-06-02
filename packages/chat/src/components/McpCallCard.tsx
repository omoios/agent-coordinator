import { useState } from "react";

export interface McpCallCardProps {
  serverName: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: string;
}

export function McpCallCard({ serverName, toolName, args, result }: McpCallCardProps) {
  const [argsExpanded, setArgsExpanded] = useState(false);
  const hasArgs = Object.keys(args).length > 0;

  return (
    <div className="surface my-1.5 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2">
        <span>⚡</span>
        <span className="flex-1 truncate font-mono text-xs text-foreground">
          MCP: {serverName}.{toolName}
        </span>
      </div>

      {hasArgs && (
        <div className="border-t border-border/60">
          <button
            type="button"
            onClick={() => setArgsExpanded((v) => !v)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-muted-foreground hover:text-foreground"
          >
            <span>{argsExpanded ? "▾" : "▸"}</span>
            <span>Arguments</span>
          </button>
          {argsExpanded && (
            <pre
              className="recessed-well mx-3 mb-2 max-h-48 overflow-y-auto p-2.5 text-[11px] text-muted-foreground"
              data-testid="args-content"
            >
              {JSON.stringify(args, null, 2)}
            </pre>
          )}
        </div>
      )}

      {result && (
        <div className="border-t border-border/60 px-3 py-2">
          <p className="mb-1 text-[11px] text-muted-foreground">Result</p>
          <pre className="recessed-well max-h-48 overflow-y-auto whitespace-pre-wrap p-2.5 font-mono text-[11px] text-foreground">
            {result}
          </pre>
        </div>
      )}
    </div>
  );
}
