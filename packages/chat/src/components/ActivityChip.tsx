import { useState } from "react";

export interface ActivityChipProps {
  summary: string;
  details: string[];
}

export function ActivityChip({ summary, details }: ActivityChipProps) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails = details.length > 0;

  return (
    <div className="my-1 inline-flex flex-col">
      <button
        type="button"
        onClick={() => hasDetails && setExpanded((v) => !v)}
        disabled={!hasDetails}
        className="flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-border hover:text-foreground disabled:cursor-default"
        aria-expanded={expanded}
      >
        <span className="inline-block size-1.5 rounded-full bg-muted-foreground/60" />
        <span>{summary}</span>
        {hasDetails && (
          <span className="text-muted-foreground/70">{expanded ? "▾" : "▸"}</span>
        )}
      </button>

      {expanded && hasDetails && (
        <div
          className="surface mt-1 px-2.5 py-1.5"
          data-testid="details-list"
        >
          {details.map((item) => (
            <p
              key={item}
              className="py-0.5 text-[11px] text-muted-foreground leading-relaxed"
            >
              {item}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
