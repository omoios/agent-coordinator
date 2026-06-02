# Plan: Chat Feature Expansion — Full Coding Agent UI

## TL;DR
> Transform the minimal chat page into a complete coding-agent interface. The SDK produces 3 part types (`text`, `reasoning`, `agentctl-tool`). The `agentctl-tool` part carries `toolName` which maps to 10+ tool-specific card renderers. We enhance `ToolCard` to dispatch rich UI for each tool type, add new card components for file/terminal/skill/MCP/sub-agent/question interactions, and wire the sample conversation as a demo mode.

## Context

### What Exists
- 15 UI components, 4 lib files, 1 tool-renderers package
- 3 SDK part types: `text`, `reasoning`, `agentctl-tool`
- Tool renderers for 10 tool names: `read`, `write`, `edit`, `bash`, `grep`, `glob`, `list`, `webfetch`, `websearch`, `task`
- Each renderer produces `RenderResult { summary, detail: { kind: "content"|"diff"|null } }`
- Sample conversation data at `packages/chat/src/lib/sample-conversation.ts` with 14 modeled part types

### What's Missing (from screenshot analysis)
1. **Rich file cards** — FileRead, FileEdit (with diff), FileCreate indicators
2. **Terminal cards** — command + stdout/stderr + exit code + duration
3. **Skill/MCP cards** — skill-load indicators, MCP tool call cards
4. **Sub-agent cards** — spawn/running/complete status with animation
5. **Question cards** — interactive multiple-choice with options
6. **Activity chips** — expandable summary lines
7. **Error cards** — dedicated error display with stack trace
8. **Tool call cards** — enhanced with per-tool-type rich rendering

### Architecture Decision
The SDK adapter produces only `agentctl-tool` parts with `toolName` + `args` + `result` + `status`. The rendering pipeline:
```
agentctl-tool part → MessageRenderer → ToolCard → toolName lookup → rich card
```

Each tool type gets a specialized renderer that transforms the generic `toolName`/`args`/`result` into a rich card component. This is the same pattern as `tool-ui` (copy/paste shadcn components).

## Progress

**Completed**: 12/12 card components created, 127 tests (up from 46), build clean.
**In Progress**: ToolCard enhancement + Diffs integration, Demo adapter.

### Wave 1 (✅ DONE — 12 new components, 81 new tests)
- ✅ `FileReadCard.tsx` — file path, line range, line numbers, copy button (71 lines)
- ✅ `FileEditCard.tsx` — inline diff with +/- coloring, add/remove counts, expand/collapse (70 lines)
- ✅ `FileCreateCard.tsx` — file path + language indicator
- ✅ `TerminalCard.tsx` — command, stdout, stderr, exit code badge, duration
- ✅ `SearchResultCard.tsx` — grep/glob/list results with match counts
- ✅ `WebResultCard.tsx` — webfetch/websearch results with URL display
- ✅ `SkillLoadCard.tsx` — skill name, description, loaded badge
- ✅ `McpCallCard.tsx` — server name, tool name, args, result
- ✅ `SubAgentCard.tsx` — agent name, status animation, description
- ✅ `QuestionCard.tsx` — question, options, recommended badge, submit
- ✅ `ErrorCard.tsx` — error message, stack trace, severity coloring
- ✅ `ActivityChip.tsx` — summary, expandable details

### Wave 2 (IN PROGRESS — ToolCard + Diffs)
- [ ] Enhance `ToolCard.tsx` to dispatch by toolName to correct rich sub-component
- [ ] Integrate `@pierre/diffs/react` File component in FileReadCard for Shiki syntax highlighting
- [ ] Integrate `@pierre/diffs/react` PatchDiff in FileEditCard for diff syntax highlighting
- [ ] Update `MessageRenderer.tsx` to handle all dispatched part types

### Wave 3 (IN PROGRESS — Demo mode)
- [ ] Create demo adapter that replays sample-conversation.ts
- [ ] Add `VITE_DEMO_MODE` env var support
- [ ] Wire demo mode into runtime.ts and pages/index.tsx

### Wave 4 (PENDING — Integration)
- [ ] Final build + test verification
- [ ] Complete verification tree checks
- [ ] Commit

## Component Architecture

```
MessageRenderer.tsx
├── "text" → MarkdownRenderer (existing)
├── "reasoning" → ReasoningBlock (existing)
├── "agentctl-tool" → ToolCard (enhanced)
│   ├── toolName="read" → FileReadCard
│   ├── toolName="write" → FileCreateCard
│   ├── toolName="edit" → FileEditCard (inline diff)
│   ├── toolName="bash" → TerminalCard
│   ├── toolName="grep" → ToolCard (summary + content)
│   ├── toolName="glob" → ToolCard (summary + content)
│   ├── toolName="webfetch" → ToolCard (summary + content)
│   ├── toolName="websearch" → ToolCard (summary + content)
│   ├── toolName="task" → SubAgentCard
│   └── <fallback> → ToolCard (generic)
└── NEW types (from sample conversation model):
    ├── "skill-load" → SkillLoadCard
    ├── "mcp-call" → McpCallCard
    ├── "sub-agent" → SubAgentCard
    ├── "question" → QuestionCard
    ├── "error" → ErrorCard
    └── "activity" → ActivityChip
```

## References
- `packages/chat/src/lib/sample-conversation.ts` — 14 part types modeled
- `packages/chat/src/components/ToolCard.tsx` — current tool card (110 lines)
- `packages/tool-renderers/src/index.ts` — 10 tool name renderers
- assistant-ui `MessagePrimitive.GroupedParts` — modern grouping API
- tool-ui `CodeDiff`, `Terminal`, `CodeBlock` — copy/paste components
