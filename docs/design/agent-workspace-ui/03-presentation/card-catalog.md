# Card Catalog

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

Every structured event from the agent runtime is rendered as a **card** — a
purpose-built React component that knows how to display that specific type of
information. Cards are registered in the `ToolUIRegistry` and dispatched by
tool name.

This catalog describes each card's input contract, visual behavior, and where
the code lives.

---

## 1. FileReadCard

**Registers for tool:** `Read`

**What it shows:** File contents with syntax highlighting.

**Input:**

```ts
interface FileReadCardProps {
  file_path: string;
  startLine?: number;   // highlight range start
  endLine?: number;     // highlight range end
  language?: string;    // for syntax highlighting
}
// result: the full file text content
```

**Visual:** Code block with filename header, line numbers, syntax highlighting.
Scrolling for long files. Optional line-range highlight.

**Code:** `packages/chat/src/components/FileReadCard.tsx`

---

## 2. FileEditCard

**Registers for tool:** `Edit`

**What it shows:** A hunk-by-hunk diff view using `@pierre/diffs`.

**Input:**

```ts
interface FileEditCardProps {
  file_path: string;
  addedCount: number;
  removedCount: number;
  hunks: Array<{
    oldStart: number;
    newStart: number;
    lines: string[];  // each line with +/- prefix
  }>;
}
```

**Visual:** Collapsible per-file diff. Green/red line highlighting. Hunk
headers with line numbers. Expand/collapse toggle for large diffs.

**Code:** `packages/chat/src/components/FileEditCard.tsx`

---

## 3. FileCreateCard

**Registers for tool:** `Write`

**What it shows:** Preview of a newly created file.

**Input:**

```ts
interface FileCreateCardProps {
  file_path: string;
  language?: string;
}
// result: the new file content
```

**Visual:** File path header, syntax-highlighted content preview.

**Code:** `packages/chat/src/components/FileCreateCard.tsx`

---

## 4. TerminalCard

**Registers for tool:** `Bash`

**What it shows:** A command execution with its output.

**Input:**

```ts
interface TerminalCardProps {
  command: string;
  stdout: string;     // standard output
  stderr: string;     // standard error
  exitCode: number;   // 0 = success, non-zero = failure
  durationMs?: number;  // how long the command ran
}
```

**Visual:** Terminal-like dark background. Command at top (green `$` prefix).
Stdout in white, stderr in red. Exit code badge (green check or red X).
Duration display. Collapsible for long output.

**Code:** `packages/chat/src/components/TerminalCard.tsx`

---

## 5. SearchResultCard

**Registers for tools:** `Grep`, `Glob`, `List`

**What it shows:** Code search results.

**Input:**

```ts
interface SearchResultCardProps {
  pattern?: string;     // search pattern
  filePath?: string;    // searched path
  matchCount?: number;  // number of matches or files
}
// result: the match output text
```

**Visual:** Pattern badge, file path, match count. Result content in a
scrollable code block. Icons differ by tool (magnifying glass for Grep,
folder for Glob, list for List).

**Code:** `packages/chat/src/components/SearchResultCard.tsx`

---

## 6. WebResultCard

**Registers for tools:** `WebFetch`, `WebSearch`

**What it shows:** Web content retrieval results.

**Input:**

```ts
interface WebResultCardProps {
  url?: string;
  query?: string;
  byteCount?: number;
}
// result: the fetched content
```

**Visual:** URL badge, query badge, content size. Result content in a
scrollable block. Globe icon.

**Code:** `packages/chat/src/components/WebResultCard.tsx`

---

## 7. SubAgentCard

**Registers for tool:** `Task`

**What it shows:** A sub-agent that was spawned during the run.

**Input:**

```ts
interface SubAgentCardProps {
  agentName: string;
  description: string;
  status: string;       // "running" | "complete" | "failed"
}
```

**Visual:** Agent name header, description text, status badge (spinner when
running, checkmark when done, X when failed). Collapsible card — click to
expand sub-agent details.

**Code:** `packages/chat/src/components/SubAgentCard.tsx`

---

## 8. SkillLoadCard

**Registers for tool:** `Skill`

**What it shows:** A skill being loaded.

**Input:**

```ts
interface SkillLoadCardProps {
  skillName: string;
  description: string;
}
```

**Visual:** Skill name badge, brief description. Compact — this is a
transient status indicator, not a detailed view.

**Code:** `packages/chat/src/components/SkillLoadCard.tsx`

---

## 9. McpCallCard

**Registers for tools:** `mcp__{serverName}__{toolName}` (dynamic prefix)

**What it shows:** An MCP server tool call and its result.

**Input:**

```ts
interface McpCallCardProps {
  serverName: string;
  toolName: string;
  // ...any additional args from the tool
  result?: string;
}
```

**Visual:** Server name + tool name header. Arguments list. Result preview.
Icon indicates MCP/protocol.

**Code:** `packages/chat/src/components/McpCallCard.tsx`

---

## 10. QuestionCard

**Registers for tool:** `AskUserQuestion`

**What it shows:** A human-in-the-loop prompt requiring user input.

**Input:**

```ts
interface QuestionCardProps {
  question: string;
  options?: string[];   // selectable options
  multiple?: boolean;   // allow multiple selections
}
```

**Visual:** Question text, radio buttons or checkboxes for options, submit
button. Form-like interaction — user must respond before the agent continues.

**Code:** `packages/chat/src/components/QuestionCard.tsx`

---

## 11. ErrorCard

**Registers for tool:** `Error`

**What it shows:** An error that occurred during the run.

**Input:**

```ts
interface ErrorCardProps {
  message: string;
  stack?: string;
}
```

**Visual:** Red error border, error icon, message text. Collapsible stack
trace. Severity indicator.

**Code:** `packages/chat/src/components/ErrorCard.tsx`

---

## 12. ActivityChip

**Registers for tool:** `Activity`

**What it shows:** A compact summary of an activity or progress update.

**Input:**

```ts
interface ActivityChipProps {
  summary: string;
  details?: string;
}
```

**Visual:** Small horizontal chip — icon + summary text. Optional hover/click
to expand details. Used for transient updates ("Fetching file list...",
"Analyzing dependencies...").

**Code:** `packages/chat/src/components/ActivityChip.tsx`

---

## 13. ReasoningBlock

**Triggered by:** `{ type: "reasoning", text }` part (not a tool call)

**What it shows:** The model's internal reasoning/thinking.

**Input:**

```ts
interface ReasoningBlockProps {
  text: string;
  lineCount?: number;
  charCount?: number;
}
```

**Visual:** Collapsible block with "Reasoning" header. Grey background,
monospace text. Line/char count badge. Collapsed by default — user clicks to
expand. This prevents the chat from being cluttered with internal monologue.

**Code:** `packages/chat/src/components/ReasoningBlock.tsx`

---

## 14. MarkdownRenderer

**Triggered by:** `{ type: "text", text }` part (not a tool call)

**What it shows:** The agent's streaming text response.

**Features:**
- Streamdown (incremental Markdown rendering) via `streamdown` library
- Code syntax highlighting via `code-block.tsx`
- Mermaid diagram rendering via `@streamdown/mermaid`
- Math rendering via `@streamdown/math`
- Inline diffs via `@pierre/diffs`

**Visual:** Standard chat message bubble. Progressive rendering as tokens
arrive. Tables, lists, headings, links all render as expected Markdown.

**Code:** `packages/chat/src/components/markdown-renderer.tsx`

---

## 15. ToolCard (fallback)

**Registers for:** any tool name not in the explicit registry

**What it shows:** A generic tool call with its arguments and result.

**Input:** Any unregistered tool call's args and result.

**Visual:** Tool name header, args in a JSON display, result in a code block.
This is the catch-all — every tool gets rendered, even if there's no
specialized card.

**Code:** `packages/chat/src/components/ToolCard.tsx`

---

## Registration pattern

```tsx
// In tool-registry.tsx
import { makeAssistantToolUI } from "@assistant-ui/react";

export const TOOL_UI_COMPONENTS = [
  makeAssistantToolUI({ toolName: "Read", component: FileReadCard }),
  makeAssistantToolUI({ toolName: "Edit", component: FileEditCard }),
  makeAssistantToolUI({ toolName: "Bash", component: TerminalCard }),
  // ... more tools
];
```

The `ToolUIRegistry` component accepts these and wires them to assistant-ui's
rendering pipeline. Unknown tools fall through to a `ToolFallback` which
renders the generic `ToolCard`.

---

## Interaction rules

| Card | Interactive? | User can... |
|---|---|---|
| FileReadCard | Scroll | Browse long files |
| FileEditCard | Expand/collapse hunks | Inspect each change |
| TerminalCard | Scroll, collapse | Review command output |
| QuestionCard | **Yes** | Select options, submit response |
| ErrorCard | Expand/collapse stack | Debug errors |
| ActivityChip | Hover for details | See progress info |
| ReasoningBlock | Expand/collapse | Read model thinking |
| All others | Static display | Read/inspect only |