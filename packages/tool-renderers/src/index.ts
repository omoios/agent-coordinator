// Surface-agnostic per-tool summary renderers. The CLI plugs in Ink
// primitives for the detail block; the web app plugs in React DOM
// primitives. The renderer itself only knows how to produce a
// summary string and a typed `detail` description.

export interface ToolCallPart {
  type: "agentctl-tool";
  toolCallId: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

/** A small typed description of what should be expanded under the summary. */
export type ToolDetail =
  | { kind: "content"; text: string }
  | { kind: "diff"; oldStr: string; newStr: string }
  | null;

export interface RenderResult {
  /** Always-visible one-line summary, prefixed with the tool icon by the consumer. */
  summary: string;
  /** Block shown only when the consumer surfaces it (e.g. user expands the card). */
  detail: ToolDetail;
}

export type ToolRenderer = (
  tc: ToolCallPart,
  args: Record<string, unknown>,
) => RenderResult;

export function safeParse(text: string | undefined): Record<string, unknown> {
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
  // Drop a single trailing newline so "a\nb\n" counts as 2 lines, not 3.
  const normalized = s.replace(/\r?\n$/, "");
  return normalized.split(/\r?\n/).length;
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
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  write: (tc, args) => {
    const file = asString(args.filePath ?? args.path);
    const content = asString(args.content);
    const lines = lineCount(content);
    return {
      summary: `write ${basename(file) || file}${content ? `  +${lines}L` : ""}`,
      detail: content ? { kind: "content", text: content } : null,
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
      detail: oldStr || newStr ? { kind: "diff", oldStr, newStr } : null,
    };
  },
  bash: (tc, args) => {
    const cmd = asString(args.command);
    return {
      summary: `bash  ${truncate(cmd.replace(/\s+/g, " ").trim(), 80)}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  grep: (tc, args) => {
    const pattern = asString(args.pattern);
    const path = asString(args.path);
    const matches = tc.result ? tc.result.split(/\r?\n/).filter(Boolean).length : 0;
    return {
      summary: `grep ${truncate(pattern, 40)}${path ? ` in ${basename(path)}` : ""}${tc.result ? `  · ${matches} matches` : ""}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  glob: (tc, args) => {
    const pattern = asString(args.pattern);
    const matches = tc.result ? tc.result.split(/\r?\n/).filter(Boolean).length : 0;
    return {
      summary: `glob ${truncate(pattern, 60)}${tc.result ? `  · ${matches} files` : ""}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  list: (tc, args) => {
    const path = asString(args.path);
    const entries = tc.result ? tc.result.split(/\r?\n/).filter(Boolean).length : 0;
    return {
      summary: `list ${basename(path) || path || "."}${tc.result ? `  · ${entries} entries` : ""}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  webfetch: (tc, args) => {
    const url = asString(args.url);
    const sizeLabel = tc.result ? `  ${tc.result.length}B` : "";
    return {
      summary: `webfetch ${truncate(url, 70)}${sizeLabel}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  websearch: (tc, args) => {
    const query = asString(args.query);
    return {
      summary: `websearch ${truncate(query, 70)}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  task: (tc, args) => {
    const description = asString(args.description ?? args.prompt);
    return {
      summary: `task  ${truncate(description, 70)}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  handle: (tc, args) => {
    const target = asString(args.target ?? args.name ?? args.id ?? args.description);
    return {
      summary: `handle  ${truncate(target, 70)}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  dispatch: (tc, args) => {
    const target = asString(args.agent ?? args.target ?? args.description ?? args.prompt);
    return {
      summary: `dispatch  ${truncate(target, 70)}`,
      detail: tc.result ? { kind: "content", text: tc.result } : null,
    };
  },
  notify: (tc, args) => {
    const message = asString(args.message ?? args.text ?? args.title);
    return {
      summary: `notify  ${truncate(message, 70)}`,
      detail: message ? { kind: "content", text: message } : null,
    };
  },
  plan: (tc, args) => {
    const text = asString(args.plan ?? args.text ?? args.content ?? args.description);
    const lines = text ? lineCount(text) : 0;
    return {
      summary: `plan${text ? `  ${lines}L` : ""}`,
      detail: text ? { kind: "content", text } : null,
    };
  },
  think: (tc, args) => {
    const thought = asString(args.thought ?? args.text ?? args.content);
    return {
      summary: `think  ${truncate(thought, 70)}`,
      detail: thought ? { kind: "content", text: thought } : null,
    };
  },
};

/** One rendered diff line, with a side and a collision-proof React key. */
export interface DiffLine {
  side: "old" | "new";
  text: string;
  /** Stable, unique across the whole diff — safe to use directly as a React `key`. */
  key: string;
}

/**
 * Split a diff into ordered, uniquely-keyed lines (old block then new block).
 *
 * Consumers previously hand-rolled `o${i}` / `n${i}` keys, which collide when an
 * old line and a new line share the same index (equal line counts). Keys here are
 * namespaced by side AND index so they never collide regardless of line counts.
 */
export function splitDiffLines(oldStr: string, newStr: string): DiffLine[] {
  const toLines = (s: string): string[] => (s ? s.split(/\r?\n/) : []);
  const oldLines: DiffLine[] = toLines(oldStr).map((text, i) => ({
    side: "old" as const,
    text,
    key: `old:${i}`,
  }));
  const newLines: DiffLine[] = toLines(newStr).map((text, i) => ({
    side: "new" as const,
    text,
    key: `new:${i}`,
  }));
  return [...oldLines, ...newLines];
}

export function fallbackRenderer(
  tc: ToolCallPart,
  args: Record<string, unknown>,
): RenderResult {
  // Prefer a single human-meaningful arg over dumping the raw JSON blob.
  const primary = asString(
    args.filePath ??
      args.path ??
      args.file ??
      args.command ??
      args.pattern ??
      args.query ??
      args.url ??
      args.description ??
      args.prompt ??
      args.name,
  );
  const label = primary
    ? truncate(primary.replace(/\s+/g, " ").trim(), 80)
    : Object.keys(args).length
      ? truncate(Object.keys(args).join(", "), 60)
      : tc.argsText
        ? truncate(tc.argsText, 80)
        : "";
  return {
    summary: `${tc.toolName ?? "tool"}${label ? `  ${label}` : ""}`,
    detail: tc.result ? { kind: "content", text: tc.result } : null,
  };
}

/** Status glyph + color hint. Consumers pick which color system to apply. */
export function statusVisual(
  status: string | undefined,
  hasOutput: boolean,
): { glyph: string; color: "green" | "red" | "cyan" | "yellow" } {
  if (status === "output-available" || hasOutput) return { glyph: "✓", color: "green" };
  if (status === "error" || status === "failed") return { glyph: "✗", color: "red" };
  if (status === "input-streaming") return { glyph: "…", color: "cyan" };
  return { glyph: "…", color: "yellow" };
}
