import { useState, useRef } from "react";
import type { ReactNode } from "react";
import type { CodeComponentProps } from "@deltakit/markdown";

interface CodeBlockProps extends CodeComponentProps {
  children: ReactNode;
  copyFn?: (text: string) => Promise<void>;
}

export function CodeBlock({ language, children, inline, copyFn }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const codeRef = useRef<HTMLElement>(null);

  if (inline) {
    return (
      <code className="px-1 py-0.5 rounded bg-neutral-800 text-neutral-200 font-mono text-sm">
        {children}
      </code>
    );
  }

  function handleCopy() {
    const text = codeRef.current?.textContent ?? "";
    const write = copyFn ?? ((t: string) => navigator.clipboard.writeText(t));
    write(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="my-3 rounded-lg border border-neutral-800 bg-neutral-900 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-neutral-800">
        <span className="text-xs font-mono text-neutral-400">
          {language ?? "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="text-xs text-neutral-400 hover:text-neutral-200 transition-colors"
          aria-label="Copy code"
        >
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-sm leading-relaxed">
        <code ref={codeRef} className="font-mono text-neutral-100">
          {children}
        </code>
      </pre>
    </div>
  );
}
