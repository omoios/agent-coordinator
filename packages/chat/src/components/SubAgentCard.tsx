import { useState } from "react";

export interface SubAgentCardProps {
  agentName: string;
  description: string;
  status: "spawning" | "running" | "complete" | "error";
}

const STATUS_CONFIG = {
  spawning: { label: "Spawning", badgeClass: "text-amber-400" },
  running: { label: "Running", badgeClass: "text-primary" },
  complete: { label: "Complete", badgeClass: "text-emerald-400" },
  error: { label: "Error", badgeClass: "text-destructive" },
} as const;

const DOT_DELAYS = ["0s", "0.2s", "0.4s"];

function StatusIndicator({ status }: { status: SubAgentCardProps["status"] }) {
  if (status === "spawning") {
    return (
      <span className="flex items-center gap-0.5">
        {DOT_DELAYS.map((delay) => (
          <span
            key={delay}
            className="inline-block size-1.5 rounded-full bg-amber-400"
            style={{
              animation: "pulse 1.2s ease-in-out infinite",
              animationDelay: delay,
            }}
          />
        ))}
      </span>
    );
  }
  if (status === "running") {
    return (
      <span
        className="inline-block size-3.5 rounded-full border-2 border-primary border-t-transparent"
        style={{ animation: "spin 0.8s linear infinite" }}
      />
    );
  }
  if (status === "complete") {
    return <span className="text-emerald-400">✓</span>;
  }
  return <span className="text-destructive">✕</span>;
}

export function SubAgentCard({ agentName, description, status }: SubAgentCardProps) {
  const [expanded, setExpanded] = useState(true);
  // `status` is typed but can arrive as an unrecognized value at runtime
  // (e.g. SDK statuses like "input-available"). Normalize rather than crash.
  const safeStatus = status in STATUS_CONFIG ? status : "running";
  const config = STATUS_CONFIG[safeStatus];

  // No background, no border box, no icon — just a divider line and the row.
  return (
    <div className="my-1.5 w-full border-t border-border/60 pt-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 text-left text-xs"
      >
        <span className="flex-1 truncate font-medium text-foreground">
          {agentName}
        </span>
        <span
          className={`flex items-center gap-1.5 text-[10px] font-medium ${config.badgeClass}`}
          data-testid="status-badge"
        >
          <StatusIndicator status={safeStatus} />
          {config.label}
        </span>
        <span className="text-muted-foreground">{expanded ? "▾" : "▸"}</span>
      </button>
      {expanded && (
        <p className="mt-1.5 text-xs text-muted-foreground">{description}</p>
      )}
    </div>
  );
}
