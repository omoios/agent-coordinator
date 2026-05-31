import { useState } from "react";
import type { ReactNode } from "react";
import { File } from "@pierre/diffs/react";
import { usePierreTheme } from "../lib/use-pierre-theme.js";

/** react-markdown / streamdown pass code text as string children (possibly nested). */
function extractText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(extractText).join("");
  return "";
}

function languageFromClassName(className?: string): string | undefined {
  const match = /language-([\w-]+)/.exec(className ?? "");
  return match?.[1];
}

interface FencedCodeProps {
  className?: string;
  children?: ReactNode;
  /** Injectable for tests; defaults to the Clipboard API. */
  copyFn?: (text: string) => Promise<void>;
}

/**
 * Fenced markdown code blocks, rendered through @pierre/diffs `File` for
 * Shiki-backed highlighting that matches the diff/file cards. Streamdown owns
 * the prose; code is delegated here via the `code` component override.
 */
export function CodeBlock({ className, children, copyFn }: FencedCodeProps): ReactNode {
  const [copied, setCopied] = useState(false);
  const pierreTheme = usePierreTheme();
  const code = extractText(children).replace(/\n$/, "");
  const language = languageFromClassName(className);

  function handleCopy(): void {
    const write = copyFn ?? ((t: string) => navigator.clipboard.writeText(t));
    write(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="recessed-well my-3 w-full overflow-hidden">
      <div className="flex items-center justify-between border-b border-border/60 px-3 py-1.5">
        <span className="font-mono text-xs text-muted-foreground">{language ?? "text"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          aria-label="Copy code"
        >
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <div className="overflow-x-auto text-xs">
        <File
          disableWorkerPool
          file={{
            name: language ? `snippet.${language}` : "snippet.txt",
            contents: code,
            ...(language ? { lang: language as never } : {}),
          }}
          options={{ disableFileHeader: true, disableLineNumbers: true, ...pierreTheme }}
        />
      </div>
    </div>
  );
}

/** Inline `code` spans inside prose. */
export function InlineCode({ children }: { children?: ReactNode }): ReactNode {
  return <code className="code-pill text-foreground">{children}</code>;
}
