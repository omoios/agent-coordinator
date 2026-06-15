import { useState, useRef } from "react";
import { File } from "@pierre/diffs/react";
import { usePierreTheme } from "../lib/use-pierre-theme.js";
import { parseFileRead } from "../lib/parse-tool-output.js";

interface Props {
  filePath: string;
  startLine?: number;
  endLine?: number;
  language?: string;
  content: string;
}

export function FileReadCard({ filePath, startLine, endLine, language, content }: Props) {
  const [copied, setCopied] = useState(false);
  const pierreTheme = usePierreTheme();

  // OpenCode's Read tool wraps its result in an XML envelope with per-line
  // "N: " prefixes. Strip both so the editor renders clean code with a single
  // gutter (no double numbering), and surface the real path + line range in the
  // header. Clean input round-trips unchanged.
  const parsed = parseFileRead(content);
  const code = parsed.content;
  const displayPath = filePath || parsed.path || "";
  const from = parsed.startLine ?? startLine;
  const to = parsed.endLine ?? endLine;

  const contentRef = useRef<string>(code);
  contentRef.current = code;

  function handleCopy() {
    navigator.clipboard.writeText(contentRef.current);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="surface my-1.5 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5">
        <span className="text-xs text-muted-foreground">📄</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={displayPath}>
          {displayPath}
        </span>
        {from != null && to != null && (
          <span className="shrink-0 text-xs text-muted-foreground">
            Lines {from}–{to}
          </span>
        )}
        {language && (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
            {language}
          </span>
        )}
        <button
          type="button"
          onClick={handleCopy}
          className="shrink-0 text-xs text-muted-foreground transition-colors hover:text-foreground"
          aria-label="Copy content"
        >
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>

      <div className="overflow-x-auto overflow-y-auto max-h-72 text-xs">
        <File
          disableWorkerPool
          file={{
            name: displayPath,
            contents: code,
            ...(language ? { lang: language as never } : {}),
          }}
          options={{ ...pierreTheme, disableFileHeader: true }}
        />
      </div>
    </div>
  );
}
