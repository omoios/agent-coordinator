# Chat App Plan — Personal Claude-Desktop-style client

> **Goal.** A single-user web app that feels like Claude Desktop: sidebar of sessions on the left, streaming chat with tool cards in the middle, settings page for the api-key. Built on `@agent-coordinator/sdk` so the same protocol the CLI uses powers the web surface.

## TL;DR

- **Vite + React SPA.** No app server, no Next.js, no auth dance. The user pastes their `x-api-key` once into a settings page; the SPA stores it in `localStorage` and hits the deployed worker direct.
- **`@assistant-ui/react`** for the chat UI (sibling of the `@assistant-ui/react-ink` package the CLI already uses — same `ChatModelAdapter` contract).
- **TanStack Router** for `/sessions/:id`, `/new`, `/settings`.
- **Tailwind + shadcn/ui** for everything that isn't the chat itself.
- Three small refactors before the app exists: make the SDK work in browsers, add CORS to the worker, extract the assistant-ui adapter into a shared package the CLI and web app both consume.

## Stack

| Layer | Pick | Why |
|---|---|---|
| Bundler | **Vite** | static SPA, no SSR needed; fastest iteration loop |
| UI runtime | **React 19** | matches the CLI's React major; assistant-ui requires it |
| Chat primitives | **`@assistant-ui/react`** + **`@assistant-ui/react-markdown`** | `Thread` / `Composer` / `Message` / `useLocalRuntime` |
| Routing | **TanStack Router** | type-safe routes; the user explicitly likes it |
| Layout / non-chat UI | **Tailwind + shadcn/ui** | sidebar, settings, dialogs |
| App-level state | **Zustand** | api-key, current session id, sidebar list cache |
| SDK | **`@agent-coordinator/sdk`** | already exists, single source of truth for the API surface |
| Optional desktop wrapper | **Tauri** (later) | OS keychain for api-key + actual app icon |

## Repo layout (after this work)

```
packages/
  sdk/                       # already exists — gets a browser-safe streaming.ts
  cli/                       # already exists — refactored to consume the shared adapter
  assistant-adapter/         # NEW — Session.stream() → ChatModelRunResult, no Ink/web specifics
  tool-renderers/            # NEW — pure per-tool summary fns; UI primitives plug in per surface
  web/                       # NEW — Vite + React + TanStack + assistant-ui SPA
```

`assistant-adapter` and `tool-renderers` live as separate packages so neither pulls in `ink` or `react-dom` until the consumer does.

## Phase 1 — prerequisites (no app yet)

These three are independent of the chat app and unblock it. They land first as a single PR.

### 1a. SDK: browser-compatible streaming

**Problem**: `packages/sdk/src/streaming.ts` does `import WebSocket from "ws"` — Node-only.

**Fix**: split into two entry points and use the `package.json#exports` conditions.

```jsonc
// packages/sdk/package.json
{
  "exports": {
    ".": {
      "browser": { "types": "./dist/index.d.ts", "default": "./dist/index.browser.js" },
      "node":    { "types": "./dist/index.d.ts", "default": "./dist/index.node.js" },
      "default": { "types": "./dist/index.d.ts", "default": "./dist/index.node.js" }
    }
  }
}
```

```ts
// streaming.browser.ts
const W = globalThis.WebSocket;

// streaming.node.ts
import W from "ws";
```

Both files re-export the same `runPrompt`. Existing CLI / SDK smoke tests stay green.

**Acceptance**: a Vite project that imports `@agent-coordinator/sdk` and calls `session.stream()` from the browser doesn't fail at bundle or runtime.

### 1b. Worker: CORS

**Problem**: The deployed worker has no `Access-Control-Allow-*` headers. A browser will fail the `/api/me` preflight.

**Fix**: Hono `cors()` middleware in `src/index.ts`, before any route.

```ts
import { cors } from "hono/cors";

app.use("*", cors({
  origin: (env) =>
    env.ALLOWED_ORIGINS?.split(",") ?? ["http://localhost:5173"],
  allowHeaders: ["Content-Type", "x-api-key", "Authorization"],
  allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  exposeHeaders: ["Set-Cookie"],
  credentials: true,
  maxAge: 600,
}));
```

`ALLOWED_ORIGINS` lives in `wrangler.jsonc` `vars` (comma-separated). Vite dev origin (`localhost:5173`) goes there during phase 2.

**Acceptance**: from a `localhost:5173` page, `fetch('/api/me', { headers: { 'x-api-key': … } })` succeeds; preflight returns 204 with the right headers. New vitest case in `test/route.test.ts` verifies the OPTIONS preflight.

### 1c. Extract `packages/assistant-adapter`

**Problem**: `packages/cli/src/adapter.ts` is ~120 LOC of `Session.stream()` → `ChatModelRunResult` translation. The web app needs the identical logic. Don't fork it — extract.

**Layout**:

```
packages/assistant-adapter/
  src/
    index.ts                # exports createAdapter(client, opts)
  package.json              # peer-deps: @assistant-ui/react-core (not -ink, not -react)
```

The adapter only knows about the `ChatModelAdapter` interface from `@assistant-ui/core` (which both `react-ink` and `react` re-export). That's the seam.

CLI's `adapter.ts` shrinks to a re-export. Web app imports the same thing. Tool-renderer registry gets the same treatment in `packages/tool-renderers/`.

**Acceptance**: CLI tests (13/13) still pass; SDK smoke (3/3) still passes; new package has its own type-check.

## Phase 2 — App skeleton + settings + key gate

Bootstrap `packages/web/`:

- `npm create vite@latest -- --template react-ts`
- Tailwind + shadcn init
- TanStack Router setup with three placeholder routes
- Zustand store for `{ apiKey, baseUrl }`

**Settings page** (`/settings`):
- Input for api-key (paste from `/api/auth/api-key/create` flow)
- Optional input for `baseUrl` (defaults to the deployed worker)
- "Verify" button that calls `ac.me()` and shows `userId / organizationId` on success or the typed error message on failure
- "Sign out" wipes localStorage

**Key gate**:
- A top-level `<RequireKey>` wrapper. If no key in localStorage, redirect to `/settings`. Otherwise render the requested route.

**Acceptance**: I can paste a key, hit Verify, see "Logged in as <userId>", refresh the page, still be logged in.

## Phase 3 — Sidebar + session list

**Sidebar** (240px fixed, collapsible later):
- "+ New session" button at top → opens a modal
- Sessions grouped by recency: Today / Yesterday / Last 7 days / Older
- Each row: title + age + active-state dot (if streaming)
- Click → TanStack Router nav to `/sessions/:id`
- Bottom: settings ⚙ button

**Data fetching**:
- `useSessions()` hook calls `ac.sessions.list()` on mount
- Polls every 30s and on window-focus (cheap; D1 read)
- Optimistic prepend when "+ New session" fires before the server round-trip lands

**New session modal**:
- Title (required)
- Repo (default from settings, override per-session)
- Model (default from settings, dropdown of known Fireworks models)
- Submit → `ac.sessions.create()` → `session.start()` → nav to `/sessions/<id>`

**Acceptance**: I can create a session, see it appear in the sidebar, click between two sessions and route correctly.

## Phase 4 — Chat surface (the actual point)

**Layout**: header (model + repo + session menu) on top of `<Thread>` on top of composer.

**Thread**: assistant-ui's `Thread.Root` + `Thread.Messages` + `Composer`. The shared `assistant-adapter` plugged into `useLocalRuntime`.

**Per-message rendering**:
- User messages: simple bubble, no decorations
- Assistant messages: tool cards inline (when present), reasoning collapsible above the answer, markdown body below
- Empty state: "Send a message to begin." with a hint about Cmd+Enter

**Behavior**:
- Cmd+Enter / Ctrl+Enter to send
- Esc to cancel an in-flight run (calls `session.stop()`)
- `⌘K` opens session search (pulls from sidebar list, fuzzy match on title)

**Acceptance**: Open session, type "tell me a haiku about Cloudflare", press Cmd+Enter, see tokens stream in. Hit Esc → run stops within a second.

## Phase 5 — Tools + reasoning UX

Port `packages/tool-renderers/` to React JSX. Each tool gets a card matching the CLI design:

```
┌────────────────────────────────────────────────────────┐
│ ✓ 🔧 read README · 7L · 128B          [▸ expand]      │
│   args: {"filePath":"/workspace/Hello-World/README"}  │  ← only when expanded
│   out:  Hello World!                                  │  ← only when expanded
└────────────────────────────────────────────────────────┘
```

- Per-card expand state (not global like `Ctrl+T`) — click ▸ to expand a single tool. shadcn `<Collapsible>`.
- Status glyph in the summary stays even when collapsed.
- `edit` cards render a real diff view with red `-` / green `+` lines.

**Reasoning**:
- Live "thinking · <last 120 chars>" status while streaming, same as CLI.
- After completion: collapsible header `▸ reasoning · 12 lines · 1432 chars`. Click to expand.
- Per-message state, not global.

**Acceptance**: Ask the agent to do something tool-heavy ("read README and summarize"). See multiple tool cards with status transitions, expand one to see args + output, view reasoning if curious.

## Phase 6 — Power-user surfaces

Picked off later, prioritized by what hurts:

1. **Session menu** (right-click on sidebar row): rename, delete, clone, set default for new prompts.
2. **Secrets manager** (`/secrets`): list `tenant_secret` keys, add via SDK `client.secrets.set()`, remove, with a clear "values are write-only" callout.
3. **File upload** (drag onto the chat): `session.files.put()` with the file content; show as an inline "📎 attached.txt → /workspace/" message.
4. **Session search** (`⌘K`): fuzzy match on session title; navigate.
5. **Per-session settings**: rename title, change model mid-conversation, view sandbox status (idle / spawning / ready / failed).
6. **Tauri wrap**: same SPA, but desktop window with the api-key in OS keychain instead of localStorage.

## Component map

```
packages/web/src/
  main.tsx                    # router + providers
  store.ts                    # Zustand: { apiKey, baseUrl }
  routes/
    __root.tsx                # <RequireKey>; sidebar layout
    settings.tsx              # /settings — paste key, verify, sign out
    sessions.$id.tsx          # /sessions/:id — main chat
    new.tsx                   # /new — creates a session and redirects
  components/
    Sidebar.tsx
    SessionList.tsx
    NewSessionDialog.tsx
    ChatHeader.tsx
    Thread.tsx                # wraps assistant-ui Thread + Composer
    Message.tsx               # custom MessagePrimitive renderer
    ReasoningBlock.tsx
    ToolCard.tsx
    DiffView.tsx              # for `edit` tool
  hooks/
    useClient.ts              # AgentCoordinator instance from store
    useSessions.ts            # list, poll, optimistic prepend
    useAdapter.ts             # createAdapter(session) → ChatModelAdapter
```

## Data flow

```
User pastes key  →  Zustand.apiKey = '…'  →  localStorage
                       │
                       ▼
useClient()  →  new AgentCoordinator({ apiKey, url })
                       │
        ┌──────────────┴──────────────┐
        ▼                              ▼
useSessions()                useAdapter(session)
   list / poll                 wraps SDK session.stream
        │                              │
        ▼                              ▼
   <Sidebar>                   <Thread> via assistant-ui runtime
```

State that matters:

- **App-level (Zustand)**: api-key, base url, default repo / model
- **Per-route**: which session id is active (URL is the source of truth — TanStack Router params)
- **Per-message (assistant-ui runtime)**: messages, isRunning, content, etc. — runtime owns this; we don't duplicate it
- **No global session list cache** — `useSessions()` re-fetches on focus / interval; React Query optional but Zustand selectors are enough at this scale

## Out of scope for v1

| Feature | Why not now |
|---|---|
| Multi-user / shared sessions | requires a BFF or Better Auth flow — different product |
| Full-text search across sessions | needs a worker route that scans D1; nobody's hitting the limit yet |
| Local message persistence | everything's in the DO already; offline support is a v2 concern |
| Attachments beyond plain text | `files.put` is text/base64 today; binary upload UX is a project of its own |
| Plugin / custom MCP marketplace | parked until the MCP server-management endpoint exists |

## Open questions (please answer before phase 2)

1. **Hosting**: Cloudflare Pages (cheap, works), Vercel (more polish, more vendor), or just `vite build` + push to a static bucket? My pick: Cloudflare Pages, same account as the worker.
2. **Domain**: subdomain of the worker (e.g. `app.agent-coordinator.kevin-c73.workers.dev`) or something custom (`omoios.app`)? Affects the CORS allowlist.
3. **Tauri now or later**: building the SPA is the hard part; Tauri wrap is a weekend later. Defaulting to "later".
4. **Default model**: keep `kimi-k2p5-turbo` or switch (Kimi reasoning eats wall-clock; for chat you might prefer a non-thinking model)? Affects perceived snappiness more than anything else.

## Risks

- **Browser WebSocket reconnects**: the SDK's current streaming path opens one WS per turn and closes it on `done`. Long sessions with reconnection drift could surface bugs. Mitigation: add reconnect/back-off logic in the browser entry only if it actually breaks in practice.
- **assistant-ui v0.x churn**: `@assistant-ui/react` is younger than `react-ink`. APIs may shift between minor versions. Mitigation: pin exact versions; don't upgrade reactively.
- **CORS mistakes**: easy to set `*` and forget; less easy to allow only `localhost:5173 + production-domain`. Mitigation: env-driven allowlist, e2e test that a wrong-origin call gets blocked.
- **Streaming under HTTPS via Cloudflare Pages**: WebSocket Secure to a different origin (the worker) is fine; just make sure the dev `vite.config.ts` doesn't proxy WS through itself.

## Order of work I'd ship

1. **PR 1 — Phase 1 prereqs.** SDK browser-compat + worker CORS + extract `assistant-adapter` and `tool-renderers`. CLI keeps working; CI green; no app yet.
2. **PR 2 — Phase 2.** Vite scaffold + settings + key gate. Tailwind + shadcn + Zustand. No chat surface yet; you can paste a key and see "Logged in as".
3. **PR 3 — Phase 3.** Sidebar + session list + new-session dialog. You can browse and create sessions; clicking one routes to a placeholder.
4. **PR 4 — Phase 4.** Chat surface with the shared adapter. End of this PR you can have a real conversation.
5. **PR 5 — Phase 5.** Tool cards + reasoning collapse. End of this is "feels like Claude Desktop".
6. **Phase 6** is feature-by-feature, no rush.

Each PR has its own acceptance criteria above and stays under ~500 LOC of net new code.
