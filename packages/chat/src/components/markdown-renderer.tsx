import { useEffect, useState } from "react";
import { Streamdown } from "streamdown";
import type { Components, PluginConfig } from "streamdown";
import { math } from "@streamdown/math";
import { CodeBlock, InlineCode } from "./code-block.js";
import "katex/dist/katex.min.css";
import "streamdown/styles.css";

// Prose engine: streamdown. Code is delegated to @pierre/diffs via the `code`
// override, so the `@streamdown/code` Shiki plugin is intentionally NOT installed
// (Pierre owns code highlighting — avoids bundling two Shiki instances).
//
// `math` (KaTeX) is pure and SSR-safe, so it loads statically. `mermaid` pulls in
// the browser-only mermaid lib (which transitively requires Node's `tty` via
// `debug`) and renders diagrams against the DOM — so it is loaded client-side only
// to keep it out of Void's SSR worker bundle. Diagrams render after hydration.
const components: Components = {
  code: CodeBlock as Components["code"],
  inlineCode: InlineCode as Components["inlineCode"],
};

function useMarkdownPlugins(): PluginConfig {
  const [plugins, setPlugins] = useState<PluginConfig>({ math });

  useEffect(() => {
    let active = true;
    import("@streamdown/mermaid")
      .then((mod) => {
        if (active) setPlugins({ math, mermaid: mod.mermaid });
      })
      .catch(() => {
        // Mermaid is optional; prose/math/code still render without it.
      });
    return () => {
      active = false;
    };
  }, []);

  return plugins;
}

export function MarkdownRenderer({ content }: { content: string }) {
  const plugins = useMarkdownPlugins();
  return (
    <Streamdown
      mode="static"
      plugins={plugins}
      components={components}
      className="prose-content"
    >
      {content}
    </Streamdown>
  );
}

export function StreamingMarkdownRenderer({ content }: { content: string }) {
  const plugins = useMarkdownPlugins();
  return (
    <Streamdown
      mode="streaming"
      isAnimating
      plugins={plugins}
      components={components}
      className="prose-content"
    >
      {content}
    </Streamdown>
  );
}
