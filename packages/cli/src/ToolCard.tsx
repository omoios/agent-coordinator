// Ink-flavored wrapper around @agent-coordinator/tool-renderers. The
// shared package decides what each tool's summary line and `detail`
// payload look like; this file picks the Ink primitives (Box / Text)
// to actually paint that detail.

import React from "react";
import { Box, Text } from "ink";
import {
  fallbackRenderer as sharedFallback,
  renderers as sharedRenderers,
  safeParse,
  statusVisual,
  type RenderResult,
  type ToolCallPart,
  type ToolDetail,
} from "@agent-coordinator/tool-renderers";

// Re-exports so existing CLI test imports (`from "../src/ToolCard.js"`)
// keep working unchanged.
export type { ToolCallPart, ToolDetail, RenderResult } from "@agent-coordinator/tool-renderers";
export { renderers, fallbackRenderer } from "@agent-coordinator/tool-renderers";

function ContentBlock({ text }: { text: string }) {
  // Cap at ~40 lines / 4000 chars so the expanded card doesn't blow the
  // viewport. Show a footer if anything was truncated.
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
      {truncatedLines || truncatedChars ? (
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

function renderDetail(detail: ToolDetail): React.ReactNode {
  if (!detail) return null;
  if (detail.kind === "content") return <ContentBlock text={detail.text} />;
  if (detail.kind === "diff") return <DiffBlock oldStr={detail.oldStr} newStr={detail.newStr} />;
  return null;
}

export function ToolCard({
  tc,
  expanded,
}: {
  tc: ToolCallPart;
  expanded: boolean;
}) {
  const args = safeParse(tc.argsText);
  const renderer = sharedRenderers[tc.toolName ?? ""] ?? sharedFallback;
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
        <Box marginLeft={4} marginTop={0} marginBottom={1}>
          {renderDetail(detail)}
        </Box>
      ) : null}
    </Box>
  );
}
