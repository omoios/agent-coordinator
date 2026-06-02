# Agent notes: E-ui-product-flow

## Two separate UIs, divergent and incompatible

There are two UI packages with two different stacks and two different MessageRenderer/ToolCard implementations:

- **packages/chat** — Void Pages (Cloudflare SPA), React 19, Tailwind v4, assistant-ui external-store runtime. The "polished" chat cockpit aesthetic (brown-red theme, 14 rich tool cards). Default runtime = MOCK.
- **packages/web** — TanStack Router SPA, real `@agent-coordinator/sdk` + `@agent-coordinator/assistant-adapter`, useLocalRuntime. The functional product (auth gate, session list, live streaming, secrets). Plain zinc theme, one generic ToolCard.

They do not share components. `packages/web/src/components/ToolCard.tsx` wraps `@agent-coordinator/tool-renderers` (summary + content/diff detail); `packages/chat` has its own 14 bespoke cards + a `tool-registry.tsx` keyed on OpenCode tool names. Two MessageRenderers exist (web: `agentctl-tool` parts; chat: assistant-ui native `tools.by_name` + Fallback).

## packages/chat is mocked by default — evidence

- `packages/chat/src/lib/config.ts:44-49` — `initialMode` resolves to `"mock"` unless `VITE_CHAT_MODE==="real"` or `VITE_DEMO_MODE==="true"`. Default = mock.
- `packages/chat/src/lib/runtime.ts:14-17` — real path only taken when `config.mode === "real"`, else `createMockRuntime`.
- `packages/chat/src/lib/chat-runtime-store.ts:290-298` — the mock `onNew` literally writes the string "This is a mock response. The real adapter will produce actual agent responses."
- `packages/chat/src/lib/demo-adapter.ts` + `sample-conversation.ts` — demo mode replays a fixed scripted conversation; all card variety comes from this static data, not a backend.
- `packages/chat/README.md` Guardrails: "**No auth** — the chat page has no login, settings, or API-key management." and "**No sidebar** — single-page chat only." So the chat package by design has no history/context/header rails.
- `packages/chat/src/components/chat-shell.tsx` is a 11-line stub ("Will be replaced by the full scaffold"). The actual page is `pages/index.tsx`, which renders only `<Thread />` (a single column) wrapped in `AssistantRuntimeProvider` + `ToolUIRegistry`. No header, no left history rail, no right context panel — none of the Chat Workspace three-pane layout from the pack (01-product-pages.md:9-25).

## Tool/card coverage (the rich part of chat)

`packages/chat/src/components/assistant-ui/tool-registry.tsx:225-240` registers 14 named tool UIs: Read, Edit, Write, Bash, Grep, Glob, List, WebFetch, WebSearch, Task(subagent), Skill, AskUserQuestion, Activity, Error. Plus `ToolFallback` routes `mcp__*` → McpCallCard and everything else → generic ToolCard.

Mapping to the pack's required cards (01-product-pages.md:38-49):
- Tool call started/completed → ToolCard / per-tool cards. EXISTS.
- Terminal output → TerminalCard (Bash). EXISTS.
- Subagent activity → SubAgentCard (Task). EXISTS.
- Diff preview → FileEditCard uses `@pierre/diffs` `PatchDiff` (FileEditCard.tsx:60). EXISTS (as inline message card only).
- Approval required → QuestionCard / AskUserQuestion with human-in-the-loop submit (tool-registry.tsx:142-162). PARTIAL — it's a generic multiple-choice question card, not a dependency/migration/prod approval gate.
- Eval result → NO eval card anywhere. MISSING.
- Repo selected / Environment setup running / PR ready / Memory candidate → MISSING (no cards for these in the registry or sample-conversation PartType union, sample-conversation.ts:28-44).

The intended Chat Workspace also wants persistent context (Current Repo, Environment, Changed Files, Test Status, PR Status, Active Evals, Agent Rules) in a right panel — none of that chrome exists in either package.

## packages/web — the real product, but thin

Router (`packages/web/src/router.tsx`): routes are `/settings`, `/` (EmptyState), `/new` (NewSession), `/sessions/$id` (SessionView→ChatScreen), `/secrets`. Everything except /settings is behind an api-key gate (router.tsx:28-37).

- **Auth/key gate** — `Settings.tsx` pastes an api-key, verifies via `client.me()`, stored in localStorage. Real.
- **NewSession.tsx** — title + free-text repo (owner/name) + branch + model inputs, then `client.sessions.create()` + fire-and-forget `session.start()` (Modal spawn). No repo PICKER (no GitHub list), no environment/eval selection, no suggested tasks, no recent repos.
- **ChatScreen.tsx** — real adapter over WS (`createAdapter(client,{sessionId,repo,branch,model})`), ThreadHeader shows live status dot (spawning/active/failed) via `useSession` 10s poll (useSession.ts:26). File drop → upload to /workspace. AssistantBubble → web MessageRenderer → ToolCard (with collapsible diff detail).
- **Sidebar.tsx** — sessions grouped Today/Yesterday/Last 7 days/Older, rename, delete, command palette (⌘K). This is the closest thing to Run History.
- **Secrets.tsx** — write-only per-org secret keys (list keys+timestamps, set, delete). This is the ONLY "environment/secrets visible to user" surface, and it is a flat KV list — no environment profiles, services, install/test commands, base image, allowed/blocked paths, policy, or eval binding.

## SDK surface bounds what any UI can do

`packages/sdk/src/client.ts:42-44` — resources are exactly `sessions`, `secrets`, `auth`, plus `me()`. `sessions.ts` exposes create/list/get/fetch/delete/update/start/ask/stream/stop. There is NO resource for: pull requests, evals, run-event history/replay/fork, environment profiles, policies, preferences, skills, agent memory, GitHub installations/repo listing. So even a redesigned UI has no backend resource to bind a PR-review, eval, environment-rules, or rich run-history page to. (grep for github/installation/repos/events/history/replay/fork in sdk/src found only secret-scoping `repo` params, not a repo-listing or run-history API.)

## Five-page verdict (with evidence)

1. **Chat Workspace — PARTIAL, fragmented.** Exists twice. packages/chat = single-column thread, mocked default, rich cards but no history/context/header rails (pages/index.tsx, chat-shell.tsx stub, README guardrails). packages/web = real streaming but minimal chrome (ChatScreen.tsx). Neither is the three-pane cockpit in 01-product-pages.md.
2. **Initialization / Start — PARTIAL.** packages/web `/new` (NewSession.tsx) is a bare create form. No repo picker, suggested tasks, recent repos/sessions, or environment/eval selection. packages/chat has a ThreadWelcome with 2 generic prompt suggestions (thread.tsx:88-127) but no repo/env selection.
3. **Diff / PR Review — MISSING.** Diffs render only as inline tool cards (FileEditCard via @pierre/diffs; web ToolCard DiffView). No dedicated review screen, no file list + split diff + test/eval status + Approve/Request Changes/Discard/Rerun. No PR concept in SDK or UI (grep found no pull-request/approve/merge in source).
4. **Agent Rules / Environment — MISSING.** No page, route, or component. The only adjacent surface is the flat Secrets.tsx KV list. No allowed/blocked paths, install/test/lint commands, base image, services, PR mode, approval gates, AGENTS.md editor, or inherited policy view.
5. **Run History — PARTIAL.** Sidebar.tsx groups sessions by recency with rename/delete and a ⌘K palette (CommandPalette.tsx navigates to a session). But no run status/PR-link/eval/environment/cost/runtime/changed-files columns, no replay, no fork, no "convert to memory" — and the SDK has no run-event-history API to power it.

Future Multi-Agent View (01-product-pages.md:162-178): not present (only a single SubAgentCard chip exists).
