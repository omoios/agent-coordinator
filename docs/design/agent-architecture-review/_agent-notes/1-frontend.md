# Agent notes: 1-frontend — Frontend (React/Vite UI) vs design pack

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

## Two frontends, divergent maturity

- `packages/chat` — Void+React, assistant-ui based, the "design-reference" look. Single page surface: `packages/chat/pages/index.tsx` (mounts `<Thread/>` after hydration) + `pages/layout.tsx`. No router, no other pages. Default runtime = **mock** (`packages/chat/src/lib/config.ts:44-49` — falls back to `"mock"` unless `VITE_CHAT_MODE=real` or `VITE_DEMO_MODE=true`). `dev:real`/`dev:demo` scripts set those flags (`packages/chat/package.json:9-10`).
- `packages/web` — thin SPA on `@tanstack/react-router` (`packages/web/src/router.tsx`). Wired to the **real** SDK (`useLocalRuntime(createAdapter(client,...))` in `ChatScreen.tsx:55-65`). Routes: `/settings`, `/` (EmptyState), `/new`, `/sessions/$id`, `/secrets`. This is the only UI that talks to the live control plane.

## Page-by-page vs pack 01-product/page-flows

### Chat Workspace (`chat-workspace.md`) — PARTIAL
- Pack wants a 3-pane layout: History | Agent Thread | Context panel, plus a top bar `Repo ▼ Branch ▼ Env ▼ Model ▼ Agent Mode ▼ Status`.
- chat package: only the **center thread** exists (`packages/chat/src/components/thread.tsx`). No history sidebar, no context panel, no top selector bar. Composer + streaming + tool cards + stop button (`ComposerPrimitive.Cancel`, thread.tsx:168-181) are present.
- web package: has a **History sidebar** (`packages/web/src/components/Sidebar.tsx` — grouped Today/Yesterday/etc., rename/delete) and a minimal thread header showing status dot + repo + short model (`ChatScreen.tsx:140-180`). No Context panel (no changed-files / test-status / model-usage / policies / PR-status pane). No Env/Model selectors inline — repo/branch/model are global defaults set in Settings.
- Must-haves status: Composer ✓ (both), streaming renderer ✓, tool cards ✓ (chat=16 cards, web=1 generic), terminal card ✓ (`TerminalCard.tsx`), diff preview ✓ (`FileEditCard.tsx` via @pierre/diffs), stop button ✓, **context panel ✗**, **history sidebar** ✓ only in web, **approval card ✗** (QuestionCard is the closest, see below).

### Initialization / Start Page (`initialization-start-page.md`) — MISSING
- Pack wants a central task bar, repo/env/model-route pickers, suggested-task chips (`[Fix CI] [Review PR]…`), recent repos, recent runs, route into chat.
- Current: chat has a `ThreadWelcome` with two generic suggestion chips ("Explain the repository structure", "Explain React hooks") in `thread.tsx:88-127` — these are coding-assistant prompts, not the pack's task chips, and there is no repo/env/route picker or recent-repos/recent-runs. web's `EmptyState.tsx` is a bare "Select a session or start a new one" + New-session link. `NewSession.tsx` is a plain form (title/repo/branch/model text inputs) — no suggested tasks, no environment status, no recent lists.

### Diff / PR Review Page (`diff-pr-review.md`) — MISSING
- No dedicated page. Diffs only appear inline as tool cards: `FileEditCard.tsx` (chat, @pierre/diffs `PatchDiff`) and `ToolCard.tsx`/`DiffView` (web). No changed-files list panel, no PR title/body preview, no test-result summary, no eval-result summary, no `[Approve PR] [Request Changes] [Discard] [Rerun Tests]` actions. Grep for "approv"/"eval" across the frontend returns nothing relevant.

### Agent Rules / Environment Settings Page (`agent-rules-environments.md`) — MISSING
- No page for permissions, allowed/blocked paths, environment setup, base Docker image, services, required secrets, model routes, evals, memory/policies, approval rules, network policy. The only adjacent surface is `Secrets.tsx` (per-org write-only env-var key/value list, `packages/web/src/routes/Secrets.tsx`) — covers "required secrets" partially but nothing else. No `environment.profile`/`model.route` references exist in the frontend.

### Run History Page (`run-history.md`) — MISSING
- No run-history table. web's Sidebar lists chat **sessions** (id/title/updatedAt) grouped by recency, but has none of the pack fields (Run ID, Task, Env, Actor/API key, Status, PR link, Tests, Eval result, Runtime, **Model spend**, Sandbox provider) and none of the actions (Replay, Fork, Export report, Convert finding to memory, Download artifacts). No cost/spend/token UI anywhere (grep for cost/spend/token = none).

## Event-driven UI vs pack `frontend-vite-react.md`
- Pack: UI should render `AgentEvent` objects (`agent.message.delta`, `tool.started`, `tool.completed`, `command.output`, `diff.created`, `approval.required`, `eval.completed`, `pr.opened`, `run.completed`).
- Current: rendering is part-driven via assistant-ui — Text → markdown, Reasoning → `ReasoningBlock`, tool-calls → tool registry (`packages/chat/src/components/assistant-ui/tool-registry.tsx`). This maps onto `agent.message.delta`/`tool.started`/`tool.completed`/`command.output` reasonably (Bash→TerminalCard, Edit→diff). But there is **no UI representation** for `approval.required`, `eval.completed`, `pr.opened`, `run.completed`. No frontend code references those event names (grep = none).
- The two packages even diverge in dispatch strategy: chat uses the idiomatic assistant-ui registry (`makeAssistantToolUI` per tool name + `ToolFallback`), web uses a custom `agentctl-tool` part + `MessageRenderer` switch (`packages/web/src/components/MessageRenderer.tsx:35-45`) — two parallel implementations of the same concept.

## Approvals / human-in-the-loop — PARTIAL/DIVERGENT
- The closest thing to the pack's "Approval card" is `QuestionCard.tsx` (chat), wired through the `AskUserQuestion` tool with `addResult` on `requires-action` status (`tool-registry.tsx:142-162`). It is a generic multiple-choice prompt, not a policy-gated approval card (no policy source, reason, protected-path context as `demo-wow-moments.md#9` / `missing-if-not-added.md#approval-gates` describe). No approve/deny on dependency adds or protected-path writes.

## Secrets / environment surfacing vs pack credential model
- web `Secrets.tsx` surfaces per-org secrets as write-only key/value pairs injected into sandbox env — this matches the *current* codebase (tenant_secret + direct env injection) but **contradicts the pack**, which wants BYOK behind a LiteLLM gateway with run-scoped virtual keys and no raw provider keys reaching the sandbox (`demo-wow-moments.md#5`, `missing-if-not-added.md#litellm-virtual-keys`). The Secrets UI placeholder literally suggests `ANTHROPIC_API_KEY` (`Secrets.tsx:91`) i.e. it invites pasting a raw provider key destined for the sandbox env — the exact pattern the pack forbids. No model-provider-keys page, no model-route config UI.

## State vs pack `frontend-vite-react.md#State`
- Pack wants: active tenant, selected repo, selected environment, selected model route, active run, active event stream, chat session, context-panel state.
- Current (web `store.ts` via Zustand, referenced in `router.tsx`/`Settings.tsx`): apiKey, baseUrl, repo, branch, model. No tenant switcher (org is server-resolved), **no environment, no model route, no active-run, no context-panel state**. chat package state is `chat-store.ts` (running flag / thread reset only).
- "Multi-client tenant separation" demo (`demo-wow-moments.md#4`): no tenant/client switcher in either UI; org is implicit from the API key.

## Runtime mocked vs wired
- chat: **mock by default** (`config.ts:44-49`); real adapter exists (`real-adapter.ts`, wraps `@agent-coordinator/sdk` + `@agent-coordinator/assistant-adapter`) but requires `VITE_CHAT_MODE=real` + `VITE_API_KEY`. There is also a `demo-adapter.ts` + `sample-conversation.ts` fixture path.
- web: **real by default** (`ChatScreen.tsx` always builds the real adapter; key gate redirects to /settings if no apiKey, `router.tsx:31-36`). web has no mock mode.

## Net assessment of the 5 pages
1. Chat Workspace — **Partial-mocked** (center thread polished in `packages/chat`; history sidebar + real wiring only in `packages/web`; no context panel / top selector bar / approval card).
2. Initialization/Start — **Missing** (generic welcome chips in `thread.tsx`; bare `EmptyState.tsx`/`NewSession.tsx` form).
3. Diff/PR Review — **Missing** (inline diff tool cards only: `FileEditCard.tsx`, `ToolCard.tsx`).
4. Agent Rules/Environment — **Missing** (only `Secrets.tsx` partially covers "required secrets").
5. Run History — **Missing** (session list in `Sidebar.tsx`, none of the run-history fields/actions).
