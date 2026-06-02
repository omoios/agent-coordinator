# @agent-coordinator/chat

Single-page chat application built with **Void React Pages** mode (Cloudflare SPA target), React 19, Tailwind v4, and assistant-ui.

## Quick start

```bash
npm install --ignore-scripts  # (avoid sharp native build issues on macOS)
npm run dev                    # starts Vite dev server on port 5174
```

## Mode switching

The app runs in one of two modes controlled by the `VITE_CHAT_MODE` env var:

| Mode | Command | Behaviour |
|------|---------|-----------|
| **mock** (default) | `npm run dev` | Uses the local mock adapter — no backend needed. Good for UI iteration and demos. |
| **real** | `VITE_CHAT_MODE=real npm run dev` | Uses `@agent-coordinator/sdk` + `@agent-coordinator/assistant-adapter` for live streaming from a control-plane sandbox. |

The mode is read once at startup via `getChatMode()` in `src/lib/config.ts`. Switching modes requires restarting the dev server.

### Real mode env

Real mode lazily creates + starts a control-plane session on the first message
and streams tokens/tool-calls back over a WebSocket. It needs:

| Var | Required | Purpose |
|-----|----------|---------|
| `VITE_API_KEY` | yes | API key minted via `/api/auth/api-key/create`. Without it the page shows a "real mode requires an API key" notice instead of streaming. |
| `VITE_BASE_URL` | yes (local) | Control-plane worker URL (e.g. `http://localhost:8789`). Defaults to the deployed worker. The worker's `ALLOWED_ORIGINS` must include this page's origin for CORS. |
| `VITE_MODEL` | recommended | `provider/model`, e.g. `zai-coding-plan/glm-5.1`. Omitted → the sandbox falls back to opencode's default. |
| `VITE_REPO` | recommended | `owner/name` the sandbox clones (e.g. `octocat/Hello-World`). |
| `VITE_BRANCH` | optional | Base branch (default `main`). |

```bash
VITE_CHAT_MODE=real VITE_API_KEY=ac_… VITE_BASE_URL=http://localhost:8789 \
  VITE_MODEL=zai-coding-plan/glm-5.1 VITE_REPO=octocat/Hello-World VITE_BRANCH=master \
  npm run dev
```

Real mode reuses the same `ChatModelAdapter` the CLI uses; its `agentctl-tool`
content parts are translated to native `tool-call` parts (`adapterPartsToNative`)
so the tool registry / `ToolFallback` renders them as cards.

End-to-end smoke (boots a local worker + secret-aware data plane + this page in
real mode against `zai-coding-plan/glm-5.1`): `bash test/e2e/chat-smoke-up.sh`
from the repo root, drive the page at `http://localhost:5174`, then
`bash test/e2e/chat-smoke-down.sh`.

## Build & deploy

```bash
npm run build                  # vite build → dist/client/ + dist/ssr/
npm run preview                # vite preview — serve the built SPA locally
npm run test                   # vitest run (happy-dom, React Testing Library)
```

Deploy to Cloudflare via Void (run from this directory). First-time setup needs
`npx void auth login` and `npx void project link`; after that:

```bash
npx void deploy
```

Or from the repo root, drive it through the deploy CLI (handles preflight checks):

```bash
./deploy.sh chat                  # or: npm run acdeploy -- chat
```

## Architecture

See the plan file at `.sisyphus/plans/separate-chat-page-bootstrap.md` for architecture context, dependency matrix, and verification strategy.

### Source layout

```
pages/               — Void Pages routes (index + layout)
  index.tsx          — chat page entry (wires adapter + AssistantRuntimeProvider)
  layout.tsx         — root layout (imports styles.css)
src/
  components/        — UI components (chat-shell, thread, message, tool-card, etc.)
  lib/
    config.ts        — mode-switch config (VITE_CHAT_MODE)
    mock-adapter.ts  — deterministic mock runtime
    mock-adapter.test.ts
    __tests__/       — guardrail tests
  styles.css         — Tailwind v4 entry
```

## Guardrails

- **No auth** — the chat page has no login, settings, or API-key management.
- **No sidebar** — single-page chat only.
- **Mock is the default** — real mode is opt-in via `VITE_CHAT_MODE=real`.
- **Mock mode makes no backend calls** — the mock adapter is self-contained.
