import { StreamingMarkdown, Markdown } from "@deltakit/markdown";
import type { ComponentOverrides } from "@deltakit/markdown";
import { CodeBlock } from "./code-block";

const markdownComponents: ComponentOverrides = { code: CodeBlock };

export function StreamingMarkdownRenderer({ content }: { content: string }) {
  return (
    <StreamingMarkdown
      content={content}
      components={markdownComponents}
      className="prose-content"
    />
  );
}

export function MarkdownRenderer({ content }: { content: string }) {
  return (
    <Markdown
      content={content}
      components={markdownComponents}
      className="prose-content"
    />
  );
}
