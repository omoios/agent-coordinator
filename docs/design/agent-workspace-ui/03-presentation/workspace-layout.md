# Workspace Layout — Multi-Panel Design

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The current chat page is a single-column layout: thread on the left, nothing
on the right. The target design is a **multi-panel coding workspace** — like
Cursor or VS Code — where the chat thread, context panel, and terminal share
the screen in resizable panels.

This is the primary UX upgrade from the current implementation.

---

## Flat view

```
┌──────────────────────────────────────────────────────────────┐
│ TopBar: repo selector · branch · agent mode · status · stop  │
├───────────────┬────────────────────────┬─────────────────────┤
│ History       │ Chat Thread            │ Context Panel        │
│ Sidebar       │                        │                      │
│               │ User: Fix auth tests   │ Current Repo         │
│ Fix tests     │                        │ kevin/demo           │
│ Add Stripe    │ Agent: I'll inspect    │                      │
│ Refactor UI   │                        │ Changed Files (3)    │
│               │ [Tool: Read session.ts]│ · session.ts         │
│               │ [Tool: Run tests]      │ · test.ts            │
│               │ [Tool: Diff]           │ · auth.ts            │
│               │                        │                      │
│               │ [Terminal panel]       │ Test Status: PASS    │
│               │ $ pnpm test            │ PR: Draft #42        │
│               │ PASS 12/12             │                      │
│               │                        │ Agent Rules          │
├───────────────┴────────────────────────┴─────────────────────┤
│ Composer: "Fix tests" [Open PR] [Show diff] [Run tests]      │
└──────────────────────────────────────────────────────────────┘
```

---

## Structured pseudocode

```
WorkspaceLayout (full-page grid)
├── TopCommandBar              fixed height, full width
│   ├── RepoSelector           dropdown (owner/repo)
│   ├── BranchLabel            current branch name
│   ├── AgentModeBadge         "Read Only" / "Draft PR" / "Open PR"
│   ├── RunStatusIndicator     idle / running / awaiting_approval
│   └── StopButton             red, visible only when running
│
├── main content               resizable 3-column grid
│   ├── HistorySidebar         collapsible left panel
│   │   ├── SearchBar          filter runs
│   │   └── RunList            recent runs list
│   │
│   ├── CenterPanel            column 2 (flexible width)
│   │   ├── Thread             assistant-ui Thread
│   │   └── TerminalPanel      collapsible bottom panel
│   │       └── TerminalOutput  scrollable terminal log
│   │
│   └── ContextPanel           right panel (360px, fixed min-width)
│       ├── RepoInfo           owner/name/branch
│       ├── ChangedFiles       file tree with status icons
│       ├── TestStatus         PASS/FAIL with count
│       ├── PRPreview          PR link + status badge
│       ├── AgentRules         link to /repos/:id/settings
│       └── RunMetadata        cost, duration, model
│
└── Composer                   bottom bar, full width
    ├── TextInput              "Ask the agent anything..."
    ├── SendButton             submit
    └── CommandChips           "Fix tests" "Show diff" "Open PR"
```

---

## Key behaviors

```
Panel resizing:
  HistorySidebar:   min-width 240px, can collapse to 0
  CenterPanel:      flexible, fills remaining space
  ContextPanel:     min-width 320px, max-width 480px
  TerminalPanel:    min-height 120px, max-height 40% of viewport

Panel states:
  - All visible (full workspace)
  - History hidden (minimal mode — just chat + context)
  - Context hidden (chat-only, mobile)
  - Terminal collapsed (only chat thread visible)

Mobile:
  - History → slide-over drawer (left)
  - Context → slide-over drawer (right)
  - Terminal → bottom sheet
```

---

## Component props

```tsx
interface WorkspaceLayoutProps {
  topBar: ReactNode;          // TopCommandBar
  chatCenter: ReactNode;      // Thread (chat thread)
  terminal: ReactNode;        // TerminalCard list
  historySidebar: ReactNode;  // RunHistorySidebar
  contextPanel: ReactNode;    // ContextInspector
  composer: ReactNode;        // Composer
}

// Used like:
<WorkspaceLayout
  topBar={<TopCommandBar />}
  chatCenter={<Thread />}
  terminal={<ScrollArea><TerminalCardList /></ScrollArea>}
  historySidebar={<RunHistorySidebar />}
  contextPanel={<ContextInspector />}
  composer={<Composer />}
/>
```

---

## Where this belongs

This is a **new component** in `packages/chat/src/components/workspace/`. The
current `app-shell.tsx` provides the outer sidebar + content area; the
`WorkspaceLayout` would live inside the content area of the chat page
(`pages/index.tsx`).

The resizable panels use `react-resizable-panels` (already in dependencies):

```tsx
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";

<PanelGroup direction="horizontal">
  <Panel defaultSize={20} minSize={15} maxSize={30} collapsible>
    <HistorySidebar />
  </Panel>
  <PanelResizeHandle />
  <Panel minSize={40}>
    <PanelGroup direction="vertical">
      <Panel defaultSize={70}><Thread /></Panel>
      <PanelResizeHandle />
      <Panel defaultSize={30} collapsible><TerminalOutput /></Panel>
    </PanelGroup>
  </Panel>
  <PanelResizeHandle />
  <Panel defaultSize={25} minSize={20} maxSize={35}>
    <ContextPanel />
  </Panel>
</PanelGroup>
```

---

## Current vs target

| Feature | Current (`pages/index.tsx`) | Target |
|---|---|---|
| Layout | Single column (chat only) | 3-column resizable |
| History sidebar | Separate `/runs` page | Inline left panel |
| Context panel | Nothing | Right panel with files/tests/PR |
| Terminal output | Inline tool cards only | Dedicated bottom panel |
| Top bar | No top bar (sidebar only) | Repo/branch/status top bar |
| Composer | At bottom of thread | Full-width bottom bar + chips |