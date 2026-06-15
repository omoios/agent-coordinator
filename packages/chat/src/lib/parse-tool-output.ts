// Normalize OpenCode tool output for clean rendering.
//
// OpenCode's Read/file tool returns its result wrapped in an XML-ish envelope
// whose body is line-number-prefixed:
//
//   <path>/abs/path</path>
//   <type>file</type>
//   <content>
//   42: const x = 1;
//   43:
//   </content>
//   (Showing lines 42-90 of 413. Use offset=91 to continue.)
//
// A directory read uses the same shape with <entries>…</entries>. A chat card
// must render the inner body ONLY — without the envelope tags, without the
// per-line "N: " prefixes (which collide with the editor's own gutter,
// producing the double-numbering bug), and with the real line range and path
// surfaced separately. This parser is defensive: clean input (no envelope, no
// prefixes) round-trips unchanged.

export interface ParsedFileRead {
  /** File content with the envelope + per-line "N: " prefixes stripped. */
  content: string;
  /** First real line number (from the "N:" prefixes), if present. */
  startLine?: number;
  /** Last real line number (from the "N:" prefixes), if present. */
  endLine?: number;
  /** Absolute path from the `<path>` tag, if present. */
  path?: string;
}

const CONTENT_RE = /<(?:content|entries)>\r?\n?([\s\S]*?)\r?\n?<\/(?:content|entries)>/;
const PATH_RE = /<path>([\s\S]*?)<\/path>/;
const LINE_PREFIX_RE = /^(\d+): ?(.*)$/;
const TRUNCATION_HINT_RE = /^\(.*(?:Showing lines|offset=|End of file|entries)[^)]*\)$/;

export function parseFileRead(raw: string): ParsedFileRead {
  if (!raw) return { content: "" };

  // 1. Unwrap <content>/<entries> when the envelope is present; otherwise drop
  //    any stray standalone <path>/<type>/<content> marker lines.
  let body: string;
  const m = raw.match(CONTENT_RE);
  if (m) {
    body = m[1];
  } else {
    body = raw
      .split(/\r?\n/)
      .filter((l) => !/^<\/?(path|type|content|entries)\b[^>]*>?$/.test(l.trim()))
      .join("\n");
  }

  // 2. Strip the per-line "N: " prefixes, capturing the real line range, and
  //    drop the trailing "(Showing lines … / End of file / N entries)" hint.
  let startLine: number | undefined;
  let endLine: number | undefined;
  const out: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const lm = line.match(LINE_PREFIX_RE);
    if (lm) {
      const n = Number(lm[1]);
      if (startLine === undefined) startLine = n;
      endLine = n;
      out.push(lm[2]);
      continue;
    }
    if (TRUNCATION_HINT_RE.test(line.trim())) continue;
    out.push(line);
  }

  const pathMatch = raw.match(PATH_RE);
  return {
    content: out.join("\n").replace(/\s+$/, ""),
    startLine,
    endLine,
    path: pathMatch ? pathMatch[1].trim() : undefined,
  };
}
