# UI and Product Flow Analysis

_Read-only review of `packages/chat/` and `packages/web/` against the intended five-page product in `docs/design/background-agent-architecture-pack/01-product-pages.md`._

## TL;DR

The repo ships **two divergent, non-shared UIs**, and neither matches the intended five-page product:

- **`packages/chat`** — Void + React + assistant-ui. The visually polished chat cockpit with 14 rich tool cards. Its runtime **defaults to `mock`** and the shipped page renders a **single-column thread with no sidebar, no context panel, and no header** (it is explicitly guard-railed that way). All card variety is driven by a hard-coded sample conversation.
- **`packages/web`** — TanStack Router SPA wired to the **real** `@agent-coordinator/sdk`. It is the functional product (api-key gate, session list, live streaming, secrets) but a *thin* chat client — it has no diff/PR review, environment/rules, or eval surfaces.

Of the five intended pages: **Chat Workspace = Partial (and duplicated)**, **Initialization/Start = Partial**, **Diff/PR Review = Missing**, **Agent Rules/Environment = Missing**, **Run History = Partial**. The SDK only exposes `sessions`, `secrets`, `auth`, `me`, so even a redesign has no backend resource to bind the missing pages to.

---

## The two UIs

```mermaid
flowchart TB
  subgraph chat["packages/chat — Void + assistant-ui"]
    cfg["config.ts<br/>mode defaults to 'mock'"] --> rt["runtime.ts"]
    rt -->|mock| mock["mock-adapter / chat-runtime-store<br/>writes a canned 'mock response'"]
    rt -->|demo| demo["demo-adapter<br/>replays SAMPLE_CONVERSATION"]
    rt -->|real opt-in| real["real-adapter → SDK"]
    page["pages/index.tsx<br/>= &lt;Thread/&gt; only (1 column)"] --> rt
    page --> reg["tool-registry.tsx<br/>14 named cards + MCP + fallback"]
  end
  subgraph web["packages/web — TanStack Router SPA"]
    gate["router.tsx api-key gate"] --> sl["Sidebar (session list)"]
    gate --> sv["SessionView → ChatScreen"]
    sv -->|always real| adp["createAdapter(client) over WS"]
    gate --> sec["/secrets"]
    gate --> nw["/new"]
  end
  adp --> sdk["@agent-coordinator/sdk"]
  real --> sdk
```

| | `packages/chat` | `packages/web` |
|---|---|---|
| Stack | Void Pages (CF SPA), assistant-ui external-store | TanStack Router SPA, assistant-ui local runtime |
| Backend wiring | **Mock by default**; real only via `VITE_CHAT_MODE=real` | **Always real SDK** behind api-key gate |
| Chrome | Single thread column; **no sidebar/header/context** (by design) | Sidebar + session header + secrets + settings |
| Tool cards | 14 bespoke cards + MCP + generic fallback | One generic `ToolCard` (summary + content/diff detail) |
| Auth | None (README: "No auth") | api-key paste, verified via `client.me()` |

The two packages do **not** share components, theme, or MessageRenderer. They are effectively two prototypes.

---

## Is there a chat-first workflow?

**Partial / fragmented.** Both packages are chat-first, but neither delivers the intended three-pane cockpit (history rail | agent thread | context panel) from `01-product-pages.md:9-25`.

- `packages/chat/pages/index.tsx` mounts only `<Thread />` (a single column) inside `AssistantRuntimeProvider`. `chat-shell.tsx` is an 11-line stub ("Will be replaced by the full scaffold"). The README guardrails state **"No sidebar — single-page chat only"** and **"No auth"**.
- `packages/web` is chat-first with a real session sidebar (`Sidebar.tsx`) and a live `ChatScreen.tsx`, but the thread has only a status header, no context/changed-files/PR/eval rail.

So a chat workspace exists, but as two incompatible half-implementations, and the richer-looking one (`chat`) is the mocked one.

### Evidence the chat runtime is mocked

- `packages/chat/src/lib/config.ts:44-49` — `initialMode` resolves to `"mock"` unless `VITE_CHAT_MODE==='real'` or `VITE_DEMO_MODE==='true'`.
- `packages/chat/src/lib/runtime.ts:14-17` — real adapter only when `config.mode==='real'`, else `createMockRuntime`.
- `packages/chat/src/lib/chat-runtime-store.ts:290-298` — the mock path writes the literal string *"This is a mock response. The real adapter will produce actual agent responses."*
- `packages/chat/src/lib/demo-adapter.ts` + `sample-conversation.ts:28-44` — demo mode replays a fixed scripted conversation; every card type seen in the chat UI comes from this static data, not a backend.

---

## Are runs visible and replayable?

**No replay; visibility is shallow.**

- `packages/web/src/components/Sidebar.tsx` lists sessions grouped Today / Yesterday / Last 7 days / Older, with rename and delete and a ⌘K command palette (`CommandPalette.tsx` navigates to a session). This is the closest thing to a run-history list.
- But there is **no run-detail view with status / PR link / eval / environment / cost / runtime / changed-files columns** (all required by `01-product-pages.md:154-160`), **no replay, and no fork**. Re-opening a session just reloads the live thread.
- The **SDK has no run-event-history API**: `Session` exposes `stream()` (live WS) and `stop()`, but no historical event log fetch. `sessions.ts:55-148` covers create/list/fetch/delete/update/start/ask/stream/stop only.

---

## Are tool calls, diffs, terminal output, evals, and approvals represented?

| Surface | Status | Evidence |
|---|---|---|
| Tool calls | **Exists** | `packages/chat/.../tool-registry.tsx:225-240` registers 14 named cards (Read/Edit/Write/Bash/Grep/Glob/List/WebFetch/WebSearch/Task/Skill/AskUserQuestion/Activity/Error) + MCP + generic fallback. `packages/web/.../ToolCard.tsx` is a single generic card. |
| Diffs | **Exists (inline only)** | `packages/chat/.../FileEditCard.tsx:60` renders a real `@pierre/diffs` `PatchDiff`; `packages/web/.../ToolCard.tsx:81-101` has an inline `DiffView`. Only ever appears as an in-thread tool card — never a dedicated review screen. |
| Terminal output | **Exists** | `TerminalCard` (Bash) in chat; web ToolCard content detail. |
| Subagent activity | **Exists** | `SubAgentCard` (Task tool) in chat. |
| Approvals | **Partial** | `AskUserQuestion` → `QuestionCard` with human-in-the-loop submit (`tool-registry.tsx:142-162`). It is a generic multiple-choice question, **not** the dependency/migration/prod approval gate the pack describes. No PR approve/reject. |
| Evals | **Missing** | No eval card, eval part type, eval page, or eval SDK resource anywhere. |
| PR ready / Repo selected / Env setup / Memory candidate cards | **Missing** | Not in the registry nor in the `PartType` union (`sample-conversation.ts:28-44`). |

---

## Are environment setup and secrets visible to the user?

**Secrets: yes (flat). Environment: no.**

- `packages/web/src/routes/Secrets.tsx` is a real per-org secrets manager: write-only, lists key + `updatedAt` only, set / delete. This is the **only** environment-adjacent surface.
- It is a **flat KV list**. There is no environment profile (base image, install/test/lint/build commands, services like postgres/redis), no allowed/blocked paths, no PR mode, no approval gates, no AGENTS.md editor, and no inherited org/team/repo policy view — all of which the pack's Agent Rules / Environment page (`01-product-pages.md:107-136`) requires.
- Environment *setup progress* (e.g. "Environment setup running", "verified") is never surfaced in the thread; there is no such card or status.

---

## Does the current UI match the intended five-page product?

```mermaid
flowchart LR
  classDef ex fill:#1f7a3d,color:#fff;
  classDef pa fill:#a06a00,color:#fff;
  classDef mi fill:#8a1f1f,color:#fff;
  P1["1. Chat Workspace"]:::pa
  P2["2. Initialization / Start"]:::pa
  P3["3. Diff / PR Review"]:::mi
  P4["4. Agent Rules / Environment"]:::mi
  P5["5. Run History"]:::pa
  P1 --- L1["Partial — duplicated; rich one is mocked, real one is bare"]
  P2 --- L2["Partial — /new form, no repo picker / suggested tasks"]
  P3 --- L3["Missing — diffs are inline cards only; no PR/approve/rerun"]
  P4 --- L4["Missing — only a flat secrets KV list exists"]
  P5 --- L5["Partial — session list, no status/eval/cost/replay/fork"]
```

### 1. Chat Workspace — **PARTIAL (mocked + fragmented)**
Exists in two forms. `packages/chat` is the polished thread but mock-by-default and deliberately stripped of the history/context/header rails (`pages/index.tsx`, `chat-shell.tsx` stub, README guardrails). `packages/web/ChatScreen.tsx` streams for real but has only a status header — none of the right-hand context panel (Current Repo, Environment, Changed Files, Test/PR Status, Active Evals, Agent Rules) from `01-product-pages.md:14-21`.

### 2. Initialization / Start Page — **PARTIAL**
`packages/web/src/routes/NewSession.tsx` is a bare form: title + **free-text** repo (`owner/name`) + branch + model, then `sessions.create()` + fire-and-forget `start()`. No repo picker (no GitHub repo list — see below), no environment/eval selection, no suggested tasks, no recent repos/sessions, no demo scenarios. `packages/chat` only has a 2-suggestion `ThreadWelcome` (`thread.tsx:88-127`).

### 3. Diff / PR Review Page — **MISSING**
No route, page, or component. Diffs appear **only** as inline tool cards (`FileEditCard` / web `ToolCard` DiffView). There is no file-list + split-diff + Tests/Evals/Environment status + `Approve / Request Changes / Discard / Rerun Tests`. The word "PR"/"pull request"/"approve"/"merge" does not appear in UI or SDK source; there is no PR concept in the SDK.

### 4. Agent Rules / Environment Page — **MISSING**
No route, page, or component. The only adjacent surface is the flat `Secrets.tsx` KV list. None of the pack's tabs (Rules | Environment | Secrets | Evals | Skills) or fields (allowed/blocked paths, install/test commands, base image, services, PR mode, approval gates, AGENTS.md) exist.

### 5. Run History Page — **PARTIAL**
`Sidebar.tsx` lists sessions grouped by recency with rename/delete + ⌘K palette. But no status / PR-link / eval / environment / cost / runtime / changed-files columns, no replay, no fork, no "convert lessons to memory." The SDK has no run-event-history API to power those columns.

### Future: Multi-Agent View — **NOT PRESENT**
Only a single `SubAgentCard` chip exists; no planner/searcher/implementer/tester/reviewer board.

---

## Backend-resource gap (why the missing pages can't simply be added)

The SDK (`packages/sdk/src/client.ts:42-44`) exposes exactly: `sessions`, `secrets`, `auth`, `me()`. There is **no** resource for pull requests, evals, run-event history/replay, environment profiles, policies, preferences, skills, agent memory, or GitHub installations/repo listing. Repos are passed as free-text `owner/name` strings (`sessions.ts:17-32`); there is **no GitHub-connect / repo-picker flow** anywhere in the UI. Any future Diff/PR, Eval, Environment-Rules, or rich Run-History page would need new backend resources first.

---

## Domain-object scorecard (UI/product lens)

| Intended object / surface | Status | Where |
|---|---|---|
| Chat thread + tool cards | Exists clearly | `packages/chat` 14 cards; `packages/web` 1 card |
| Diff rendering | Exists partially (inline only) | `FileEditCard` (@pierre/diffs); web `ToolCard` DiffView |
| Approval card | Exists partially (generic question) | `QuestionCard` / `AskUserQuestion` |
| Secrets UI | Exists partially (flat KV) | `packages/web/.../Secrets.tsx` |
| Run/session list | Exists partially | `packages/web/.../Sidebar.tsx` |
| Start/Init page | Exists partially | `packages/web/.../NewSession.tsx` |
| Live status visibility | Exists clearly | `ChatScreen` ThreadHeader + `useSession` poll |
| PR / Diff Review page | Not present | — |
| Eval cards / Eval page | Not present | — |
| Agent Rules / Environment page | Not present | — |
| Run replay / fork / cost columns | Not present | — |
| GitHub connect / repo picker | Not present | free-text `owner/name` only |
| Environment profile / policy / preference / skill / memory UI | Not present | no SDK resource to bind |
| Real chat runtime (default) | Implied but mocked | `config.ts` defaults to `mock` |
