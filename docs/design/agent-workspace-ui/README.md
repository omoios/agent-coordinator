# Agent Workspace UI — Design

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Status: **Proposed** (design-only; no code changed yet). Authored 2026-06-03.
> Authoritative target model: `docs/background-agent-design-chatgpt.md`
> (ChatGPT conversation), `packages/chat/` (as-built codebase).
> This design bridges the product vision from the ChatGPT conversation to the
> as-built frontend code.

## What this is

The **user-facing agent workspace** — a Cursor/Claude Code/Codex-style coding
agent cockpit. Users authenticate with GitHub, select a repo, configure safety
rules, start agent runs, watch them stream in real time, review diffs, approve
or reject changes, and manage runs. Everything happens through a single chat
workspace with rich tool cards, terminal output, subagent progress, and a
context panel.

This is the **frontend architecture** layer. The backend that powers these
runs (sandbox lifecycle, provider adapters, run contracts) is a separate
design set — see `sandboxes-and-snapshots/` and `background-agent-platform/`.

---

## Existing state (verified against code)

| Area | What exists | Evidence |
|---|---|---|
| Chat thread | Assistant UI `Thread` with streaming text + tool cards | `packages/chat/pages/index.tsx` + `src/components/thread.tsx` |
| Tool card registry | 14 tools registered via `ToolUIRegistry` + `ToolFallback` for MCP tools | `src/components/assistant-ui/tool-registry.tsx` |
| 16 card components | Read, Edit, Write, Bash, Grep/Glob/List, WebFetch/Search, SubAgent, Skill, Error, Activity, MCP, Question, Tool, SearchResult, WebResult + Reasoning, Markdown | `src/components/{FileReadCard,FileEditCard,...,ToolCard}.tsx` |
| App shell | shadcn SidebarProvider with 3 nav groups (Workspace, Configuration, Account) | `src/components/app-shell.tsx` |
| Run history | `/runs` page with filterable table + Sheet detail drawer | `pages/runs/index.tsx` |
| Repo settings | `/repos/:id/settings` with Permissions/Environment/Secrets tabs | `pages/repos/[id]/settings.tsx` |
| Agent start page | `/start` with task input, repo selector, suggested tasks | `pages/start.tsx` |
| Account/auth pages | `/signin`, `/account`, `/onboarding/github`, `/settings/*` | `pages/{signin,account,onboarding,settings}/*` |
| Runtime abstraction | `createChatRuntime()` selects between mock/demo/real adapters | `src/lib/runtime.ts` + `src/lib/chat-runtime-store.ts` |
| Event model | `StreamEvent` types: `token`, `reasoning`, `tool_call`, `step_start/finish`, `error`, `done` | `packages/sdk/src/types.ts` |
| State management | Single Zustand store with localStorage persistence | `src/store/chat-store.ts` |
| Real-mode adapter | SDK-backed `ChatModelAdapter` that creates Sessions and streams from control plane | `packages/assistant-adapter/src/index.ts` |
| Demo-data types | `RunStatus`, `DemoRun`, `DemoSecret`, `DemoRepo`, `DemoApiKey`, full sample conversation | `src/lib/demo-data.ts` + `src/lib/sample-conversation.ts` |

### What does NOT exist yet (gaps)

| Gap | Impact | Blocked on |
|---|---|---|
| Dedicated run detail / diff review page | `/runs/:id` placeholder; diff review is a Sheet drawer, not a focused view | No page file |
| Live run status state machine | `RunStatus` in demo data is ad-hoc (6 loose strings); no formal state machine | Definition + Zustand slice |
| Multi-panel workspace layout | Current layout is single chat page; no split-panel editor/terminal/files view | Layout component |
| Approval command flow | `QuestionCard` exists but no formal `approve/reject/request_changes` command channel | Backend command-channel work (P7) |
| Session history list | Runs page exists but has no "reopen session" flow that threads back into `/start` | Route wiring |
| Snapshot/restore integration | Real-mode adapter creates fresh Session every time; no resume from snapshot | Backend sandboxes-and-snapshots work |

---

## Actors

The ChatGPT conversation identifies 10 actor types. For the workspace UI, these
are the primary design targets:

| Actor | Primary need | Design impact |
|---|---|---|
| **Solo Developer** | Fast, focused agent runs with diff review and PR creation | Chat-first UX, easy repo switch, inline diffs |
| **Startup Founder** | High-level task descriptions, approve/reject, cost visibility | Approval cards, PR preview, suggested tasks page |
| **Engineering Manager** | Run history, subagent summaries, PR dashboard | `/runs` page, per-run summaries, multi-agent view |

All three are served by the same `/chat` workspace — the event model and
tool cards adapt to the task depth, not the user role.

---

## Architecture (how the layers fit together)

```
┌─────────────────────────────────────────────────────────────────┐
│                    Void Pages (File Routing)                     │
│  /  /start  /repos/:id/settings  /runs  /runs/:id  /account ... │
│           (AppShell wraps everything with sidebar)               │
├─────────────────────────────────────────────────────────────────┤
│                     Presentation Layer                           │
│  Thread / Composer / MessageRenderer / 16 Tool Cards            │
│  AppShell / Sidebar / TopBar / ContextPanel                     │
│  Assistant UI Primitives + ToolUIRegistry                       │
├─────────────────────────────────────────────────────────────────┤
│                    Runtime Layer                                 │
│  useChatRuntime() → useExternalStoreRuntime()                   │
│    ├── mock-adapter.ts   (deterministic fixture, no backend)    │
│    ├── demo-adapter.ts   (replays sample conversation)          │
│    └── real-adapter.ts   (SDK-backed, streams from control plane)│
│                      ↑                                          │
│              ChatModelAdapter contract                           │
├─────────────────────────────────────────────────────────────────┤
│                    State Layer                                   │
│  Zustand store (persisted to localStorage)                      │
│  messages · activeThreadId · isRunning · suggestions            │
├─────────────────────────────────────────────────────────────────┤
│                    Backend (design pack)                         │
│  Control Plane → SessionDO → Modal Sandbox → OpenCode Agent    │
│               (docs/design/background-agent-platform/)           │
└─────────────────────────────────────────────────────────────────┘
```

---

## File layout

```
docs/design/agent-workspace-ui/
  README.md                           ← This file (overview, gap matrix, actors)
  01-event-model/
    event-model.md                    ← AgentEvent types, StreamEvent schema, wire format
    mock-scenarios.md                 ← Fixture format, demo scenarios, replay engine
  02-runtime-abstraction/
    runtime-abstraction.md            ← ChatModelAdapter contract, 3 adapters, session lifecycle
    adapter-contracts.md              ← Adapter interface, message part translation, abort handling
  03-presentation/
    component-tree.md                 ← Full component hierarchy, shell layout, card registry
    card-catalog.md                   ← All 16 tool cards with their input schema
    workspace-layout.md               ← Multi-panel layout design (chat + context + terminal)
  04-state-and-routing/
    state-management.md               ← Zustand store shape, persistence, actions
    page-routes.md                    ← Void route map, page responsibilities, navigation
    run-states.md                     ← Run lifecycle state machine, status types
  05-interaction-flows/
    interaction-flows.md              ← User journeys, approval flows, error recovery
    agent-data-model.md               ← Core types (AgentRun, Repo, Secret, RunEvent, etc.)
```

---

## Design principles

1. **Mock-future-proof.** Every UI component must work with both mock data and
   real streaming — they differ only in the `ChatModelAdapter` beneath.
2. **Progressive disclosure.** Start with a chat input. As the agent works,
   reveal tool cards, terminal output, diffs, approval requests. The user
   never sees an overwhelming dashboard.
3. **One chat workspace.** The chat is both the query surface and the run
   surface. Repo selection, config changes, run commands, and review all
   happen in the same thread.
4. **Rich cards over raw text.** Every tool call, command, diff, and subagent
   activity gets a purpose-built card. The chat thread reads like an IDE
   timeline, not a log file.
5. **Swap backends, keep UI.** The `ChatModelAdapter` interface means mock,
   demo, and real backends are drop-in replacements. The same card renders
   a mock diff and a real diff.
6. **Fail visibly, recover gracefully.** Errors show as cards with context.
   Aborted runs leave partial state. The run state machine handles
   degrade → reconnect → cancel → cleanup.