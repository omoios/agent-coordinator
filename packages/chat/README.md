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

## Build & deploy

```bash
npm run build                  # vite build → dist/client/ + dist/ssr/
npm run preview                # vite preview — serve the built SPA locally
npm run test                   # vitest run (happy-dom, React Testing Library)
```

Deploy to Cloudflare via:

```bash
npx void deploy --prod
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
