import React from "react";
import { Box, Text } from "ink";

export interface ToolCallPart {
  type: "agentctl-tool";
  toolCallId: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

export interface RenderResult {
  /** Always-visible one-line summary, prefixed with the tool icon by ToolCard. */
  summary: string;
  /** Block shown only when the user expands. */
  detail?: React.ReactNode;
}

export type ToolRenderer = (tc: ToolCallPart, args: Record<string, unknown>) => RenderResult;

function safeParse(text: string | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function basename(p: string): string {
  const ix = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return ix >= 0 ? p.slice(ix + 1) : p;
}

function lineCount(s: string | undefined): number {
  if (!s) return 0;
  return s.split(/\r?\n/).length;
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

export const renderers: Record<string, ToolRenderer> = {
  read: (tc, args) => {
    const file = asString(args.filePath ?? args.path ?? args.file);
    const lines = lineCount(tc.result);
    const sizeLabel = tc.result ? `${lines}L · ${tc.result.length}B` : "";
    return {
      summary: `read ${basename(file) || file}${sizeLabel ? `  ${sizeLabel}` : ""}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  write: (tc, args) => {
    const file = asString(args.filePath ?? args.path);
    const content = asString(args.content);
    const lines = lineCount(content);
    return {
      summary: `write ${basename(file) || file}${content ? `  +${lines}L` : ""}`,
      detail: content ? <ContentBlock text={content} /> : null,
    };
  },
  edit: (tc, args) => {
    const file = asString(args.filePath ?? args.path);
    const oldStr = asString(args.oldString ?? args.old_string);
    const newStr = asString(args.newString ?? args.new_string);
    const removed = oldStr ? lineCount(oldStr) : 0;
    const added = newStr ? lineCount(newStr) : 0;
    return {
      summary: `edit ${basename(file) || file}  −${removed} +${added}`,
      detail: (oldStr || newStr) ? <DiffBlock oldStr={oldStr} newStr={newStr} /> : null,
    };
  },
  bash: (tc, args) => {
    const cmd = asString(args.command);
    return {
      summary: `bash  ${truncate(cmd.replace(/\s+/g, " ").trim(), 80)}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  grep: (tc, args) => {
    const pattern = asString(args.pattern);
    const path = asString(args.path);
    const matches = tc.result ? tc.result.split(/\r?\n/).filter(Boolean).length : 0;
    return {
      summary: `grep ${truncate(pattern, 40)}${path ? ` in ${basename(path)}` : ""}${tc.result ? `  · ${matches} matches` : ""}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  glob: (tc, args) => {
    const pattern = asString(args.pattern);
    const matches = tc.result ? tc.result.split(/\r?\n/).filter(Boolean).length : 0;
    return {
      summary: `glob ${truncate(pattern, 60)}${tc.result ? `  · ${matches} files` : ""}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  list: (tc, args) => {
    const path = asString(args.path);
    const entries = tc.result ? tc.result.split(/\r?\n/).filter(Boolean).length : 0;
    return {
      summary: `list ${basename(path) || path || "."}${tc.result ? `  · ${entries} entries` : ""}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  webfetch: (tc, args) => {
    const url = asString(args.url);
    const sizeLabel = tc.result ? `  ${tc.result.length}B` : "";
    return {
      summary: `webfetch ${truncate(url, 70)}${sizeLabel}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  websearch: (tc, args) => {
    const query = asString(args.query);
    return {
      summary: `websearch ${truncate(query, 70)}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
  task: (tc, args) => {
    const description = asString(args.description ?? args.prompt);
    return {
      summary: `task  ${truncate(description, 70)}`,
      detail: tc.result ? <ContentBlock text={tc.result} /> : null,
    };
  },
};

export function fallbackRenderer(tc: ToolCallPart, args: Record<string, unknown>): RenderResult {
  const argSummary = Object.keys(args).length
    ? truncate(JSON.stringify(args), 80)
    : (tc.argsText ? truncate(tc.argsText, 80) : "");
  return {
    summary: `${tc.toolName ?? "tool"}${argSummary ? `  ${argSummary}` : ""}`,
    detail: tc.result ? <ContentBlock text={tc.result} /> : null,
  };
}

function ContentBlock({ text }: { text: string }) {
  // Cap at ~40 lines / 4000 chars so it doesn't blow the viewport even
  // when expanded; show a footer if anything was truncated.
  const MAX_LINES = 40;
  const MAX_CHARS = 4000;
  const lines = text.split(/\r?\n/);
  const truncatedLines = lines.length > MAX_LINES;
  const displayLines = truncatedLines ? lines.slice(0, MAX_LINES) : lines;
  let display = displayLines.join("\n");
  const truncatedChars = display.length > MAX_CHARS;
  if (truncatedChars) display = display.slice(0, MAX_CHARS);

  return (
    <Box flexDirection="column">
      <Text dimColor>{display}</Text>
      {(truncatedLines || truncatedChars) ? (
        <Text dimColor>
          {`… ${truncatedLines ? `${lines.length - MAX_LINES} more lines` : "truncated"}`}
        </Text>
      ) : null}
    </Box>
  );
}

function DiffBlock({ oldStr, newStr }: { oldStr: string; newStr: string }) {
  const oldLines = oldStr.split(/\r?\n/);
  const newLines = newStr.split(/\r?\n/);
  return (
    <Box flexDirection="column">
      {oldLines.map((l, i) => (
        <Text key={`o${i}`} color="red">{`- ${l}`}</Text>
      ))}
      {newLines.map((l, i) => (
        <Text key={`n${i}`} color="green">{`+ ${l}`}</Text>
      ))}
    </Box>
  );
}

function statusVisual(status: string | undefined, hasOutput: boolean): { glyph: string; color: string } {
  if (status === "output-available" || hasOutput) return { glyph: "✓", color: "green" };
  if (status === "error" || status === "failed") return { glyph: "✗", color: "red" };
  if (status === "input-streaming") return { glyph: "…", color: "cyan" };
  return { glyph: "…", color: "yellow" };
}

export function ToolCard({
  tc,
  expanded,
}: {
  tc: ToolCallPart;
  expanded: boolean;
}) {
  const args = safeParse(tc.argsText);
  const renderer = renderers[tc.toolName ?? ""] ?? fallbackRenderer;
  const { summary, detail } = renderer(tc, args);
  const { glyph, color } = statusVisual(tc.status, !!tc.result);

  return (
    <Box flexDirection="column">
      <Box>
        <Text color={color}>{glyph} </Text>
        <Text bold color="magenta">🔧 </Text>
        <Text>{summary}</Text>
      </Box>
      {expanded && detail ? (
        <Box marginLeft={4} marginTop={0} marginBottom={1}>{detail}</Box>
      ) : null}
    </Box>
  );
}
