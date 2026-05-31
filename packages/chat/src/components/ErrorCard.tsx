import { useState } from "react";

export interface ErrorCardProps {
  message: string;
  stack?: string;
  severity?: "error" | "warning";
}

const SEVERITY_CONFIG = {
  error: {
    cardClass: "border-destructive/50 bg-destructive/10",
    headerClass: "border-destructive/30",
    iconClass: "text-destructive",
    labelClass: "text-destructive",
    icon: "✕",
  },
  warning: {
    cardClass: "border-amber-800/60 bg-amber-950/20",
    headerClass: "border-amber-800/40",
    iconClass: "text-amber-400",
    labelClass: "text-amber-300",
    icon: "⚠",
  },
} as const;

export function ErrorCard({ message, stack, severity = "error" }: ErrorCardProps) {
  const [stackExpanded, setStackExpanded] = useState(false);
  const config = SEVERITY_CONFIG[severity];

  return (
    <div
      className={`my-1.5 rounded-lg border ${config.cardClass}`}
      data-testid="error-card"
    >
      <div className={`flex items-start gap-2 px-3 py-2.5 ${stack ? `border-b ${config.headerClass}` : ""}`}>
        <span className={`mt-0.5 text-sm font-bold ${config.iconClass}`}>
          {config.icon}
        </span>
        <p className={`flex-1 text-xs font-medium ${config.labelClass}`}>
          {message}
        </p>
      </div>

      {stack && (
        <div>
          <button
            type="button"
            onClick={() => setStackExpanded((v) => !v)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-muted-foreground hover:text-foreground"
          >
            <span>{stackExpanded ? "▾" : "▸"}</span>
            <span>Stack trace</span>
          </button>
          {stackExpanded && (
            <pre
              className="max-h-56 overflow-y-auto px-3 pb-3 font-mono text-[11px] text-muted-foreground whitespace-pre-wrap"
              data-testid="stack-content"
            >
              {stack}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
