# Chat UI → Backend API Audit

> Generated: 2026-06-03
> Scope: `packages/chat/` — every UI piece mapped to existing backend APIs, data interfaces, and WebSocket dependencies.
> Intended audience: Developers wiring the chat frontend to real backend data stores.

---

## LEGEND

| Label | Meaning |
|-------|---------|
| **Live WS** | Uses WebSocket streaming (must handle via zustand/atalomy mediator) |
| **Live HTTP** | Uses fetch-based API calls |
| **Static/hardcoded** | Uses inline constants or fixture data — no backend call made |
| **Stub** | Component returns `null` — not wired |
| **N/A** | Pure layout/animation — no data needed |

---

## 1. THREAD / CHAT SURFACE

### 1.1 `Thread` — `src/components/thread.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Full message thread: user messages, assistant messages with streaming text, reasoning blocks, tool calls/results, branch pickers, action bars |
| **Current data source** | **Live WS** (real mode) or **Static** (mock/demo mode) |
| **Backend API** | `GET /api/sessions/:id/ws` — WebSocket upgrade → bidirectional event stream |
| **SDK wrapper** | `@agent-coordinator/sdk` → `session.stream()` → `streaming-core.ts` |
| **Data interface** | [`StreamEvent`] from WS: `token`, `reasoning`, `tool_call`, `step_start`, `step_finish`, `error`, `done` — translated through `adapterPartsToNative()` → native `tool-call` parts |
| **WS required?** | **YES** — this is the primary streaming surface. All real-time tokens, reasoning, tool calls come over WS. |
| **How to handle WS** | Already handled via `useChatStore` (zustand) as mediator. See §10 for the full mediator approach. |
| **Notes** | In mock/demo mode: self-contained fixture replay (no backend needed). The WS connection is managed by the SDK, not the component itself. |

### 1.2 `ThreadWelcome` — internal sub-component

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Greeting: "Hello there! How can I help you today?" + 2 suggestion chips |
| **Current data source** | **Static/hardcoded** — prompts hardcoded in source |
| **Backend API** | None — could read from thread config or LLM-suggested prompts |
| **WS required?** | No |
| **Notes** | Suggestions could be dynamic (based on context/recent history) but are currently static |

### 1.3 `UserMessage` / `AssistantMessage`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Individual message bubbles with text, reasoning, tool calls (routed through tool registry) |
| **Current data source** | **Live WS** — message content comes from adapter in real mode |
| **Backend API** | `GET /api/sessions/:id/messages` — HTTP fallback for reloading past messages |
| **Data interface** | `MessageRow` from D1 SQLite: `{ id, author_id, content, status, model, created_at, started_at, completed_at, error_message }` |
| **WS required?** | **YES** — streaming content arrives via WS |
| **Notes** | Message content in the database stores the final assembled content (with all tool calls attached). The WS delivers incremental parts that accumulate into the final message. |

### 1.4 `BranchPicker` — internal sub-component

| Aspect | Detail |
|--------|--------|
| **Data displayed** | "N / Count" branch navigation for branched messages |
| **Current data source** | **Computed** — reads branch state from assistant-ui runtime (no backend persistence) |
| **Backend API** | None — branching not persisted to backend |
| **WS required?** | No |
| **Notes** | Branch state is ephemeral. No backend support for branch persistence or retrieval. ActiveThreadId is stored in zustand but never used for message indexing. |

### 1.5 `Composer` — internal sub-component

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Text input area + Send/Cancel buttons |
| **Current data source** | **Live WS** — user input flows through `onNew()` → `streamReal()` → adapter.run() → WS |
| **Backend API** | `POST /api/sessions/:id/messages` — create a message (HTTP alternative) OR `{"type":"prompt","content":"...","author_id":"..."}` via WS |
| **Data interface** | WS: `{ type: "prompt", content, author_id }` → DO responds `{ type: "prompt_created", messageId }` |
| **WS required?** | **YES** — in real mode, the prompt is sent via the adapter which manages the WS internally |
| **Notes** | The SDK's `session.stream()` sends the prompt as a message POST and receives streaming via WS. Raw WS protocol would send `{"type":"prompt"}` directly. |

### 1.6 `UserActionBar` / `AssistantActionBar`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Action buttons: Edit, Copy, Export Markdown, Reload/Regenerate |
| **Current data source** | **UI only** — actions trigger runtime operations (edit composer, copy to clipboard, export, reload) |
| **Backend API** | **Reload**: would need to re-send the last prompt (no direct "regenerate" endpoint exists) |
| **WS required?** | Yes for reload (needs new prompt WS stream) |
| **Notes** | Export/Copy are client-side only. Edit triggers inline edit composer. Reload calls `onNew` with the same content — no dedicated "regenerate" API. |

---

## 2. ATTACHMENT COMPONENTS (ALL STUBS)

### 2.1 `ComposerAttachments`, `ComposerAddAttachment`, `UserMessageAttachments`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Nothing — all three return `null` |
| **Current data source** | **Stub** — no attachment adapter wired |
| **Backend API** | `POST /api/sessions/:id/files` — write a file into the sandbox at a given path |
| **Data interface** | Request: `{ path: string, content: string, encoding?: "base64" }` → Response: `{ success: boolean, bytes?: number, path?: string, error?: string }` |
| **WS required?** | No (HTTP) — but the file put result (`file_put_ack`) comes back as a WS event in the sandbox_event envelope |
| **Notes** | Major gap. Three attachment stubs exist but none are wired. To implement: `@assistant-ui/react` has `AttachmentAdapter` interface — wire it to `POST /api/sessions/:id/files`. |

---

## 3. TOOL / CARD COMPONENTS

All 14 tool cards are **static/receptive** — they receive data via props from the assistant-ui runtime. None fetch data independently.

### 3.1 `FileReadCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | File path, line range, language badge, file content rendered via @pierre/diffs |
| **Backend API** | No direct API — content comes from the tool call result via WS (`tool_call` → `tool_result` stream) |
| **WS required?** | Yes — tool call results arrive via WS sandbox_event envelope |
| **Data interface** | `tool_call` WS event: `{ callId, tool: "read", args: {file_path, startLine?, endLine?}, output: string }` |

### 3.2 `FileEditCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | File path, +/- diff counts, unified patch diff |
| **Backend API** | Same as FileReadCard — data comes from tool call stream |
| **WS required?** | Yes |
| **Data interface** | Tool call with `hunks: {type: "added"|"removed"|"context", content: string}[]` |

### 3.3 `FileCreateCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | File path, language badge, "created" badge |
| **Backend API** | Same pattern |
| **WS required?** | Yes |

### 3.4 `TerminalCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Command, exit code (color-coded), stdout, stderr, duration |
| **Backend API** | Same pattern |
| **WS required?** | Yes |

### 3.5 `SearchResultCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Grep/glob/list search: pattern, path, match count, highlighted results |
| **Backend API** | Same pattern (results from sandbox tool execution) |
| **WS required?** | Yes |

### 3.6 `WebResultCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Webfetch/websearch: URL/query, byte count, result text with link detection |
| **Backend API** | Same pattern (results from sandbox tool execution) |
| **WS required?** | Yes |

### 3.7 `SubAgentCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Agent name, description, animated status indicator (spawning, running, complete, error) |
| **Backend API** | Same pattern — sub-agent launches are reported as tool calls from the sandbox |
| **WS required?** | Yes |

### 3.8 `SkillLoadCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Puzzle icon, skill name, description, "Loaded" badge |
| **Backend API** | Same pattern |
| **WS required?** | Yes |

### 3.9 `McpCallCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | ⚡ icon, "MCP: server.tool", args JSON, optional result |
| **Backend API** | Same pattern — MCP calls flow through the bridge WS |
| **WS required?** | Yes |

### 3.10 `QuestionCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Question text, option list (radio/checkbox), "Recommended" badge, Submit button |
| **Backend API** | WS: submit action via `addResult()` callback → runtime → relayed to sandbox |
| **WS required?** | Yes — human-in-the-loop answer flows back through the WS |
| **Notes** | This is the only card that sends data BACK (user response to a question). The `addResult()` callback from the tool registry wires into the runtime's submit channel. |

### 3.11 `ActivityChip`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Summary pill with optional expandable details |
| **Backend API** | Same WS pattern |
| **WS required?** | Yes |

### 3.12 `ErrorCard`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Error message, severity icon, optional stack trace |
| **Backend API** | Same WS pattern — or via `POST /api/sessions/:id/messages` HTTP fallback |
| **WS required?** | Yes (preferred) or No (HTTP fallback) |

---

## 4. PROSE / CODE RENDERING

### 4.1 `MarkdownRenderer` / `StreamingMarkdownRenderer`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Markdown prose with math (KaTeX), fenced code (Shiki via @pierre/diffs), mermaid diagrams |
| **Current data source** | **Static/receptive** — receives markdown string as prop |
| **Backend API** | None (rendering concern only) |
| **WS required?** | No — pure client-side rendering |
| **Notes** | Mermaid is lazy-loaded via dynamic `import("mermaid")` on the client. Works offline. |

### 4.2 `CodeBlock` / `InlineCode`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Language-labelled code blocks with copy button; inline code spans |
| **Current data source** | **Static/receptive** |
| **Backend API** | None |
| **WS required?** | No |

### 4.3 `ReasoningBlock`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | "◇ Reasoning" collapsible block with thinking text, line/char stats |
| **Current data source** | **Static/receptive** — content from WS reasoning events |
| **Backend API** | WS `reasoning` event in sandbox_event envelope |
| **WS required?** | **YES** — reasoning deltas are streamed via WS |
| **Notes** | The reasoning content comes as incremental deltas, accumulated in the runtime and rendered here |

---

## 5. SHELL / LAYOUT (NON-CHAT PAGES)

### 5.1 `AppShell`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Full sidebar navigation: 4 groups, 12 nav items (hardcoded), "Automation Workz · demo" footer |
| **Current data source** | **Static/hardcoded** — NAV array with hardcoded labels, icons, hrefs |
| **Backend API** | None for nav structure — org name/user info could come from `/api/me` or `/api/auth/get-session` |
| **Data interface** | `SessionResponse` from `/api/auth/get-session`: `{ user: { id, email, name, image }, session: { id } }` |
| **WS required?** | No |
| **Notes** | Nav items are hardcoded. Footer shows "Automation Workz · demo". Real mode needs to fetch org name from control plane. See page-specific audit below for which pages are static vs live. |

### 5.2 `PageBody`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Content padding wrapper (max-w-6xl, responsive padding) |
| **Data source** | **N/A** — layout-only |
| **Backend API** | None |
| **WS required?** | No |

### 5.3 `ApplicationShell3/5/9`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Variant sidebar explorations (unused) |
| **Current data source** | **Static/hardcoded** — reference components only |
| **Backend API** | None — not wired into any page |
| **WS required?** | No |

---

## 6. PAGES — DETAILED AUDIT

### 6.1 Chat (`/`) — `pages/index.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Full chat thread with streaming assistant responses |
| **Current data source** | **Live WS** (real mode) or **Static** (mock/demo) |
| **Backend API** | WS: `GET /api/sessions/:id/ws`; HTTP: `POST /api/sessions/:id/messages`, `POST /api/sessions/:id/start`, `GET /api/sessions/:id` |
| **WS required?** | **YES** — primary real-time surface |
| **Data via SDK** | All calls go through `@agent-coordinator/sdk` → `AgentCoordinator` client → `Session` resource |

### 6.2 Sign-in (`/signin`) — `pages/signin.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Sign-in form (email + password), GitHub OAuth button, mode toggle (sign-in vs sign-up) |
| **Current data source** | **Live HTTP** — `getConfig()`, `getSession()`, `signInEmail()`, `signUpEmail()`, `signInGithubUrl()` |
| **Backend API** | `GET /api/config` (no auth), `POST /api/auth/sign-in/email`, `POST /api/auth/sign-up/email`, `POST /api/auth/sign-in/social`, `GET /api/auth/get-session` |
| **WS required?** | No |
| **Data interface** | `AppConfig`: `{ emailPassword, githubConfigured, githubAppConfigured }`; `SessionResponse`: `{ user, session }` |
| **Notes** | Fully wired to live backend. Gracefully degrades if worker unreachable. |

### 6.3 Account (`/account`) — `pages/account.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | User profile (avatar, name, email), GitHub connection status, token revealer |
| **Current data source** | **Live HTTP** — `getSession()`, `getGithubStatus()`, `getGithubToken()`, `linkGithubUrl()`, `signOut()` |
| **Backend API** | `GET /api/me/github`, `GET /api/me/github/token`, `POST /api/auth/link-social`, `POST /api/auth/sign-out` |
| **WS required?** | No |
| **Data interface** | `GithubStatus`: `{ linked, accountId?, scope?, expiresAt? }` |
| **Notes** | Fully wired to live backend. Token viewer decrypts and reveals the stored GitHub token. |

### 6.4 Repos (`/repos`) — `pages/repos.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Create repo form + list of user repos with privacy badges, descriptions, default branch |
| **Current data source** | **Live HTTP** — `listRepos()`, `createRepo()` |
| **Backend API** | `GET /api/me/github/repos`, `POST /api/me/github/repos` |
| **WS required?** | No |
| **Data interface** | `UserRepo`: `{ id, name, fullName, private, htmlUrl, description, defaultBranch, updatedAt }` |
| **Notes** | Fully wired to live backend. Creates repos on GitHub via stored OAuth token. |

### 6.5 Runs History (`/runs`) — `pages/runs/index.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Runs table: time, task, repo, actor, status, cost. Detail drawer with results, artifacts. Filter bar. |
| **Current data source** | **Static/hardcoded** — `DEMO_RUNS` from `demo-data.ts` (4 hardcoded runs) |
| **Backend API** | `GET /api/runs` (list), `GET /api/runs/:id` (detail), `POST /api/runs/:id/approval` |
| **WS required?** | No |
| **Data interface** | `RunRow` from Postgres: `{ id, organizationId, sessionId, userId, status, model, provider, costInCents, startedAt, completedAt, ... }` |
| **Notes** | **Data gap** — currently static. Swap `DEMO_RUNS` for `client.runs.list()` via SDK. Filter bar is purely visual (Select components do nothing). |

### 6.6 Run Review (`/runs/[id]/review`) — `pages/runs/[id]/review.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | (Not read in detail — assume run detail + diff view) |
| **Current data source** | Likely static `findRun()` from `demo-data.ts` |
| **Backend API** | `GET /api/runs/:id` (with events and approvals) |
| **WS required?** | No |
| **Notes** | **Data gap** — needs wiring to real API |

### 6.7 Start / New Task (`/start`) — `pages/start.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Task text input, repo select, env select, mode select, suggested tasks, recent workspaces, recent runs |
| **Current data source** | **Static/hardcoded** — `DEMO_REPOS`, `DEMO_RUNS`, `DEMO_SUGGESTED_TASKS` |
| **Backend API** | `GET /api/me/github/repos` (repos list), `GET /api/environments` (env list), `GET /api/runs` (recent runs), `POST /api/sessions` (create session from task) |
| **WS required?** | No |
| **Data interface** | `UserRepo[]`, `EnvironmentProfile[]`, `RunRow[]` |
| **Notes** | **Data gap** — fully static. "Start task" button does nothing (no submit handler). Repo select uses DEMO data. |

### 6.8 Secrets (`/settings/secrets`) — `pages/settings/secrets.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Secrets table: name, scope, status, last used, used by. Missing secret alert. Detail drawer with allowed repos, usage, rotator. |
| **Current data source** | **Static/hardcoded** — `DEMO_SECRETS` from `demo-data.ts` |
| **Backend API** | `GET /api/secrets`, `PUT /api/secrets/:key`, `DELETE /api/secrets/:key` |
| **WS required?** | No |
| **Data interface** | `SecretSummary`: `{ key, scope, scopeId, status, version, createdAt, lastUsedAt, usedBy }` (API). `DemoSecret` in UI has extra fields not in API. |
| **Notes** | **Data gap** — fully static. Create/update/delete buttons are visual only. Swap `DEMO_SECRETS` for `client.secrets.list()`. |

### 6.9 API Keys (`/settings/api-keys`) — `pages/settings/api-keys.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Keys table: name, template, scope, last used, status. Create dialog with purpose, repos, envs, modes, limits. Copy key display. |
| **Current data source** | **Static/hardcoded** — `DEMO_API_KEYS` from `demo-data.ts` |
| **Backend API** | `POST /api/auth/api-key/create`, `GET /api/auth/api-key/list`, `POST /api/auth/api-key/delete` |
| **WS required?** | No |
| **Data interface** | Better Auth `apiKey` plugin — `{ id, key, name, organizationId, scopes, restrictions, limits, createdAt, lastUsedAt, revokedAt }` |
| **Notes** | **Data gap** — fully static. "Create key" dialog collects data but submits nothing — transitions to fake-created step with fake key. The real `POST /api/auth/api-key/create` endpoint exists (mints real keys) but isn't wired. |

### 6.10 Models & Providers (`/settings/models`) — `pages/settings/models.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Provider keys table (name, label, status, detail), Model defaults by role, Future Gateway placeholder |
| **Current data source** | **Static/hardcoded** — `DEMO_PROVIDER_KEYS`, `DEMO_MODEL_DEFAULTS` |
| **Backend API** | None obvious — provider keys are stored as secrets (injected to sandbox) not as a separate API resource |
| **WS required?** | No |
| **Notes** | **Data gap** — fully static. No backend API for provider key management exists yet. This page may remain a planning/placeholder UI. |

### 6.11 Usage & Billing (`/settings/usage`) — `pages/settings/usage.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Monthly totals (runs, runtime, spend, storage), usage by repo, usage by API key |
| **Current data source** | **Static/hardcoded** — `DEMO_USAGE` from `demo-data.ts` |
| **Backend API** | No dedicated usage API endpoint exists. Could compute from `GET /api/runs` (aggregate costs). |
| **WS required?** | No |
| **Notes** | **Data gap** — fully static. A real usage API would need to be built (aggregating postgres run data). |

### 6.12 Org Settings (`/settings/org`) — `pages/settings/org.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Org name, plan, region cards + sections menu (Members, Teams, GitHub Installations, API Keys, Secrets, Models, Usage, Audit Logs, Retention, Security) |
| **Current data source** | **Static/hardcoded** — `ORG` constant + `SECTIONS` array |
| **Backend API** | `GET /api/auth/get-session` (org info), Better Auth organization endpoints |
| **WS required?** | No |
| **Notes** | **Data gap** — org name "Automation Workz" is hardcoded. "Members" and "Teams" are TBD (sections link to `#`). |

### 6.13 Audit Logs (`/audit`) — `pages/audit.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | Audit events table: time, actor, event (badge), details. Filter bar (actor, resource, event, date, search). |
| **Current data source** | **Static/hardcoded** — `DEMO_AUDIT` from `demo-data.ts` |
| **Backend API** | `GET /api/audit` — returns last 50 audit log entries (owner-only) |
| **WS required?** | No |
| **Data interface** | `AuditLog[]`: `{ id, organizationId, actor, event, details, createdAt }` |
| **Notes** | **Data gap** — fully static. Swap `DEMO_AUDIT` for SDK `client.audit.list()`. Filters are visual only. |

### 6.14 Onboarding GitHub (`/onboarding/github`) — `pages/onboarding/github.tsx`

| Aspect | Detail |
|--------|--------|
| **Data displayed** | GitHub App installation flow |
| **Current data source** | **Live** — likely calls `linkGithubUrl()` and redirects to GitHub |
| **WS required?** | No |

---

## 7. DATA STORE (ZUSTAND)

### 7.1 `useChatStore` — `src/store/chat-store.ts`

| Aspect | Detail |
|--------|--------|
| **Purpose** | Global chat state: `messages[]`, `activeThreadId`, `suggestions[]`, `isRunning` |
| **Persistence** | localStorage (`agent-coordinator-chat` key, v1). Messages survive page refresh. |
| **Backend API** | None — pure client-side state. `activeThreadId` stored but never used to index or reload messages. |
| **WS required?** | **YES** — the store is the mediator between WS data and UI. WS events → `updateMessage()` → UI re-renders. |
| **Notes** | **Data gap**: No backend persistence for messages. On page reload in real mode, the SDK Session object is lost — next turn creates a new session. To fix: wire `GET /api/sessions/:id/messages` on load, save `activeSessionId`, and restore messages from backend. |

---

## 8. RUNTIME / ADAPTERS

### 8.1 `useChatRuntime` — `src/lib/chat-runtime-store.ts`

| Aspect | Detail |
|--------|--------|
| **Purpose** | Creates assistant-ui `ExternalStoreRuntime` connected to zustand store. Handles mock/demo/real mode dispatch. |
| **Data source** | **Mode-dependent**: mock (static fixture) / demo (sample conversation) / real (WS → adapter → runtime) |
| **Backend API** | Real mode: `@agent-coordinator/sdk` → `session.create()`, `session.start()`, `session.stream()`, `session.stop()` |
| **WS required?** | **YES** — `session.stream()` uses WebSocket internally |
| **Notes** | This is the central orchestration point. Any new real-time feature must flow through here (or zustand store → runtime pattern). |

### 8.2 `createRealRuntime` — `src/lib/real-adapter.ts`

| Aspect | Detail |
|--------|--------|
| **Purpose** | Creates SDK-backed `ChatModelAdapter` for real mode |
| **Backend API** | `@agent-coordinator/sdk` → `AgentCoordinator` client → all session endpoints |
| **Data interface** | `RealModeConfig`: `{ apiKey, baseUrl?, repo?, branch?, model?, sessionId?, title?, turnTimeoutMs?, onSessionReady? }` |
| **Notes** | Lazy-init: adapter is created on first user turn to avoid blocking on missing apiKey in mock/demo mode. |

### 8.3 `adapterPartsToNative` — `src/lib/chat-runtime-store.ts`

| Aspect | Detail |
|--------|--------|
| **Purpose** | Translates `agentctl-tool` parts (from shared OpenCode adapter) → native `tool-call` parts that assistant-ui routes through tool registry |
| **Data interface** | Input: `{ type: "agentctl-tool", toolCallId, toolName, argsText, result? }[]` → Output: `{ type: "tool-call", toolCallId, toolName, args, argsText, result? }[]` |
| **Notes** | This translation layer exists because the CLI adapter emits one part type and assistant-ui expects another. If we build a native assistant-ui adapter, this could be eliminated. |

---

## 9. CONTROL PLANE CLIENT

### 9.1 `control-plane.ts` — `src/lib/control-plane.ts`

| Aspect | Detail |
|--------|--------|
| **Purpose** | Thin fetch-based client for auth/profile surfaces (NOT the chat runtime) |
| **Backend API** | `GET /api/config`, `GET /api/auth/get-session`, `POST /api/auth/sign-in/email`, `POST /api/auth/sign-up/email`, `POST /api/auth/sign-out`, `POST /api/auth/sign-in/social`, `POST /api/auth/link-social`, `GET /api/me/github`, `GET /api/me/github/token`, `GET /api/me/github/repos`, `POST /api/me/github/repos` |
| **Data interfaces** | `SessionResponse`, `GithubStatus`, `UserRepo`, `AppConfig` |
| **Transport** | HTTP with `credentials: "include"` (cookies for session auth) |
| **WS required?** | No |
| **Notes** | This is a standalone client NOT used by the chat runtime. Separate from the SDK. Used by: signin, account, repos pages. The SDK (`@agent-coordinator/sdk`) is the chat runtime's client. |

---

## 10. WEBSOCKET DEPENDENCY MAP

| Component | Uses WS? | How | Mediator |
|-----------|----------|-----|----------|
| `Thread` (all sub-components) | **YES** | Via `useChatRuntime` → SDK `session.stream()` → WS connection to `/api/sessions/:id/ws` | `useChatStore` (zustand) |
| `UserMessage` / `AssistantMessage` | **YES** | Message content arrives as WS streamed events | zustand `updateMessage()` |
| `Composer` / Send | **YES** | Prompt sent via WS `{"type":"prompt"}` or HTTP POST then WS stream back | zustand `addMessage()` |
| `QuestionCard` | **YES** | User answer sent back via runtime → WS to sandbox | `addResult()` callback → runtime |
| `ReasoningBlock` | **YES** | Reasoning deltas arrive via WS `sandbox_event {type:"reasoning"}` | zustand accumulates content |
| All 14 tool cards | **YES** | Tool call/result arrives via WS `sandbox_event {type:"tool_call"}` | zustand `updateMessage()` |
| `Reload` action | **YES** | Re-sends prompt → triggers new WS stream | Replays `onNew()` through runtime |
| `Start` / `Stop` actions | **YES** | WS `{"type":"start"}` / `{"type":"stop"}` or HTTP POST equivalents | SDK `session.start()`/`stop()` |

### Components that DO NOT use WS:

| Component | Transport | Reason |
|-----------|-----------|--------|
| `MarkdownRenderer` | None (pure client) | Rendering only |
| `CodeBlock` / `InlineCode` | None | Rendering only |
| `AppShell` | None | Static nav data |
| `Pages/signin` | HTTP | REST auth |
| `Pages/account` | HTTP | REST user profile |
| `Pages/repos` | HTTP | REST GitHub repos |
| `Pages/runs`, `settings/*`, `audit` | HTTP (eventually) | REST CRUD |
| `control-plane.ts` | HTTP | Auth/profile client |

---

## 11. MEDIATOR ARCHITECTURE FOR WS

Current pattern (already working):

```
Browser ←WS→ SessionDO (Durable Object)
                 ↓
            bridge.py (sandbox-runtime)
                 ↓
            OpenCode (sandbox)

Browser state:
  useChatStore (zustand) ← mediator between WS and React
       ↓
  useChatRuntime (useExternalStoreRuntime) ← assistant-ui runtime
       ↓
  Thread / cards ← React components consume runtime state
```

**How this works today:**
1. `session.stream()` in the SDK opens a WS connection
2. WS events arrive → SDK yields `StreamEvent[]`
3. `streamReal()` in `chat-runtime-store.ts` iterates the async generator
4. Each chunk: `adapterPartsToNative()` → `useChatStore.getState().updateMessage()`
5. Zustand store update → React re-renders `Thread` → cards appear

**Key insight**: The zustand store IS already the WS mediator. No additional mediator needed — this pattern already handles:
- **Reconnection**: SDK manages WS lifecycle
- **Message accumulation**: zustand accumulates stream deltas into complete messages
- **State isolation**: WS state stays in zustand, not in React component state
- **Cross-WS coordination**: Single WS per session (one session at a time currently)

**What would change with Atalomy**: Same pattern but swap zustand for Atalomy atoms. The mediator concept is the same.

**What's missing**: Currently there's only ONE WS connection for ONE session at a time. If we add thread-list sidebar (multi-thread), we'd need:
- Multiple WS connections (one per active session)
- A connection pool manager (could live in a custom hook or atom)
- Thread switcher that pauses/resumes WS listeners
- Atalomy atoms could coordinate this better with derived/computed atoms

---

## 12. SUMMARY: ALL DATA GAPS

| UI Piece | Current State | Backend API Exists? | Priority | Effort |
|----------|--------------|---------------------|----------|--------|
| **Chat thread (messages)** | Live WS in real mode | YES — WS + HTTP | Done | — |
| **Attachments** | Stub (returns null) | YES — `POST /api/sessions/:id/files` | **HIGH** | 2-3 days |
| **Thread list / sidebar** | Not implemented | YES — `GET /api/sessions` | **HIGH** | 3-5 days |
| **Message persistence** | localStorage only | YES — `GET /api/sessions/:id/messages` | **HIGH** | 2-3 days |
| **Branch persistence** | Ephemeral | NO — need to implement | Medium | 3-5 days |
| **Runs history** | Static `DEMO_RUNS` | YES — `GET /api/runs` | **HIGH** | 1-2 days |
| **Start page** | Static demo data | YES — repos, sessions APIs exist | Medium | 2-3 days |
| **Secrets** | Static `DEMO_SECRETS` | YES — `GET/PUT/DELETE /api/secrets` | Medium | 1-2 days |
| **API Keys** | Static `DEMO_API_KEYS` | YES — Better Auth apiKey plugin | Medium | 1-2 days |
| **Models** | Static demo data | NO — no provider key API exists | Low | TBD |
| **Usage & Billing** | Static `DEMO_USAGE` | NO — no usage aggregation API | Low | TBD |
| **Org Settings** | Static hardcoded | Partial — org CRUD exists via Better Auth | Low | 1-2 days |
| **Audit Logs** | Static `DEMO_AUDIT` | YES — `GET /api/audit` | Low | 0.5 days |
| **Branch persistence** | None | NO | Low | TBD |
| **Run approval** | Static | YES — `POST /api/runs/:id/approval` | Low | 0.5 days |
| **Asset upload** | Not implemented | No dedicated endpoint | Low | TBD |

### Priority Legend
- **HIGH**: Needed for basic functionality or critical UX gaps
- **Medium**: Important for feature completeness
- **Low**: Nice-to-have / future

---

## 13. APPENDIX: API ENDPOINT QUICK REFERENCE

### Chat / Session Core
| API | Method | Transport | Used By |
|-----|--------|-----------|---------|
| `/api/config` | GET | HTTP | Sign-in page |
| `/api/sessions` | GET/POST | HTTP | Thread list, chat start |
| `/api/sessions/:id` | GET/PATCH/DELETE | HTTP | Thread management |
| `/api/sessions/:id/ws` | GET (upgrade) | **WS** | Chat streaming |
| `/api/sessions/:id/messages` | GET/POST | HTTP | Message list, send |
| `/api/sessions/:id/messages/:messageId` | GET | HTTP | Message detail |
| `/api/sessions/:id/messages/:messageId/events` | GET | HTTP | Stream events replay |
| `/api/sessions/:id/start` | POST | HTTP | Spawn sandbox |
| `/api/sessions/:id/stop` | POST | HTTP | Stop execution |
| `/api/sessions/:id/files` | POST | HTTP | Sandbox file write |

### Auth / Profile
| API | Method | Transport | Used By |
|-----|--------|-----------|---------|
| `/api/auth/*` | ALL | HTTP | Sign-in, sign-up, OAuth, sessions |
| `/api/me` | GET | HTTP | SDK identity |
| `/api/me/api-key` | POST | HTTP | Self-mint API key |
| `/api/me/github` | GET | HTTP | Account page |
| `/api/me/github/token` | GET | HTTP | Token reveal |
| `/api/me/github/repos` | GET/POST | HTTP | Repos page |

### Platform Data
| API | Method | Transport | Used By |
|-----|--------|-----------|---------|
| `/api/runs` | GET | HTTP | Runs history |
| `/api/runs/:id` | GET | HTTP | Run detail |
| `/api/runs/:id/approval` | POST | HTTP | Run review |
| `/api/secrets` | GET | HTTP | Secrets page |
| `/api/secrets/:key` | PUT/DELETE | HTTP | Secrets page |
| `/api/environments` | GET/POST | HTTP | Environments page |
| `/api/environments/:id` | GET/PUT/DELETE | HTTP | Env detail |
| `/api/audit` | GET | HTTP | Audit logs page |
| `/api/webhooks/github` | POST | HTTP | GitHub webhook |

### WS Events (Sandbox → Frontend)
| Event Type | Payload | Rendered By |
|-----------|---------|-------------|
| `token` | `{ content, messageId }` | `TextPart` → `MarkdownRenderer` |
| `reasoning` | `{ content, messageId }` | `ReasoningPart` → `ReasoningBlock` |
| `tool_call` | `{ callId, tool, args, status, output?, messageId }` | Tool registry → card |
| `step_start` | `{ messageId }` | (triggers UI update) |
| `step_finish` | `{ messageId, cost?, reason?, provider?, model? }` | (cost display) |
| `execution_complete` | `{ success, error?, messageId }` | Final message status |
| `artifact` | `{ artifact_type, url?, metadata? }` | Artifact card |
| `error` | `{ error, messageId }` | `ErrorCard` |
| `sandbox_status` | `{ status: "spawning"|"connecting"|"ready"|"stopped"|"failed" }` | Status indicator |