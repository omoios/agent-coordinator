import { useState } from "react";

type WebToolName = "webfetch" | "websearch";

interface WebResultCardProps {
  toolName: WebToolName;
  url?: string;
  query?: string;
  result: string;
  byteCount?: number;
}

const TOOL_ICON: Record<WebToolName, string> = {
  webfetch: "🌐",
  websearch: "🔎",
};

const TRUNCATE_CHARS = 500;

function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  return `${(n / 1024).toFixed(1)}KB`;
}

function buildSummary(
  toolName: WebToolName,
  url?: string,
  query?: string,
  byteCount?: number,
): string {
  const parts: string[] = [toolName];
  if (url) parts.push(url);
  else if (query) parts.push(`"${query}"`);
  if (byteCount !== undefined) parts.push(`· ${formatBytes(byteCount)}`);
  return parts.join(" ");
}

const URL_RE = /https?:\/\/[^\s"')>]+/g;

function TextWithLinks({ text }: { text: string }) {
  const segments: Array<{ type: "text" | "url"; value: string }> = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    if (match.index > last) {
      segments.push({ type: "text", value: text.slice(last, match.index) });
    }
    segments.push({ type: "url", value: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    segments.push({ type: "text", value: text.slice(last) });
  }
  return (
    <>
      {segments.map((seg) =>
        seg.type === "url" ? (
          <a
            key={seg.value}
            href={seg.value}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline decoration-primary/40 hover:decoration-primary"
          >
            {seg.value}
          </a>
        ) : (
          <span key={`t-${seg.value.slice(0, 12)}`}>{seg.value}</span>
        ),
      )}
    </>
  );
}

export function WebResultCard({
  toolName,
  url,
  query,
  result,
  byteCount,
}: WebResultCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [cardOpen, setCardOpen] = useState(true);

  const isTruncated = result.length > TRUNCATE_CHARS;
  const displayText = isTruncated && !expanded ? result.slice(0, TRUNCATE_CHARS) + "…" : result;
  const summary = buildSummary(toolName, url, query, byteCount);
  const icon = TOOL_ICON[toolName];

  return (
    <div className="surface my-1.5 overflow-hidden">
      <button
        type="button"
        onClick={() => setCardOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs"
      >
        <span>{icon}</span>
        <span className="flex-1 truncate font-mono text-foreground">{summary}</span>
        <span className="text-muted-foreground">{cardOpen ? "▾" : "▸"}</span>
      </button>

      {cardOpen && (
        <div className="border-t border-border/60 px-3 py-2 space-y-1.5">
          <p className="whitespace-pre-wrap text-xs text-foreground leading-relaxed">
            <TextWithLinks text={displayText} />
          </p>
          {isTruncated && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="text-[10px] text-primary hover:text-primary/80"
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
