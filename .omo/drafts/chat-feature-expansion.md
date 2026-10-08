# Chat Feature Expansion — Full Coding Agent UI

## TL;DR
> **Summary**: Expand the chat page from 3 part types (text, reasoning, tool-call) to 14+ part types covering every coding agent interaction: file operations, terminal output, skill/MCP cards, sub-agent indicators, interactive questions, activity summaries, and error cards.
> **Deliverables**: 10 new UI components, enhanced MessageRenderer, expanded mock adapter, demo mode with sample conversation
> **Effort**: Large
> **Parallel**: YES — 4 waves

## Context

### Current State
- 13 components, 15 named exports in `packages/chat/src/components/`
- `MessageRenderer` dispatches 3 part types: `text`, `reasoning`, `agentctl-tool`
- `ToolCard` delegates to `@agent-coordinator/tool-renderers` for 10 tool names (read, write, edit, bash, grep, glob, list, webfetch, websearch, task)
- `ReasoningBlock` exists but lacks line/char count metadata
- Mock adapter produces 3 part types (text, reasoning, tool-call)

### SDK Reality
- Real adapter (`@agent-coordinator/assistant-adapter`) produces 3 part types: `text`, `reasoning`, `agentctl-tool`
- `tool-call` events carry `toolName`, `args`, `status`, `output` — the frontend must map these to rich components
- `tool-renderers` already provides summary/detail rendering for 10 tool names
- The richer taxonomy (file-read, file-edit, terminal, skill-load, etc.) comes from mapping tool names to specialized UI components

### Gap Analysis (from screenshot comparison)
| Feature | OpenCode | Claude Code | Our Chat |
|---------|----------|-------------|----------|
| Thinking blocks | ✓ collapsible | ✓ collapsible | ✓ basic (no metadata) |
| File read cards | ✓ path + lines + highlight | ✗ | ✗ |
| File edit cards | ✓ inline diff + counts | ✗ | ✗ (ToolCard has basic diff) |
| Terminal output | ✓ command + output + exit | ✗ | ✗ |
| Activity chips | ✓ expandable summaries | ✓ expandable | ✗ |
| Skill load cards | ✗ | ✗ | ✗ |
| MCP call cards | ✗ | ✗ | ✗ |
| Sub-agent cards | ✗ | ✗ | ✗ |
| Interactive questions | ✓ tabbed options | ✗ | ✗ |
| Error cards | ✓ | ✗ | ✗ |
| Status bar | ✓ model + shortcuts | ✗ | ✗ |
| File change summaries | ✓ "6 files changed +1206 -8" | ✗ | ✗ |

## Work Objectives

### Core Objective
Expand the chat page to render every coding agent interaction type as a distinct, recognizable UI card/chip, matching the visual density and information richness of production coding agents.

### Component Architecture

```
MessageRenderer (part dispatcher)
├── text → MarkdownRenderer (existing, keep)
├── reasoning → ReasoningBlock (enhance with line/char counts)
├── agentctl-tool → ToolCard (enhance with tool-name routing)
│   ├── read → FileReadCard (NEW)
│   ├── edit → FileEditCard (NEW)
│   ├── write → FileCreateCard (NEW)
│   ├── bash → TerminalCard (NEW)
│   ├── task → SubAgentCard (NEW)
│   ├── grep/glob/list → SearchResultCard (NEW)
│   ├── webfetch/websearch → WebResultCard (NEW)
│   └── <fallback> → ToolCard (existing, keep)
├── skill-load → SkillLoadCard (NEW)
├── mcp-call → McpCallCard (NEW)
├── question → QuestionCard (NEW)
├── error → ErrorCard (NEW)
└── activity → ActivityChip (NEW)
```

### Definition of Done
- [ ] All 14 part types render distinct UI components
- [ ] MessageRenderer dispatches to correct component for each type
- [ ] Mock adapter can produce all 14 part types
- [ ] Demo mode shows sample conversation with every type
- [ ] 46+ existing tests still pass
- [ ] New tests for each new component
- [ ] `npm run build` succeeds

### Must Have
- FileReadCard (path, line range, syntax-highlighted content)
- FileEditCard (inline diff with +/- coloring, added/removed counts)
- FileCreateCard (file path + language indicator)
- TerminalCard (command, stdout, stderr, exit code)
- SubAgentCard (agent name, description, status with animation)
- SkillLoadCard (skill name, description, loaded badge)
- McpCallCard (server name, tool name, args, result)
- QuestionCard (question text, multiple-choice options, submit action)
- ErrorCard (error message, optional stack trace, severity coloring)
- ActivityChip (summary text, expandable details list)
- Enhanced ReasoningBlock with line/char count in collapsed header
- Enhanced ToolCard routing to specialized components by tool name
- Demo mode showing sample conversation

### Must NOT Have
- No sidebar, file tree, or session management
- No real backend integration for demo mode
- No new npm dependencies beyond what's already installed
- No changes to `packages/web/`, `packages/sdk/`, or `packages/tool-renderers/`
- No auth, settings, or config panels

## Execution Strategy

### Wave 1: Data Model + MessageRenderer Expansion
- Extend MessageRenderer to accept all 14 part types
- Create placeholder components for each new type
- Verify build passes with all new dispatch paths

### Wave 2: Rich File + Terminal Components
- FileReadCard with syntax highlighting
- FileEditCard with inline diff
- FileCreateCard indicator
- TerminalCard with output display
- SearchResultCard for grep/glob/list
- WebResultCard for webfetch/websearch

### Wave 3: Agent + Interactive Components
- SubAgentCard with status animation
- SkillLoadCard
- McpCallCard
- QuestionCard with options
- ErrorCard
- ActivityChip with expandable details

### Wave 4: Mock Adapter + Demo Mode
- Expand mock adapter to produce all 14 part types
- Wire sample conversation as demo mode
- Write tests for all new components
- Final build + test verification
