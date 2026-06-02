import { useState } from "react";

type SearchToolName = "grep" | "glob" | "list";

interface SearchResultCardProps {
  toolName: SearchToolName;
  pattern?: string;
  path?: string;
  result: string;
  matchCount?: number;
}

const TOOL_ICON: Record<SearchToolName, string> = {
  grep: "🔍",
  glob: "📂",
  list: "📋",
};

function buildSummary(
  toolName: SearchToolName,
  pattern?: string,
  path?: string,
  matchCount?: number,
): string {
  const parts: string[] = [toolName];
  if (pattern) parts.push(`'${pattern}'`);
  if (path) parts.push(`in ${path}`);
  if (matchCount !== undefined) parts.push(`· ${matchCount} match${matchCount === 1 ? "" : "es"}`);
  return parts.join(" ");
}

function HighlightedLine({ text, pattern }: { text: string; pattern?: string }) {
  if (!pattern) return <span>{text}</span>;
  try {
    const re = new RegExp(`(${pattern})`, "gi");
    const parts = text.split(re);
    let offset = 0;
    return (
      <>
        {parts.map((part) => {
          const key = `${offset}-${part.slice(0, 6)}`;
          offset += part.length;
          return re.test(part) ? (
            <mark key={key} className="bg-amber-500/20 text-amber-300 rounded-sm">
              {part}
            </mark>
          ) : (
            <span key={key}>{part}</span>
          );
        })}
      </>
    );
  } catch {
    return <span>{text}</span>;
  }
}

function isFilePath(token: string): boolean {
  return /^\.?\//.test(token) || /^[a-zA-Z0-9_\-./]+\.[a-z]{1,6}(:\d+)?$/.test(token);
}

function ResultBody({ result, pattern }: { result: string; pattern?: string }) {
  const lines = result.split("\n");
  return (
    <pre className="max-h-72 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap">
      {lines.map((line, i) => {
        const lineKey = `${i}-${line.slice(0, 8)}`;
        const pathMatch = line.match(/^([^:]+\.[a-z]{1,6})(:\d+)?(:.*)?$/);
        if (pathMatch && isFilePath(pathMatch[1])) {
          const [, filePart, linePart, rest] = pathMatch;
          return (
            <div key={lineKey}>
              <span className="font-mono text-primary">{filePart}</span>
              {linePart && <span className="font-mono text-muted-foreground">{linePart}</span>}
              {rest && <HighlightedLine text={rest} pattern={pattern} />}
            </div>
          );
        }
        return (
          <div key={lineKey} className="text-foreground">
            <HighlightedLine text={line} pattern={pattern} />
          </div>
        );
      })}
    </pre>
  );
}

export function SearchResultCard({
  toolName,
  pattern,
  path,
  result,
  matchCount,
}: SearchResultCardProps) {
  const [expanded, setExpanded] = useState(true);
  const icon = TOOL_ICON[toolName];
  const summary = buildSummary(toolName, pattern, path, matchCount);

  return (
    <div className="surface my-1.5 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs"
      >
        <span>{icon}</span>
        <span className="flex-1 truncate font-mono text-foreground">{summary}</span>
        <span className="text-muted-foreground">{expanded ? "▾" : "▸"}</span>
      </button>

      {expanded && (
        <div className="border-t border-border/60 px-3 py-2">
          <ResultBody result={result} pattern={pattern} />
        </div>
      )}
    </div>
  );
}
