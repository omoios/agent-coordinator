# Component Tree

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The complete component hierarchy of the agent workspace UI. Every visual
element that users see and interact with, from the topbar to the last tool
card.

---

## Flat view

```
AppShell
├── Sidebar (navigation groups)
├── TopBar (repo selector, status, actions)
└── Main Content (varies by route)
    ├── / (chat):
    │   AssistantRuntimeProvider
    │   ├── ToolUIRegistry (14 registered tool UIs)
    │   └── Thread
    │       ├── ThreadWelcome (empty state)
    │       ├── Message (user)
    │       ├── Message (assistant)
    │       │   └── MessageRenderer
    │       │       ├── MarkdownRenderer (text parts)
    │       │       ├── ReasoningBlock (reasoning parts)
    │       │       └── ToolCard* (tool-call parts)
    │       └── Composer (input bar)
    ├── /start:
    │   └── StartPage (search bar, suggested tasks, recent repos)
    ├── /repos:
    │   └── ReposPage (list, create, status)
    ├── /repos/:id/settings:
    │   └── RepoSettings (tabs: permissions, environment, secrets...)
    ├── /runs:
    │   └── RunsPage (filterable table) → RunDetailSheet
    └── /settings/*:
        ├── ApiKeysPage
        ├── ModelsPage
        ├── OrgPage
        └── UsagePage
```

---

## Component responsibilities

### App shell

```tsx
// packages/chat/src/components/app-shell.tsx
<SidebarProvider>
  <AppSidebar />            // nav groups (Workspace, Configuration, Account)
  <SidebarInset>
    <SidebarTrigger />      // collapse/expand toggle
    {children}              // page content via React Router outlet
  </SidebarInset>
</SidebarProvider>
```

### Chat thread

```tsx
// packages/chat/pages/index.tsx
<AssistantRuntimeProvider runtime={useChatRuntime()}>
  <ToolUIRegistry tools={TOOL_UI_MAP} />
  <Thread>
    <ThreadPrimitive.EmptyBoundary>
      <ThreadWelcome />     // "What would you like to build?" empty state
    </ThreadPrimitive.EmptyBoundary>
    <Message />             // per-message renderer (user + assistant)
  </Thread>
  <Composer />              // input bar with send button
</AssistantRuntimeProvider>
```

### Message renderer (the critical dispatcher)

```tsx
// packages/chat/src/components/MessageRenderer.tsx
// For each part in the message content:
switch (part.type) {
  case "text":         → <MarkdownRenderer content={part.text} />
  case "reasoning":    → <ReasoningBlock content={part.text} />
  case "tool-call":    → <ToolCard toolName={part.toolName} args={part.args} />
  case "tool-result":  → <ToolCard toolName={part.toolName} result={part.result} />
  default:             → <ToolCard toolName="unknown" />
}
```

### Tool UI registry

```tsx
// packages/chat/src/components/assistant-ui/tool-registry.tsx
const TOOL_UI_MAP = {
  Read:        FileReadCard,
  Edit:        FileEditCard,
  Write:       FileCreateCard,
  Bash:        TerminalCard,
  Grep:        SearchResultCard,
  Glob:        SearchResultCard,
  List:        SearchResultCard,
  WebFetch:    WebResultCard,
  WebSearch:   WebResultCard,
  Task:        SubAgentCard,
  Skill:       SkillLoadCard,
  AskUserQuestion: QuestionCard,
  Activity:    ActivityChip,
  Error:       ErrorCard,
  // Unknown tools fall through to ToolFallback → ToolCard
};
```

---

## The 16 card components at a glance

| Card | Renders | Activated by tool name |
|---|---|---|
| `FileReadCard` | File contents with syntax highlighting | `Read` |
| `FileEditCard` | Hunk-by-hunk diff view | `Edit` |
| `FileCreateCard` | New file preview | `Write` |
| `TerminalCard` | Command + stdout/stderr + exit code | `Bash` |
| `SearchResultCard` | Grep/glob/list results | `Grep`, `Glob`, `List` |
| `WebResultCard` | Web fetch/search results | `WebFetch`, `WebSearch` |
| `SubAgentCard` | Sub-agent name, goal, status | `Task` |
| `SkillLoadCard` | Skill name, description | `Skill` |
| `McpCallCard` | MCP tool call + result | `mcp__*__*` |
| `QuestionCard` | Human-in-the-loop question w/ options | `AskUserQuestion` |
| `ErrorCard` | Error message with stack trace | `Error` |
| `ActivityChip` | Compact progress summary | `Activity` |
| `ReasoningBlock` | Collapsible thinking block | (reasoning part type) |
| `MarkdownRenderer` | Streamdown markdown + mermaid + math | (text part type) |
| `ToolCard` | Generic fallback (shows args + result) | (any unregistered tool) |
| `InlineActions` | Copy, edit, retry action buttons | (on any part) |

---

## Shell layout variants

Three legacy shell variants exist in the codebase (`application-shell3.tsx`,
`application-shell5.tsx`, `application-shell9.tsx`) — these are experimental
layouts from earlier iterations. The active shell is `app-shell.tsx` which
uses the shadcn `Sidebar` component with the 3 nav groups.

The design target for the full workspace layout (chat + context panel +
terminal output) is described in `workspace-layout.md`.