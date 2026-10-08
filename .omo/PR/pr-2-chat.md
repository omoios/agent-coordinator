# feat(chat): chat UI package

## Summary
Adds `packages/chat/` — a Void + React chat UI for the agent-coordinator SDK: a themed,
component-complete chat surface with streaming markdown, tool-call cards, and a demo
conversation. Split out of the `multi-tenant-model-analysis` branch so it can be reviewed and
iterate independently of the backend multi-tenant work (see PR `multi-tenant-core`).

## What it includes
- **Void + React app** scaffolded with a test harness (`feat(chat): scaffold Void + React app`).
- **Render primitives + mock runtime + streaming markdown** — assistant-ui native
  `tools.by_name` + Fallback registry for rendering message parts; `streamdown` for prose,
  `@pierre/diffs` for code/diffs.
- **Assembled chat page** with mocked affordances and **SDK-backed streaming** plus package
  guardrails.
- **Warm brown-red theme + shadcn component set** (50+ components) and **tool-call cards** with
  code theming and a demo conversation.

## Status / scope
- The runtime is currently **mocked/demo** ("mock runtime", "mocked affordances") — this PR is
  the UI package + design system, not a production-wired chat backend.
- Canonical look + theme reference live in `.sisyphus/design-reference/`
  (`Thread.tsx` + brown-red `theme.css`).

## Review notes
- Large diff is mostly the shadcn component set — focus review on the runtime wiring,
  the tool-call card registry, and the streaming integration.
- No control-plane / multi-tenant code is touched by this PR.

## Test plan
- [ ] `packages/chat` builds and the dev server renders the demo conversation
- [ ] Streaming markdown + tool-call cards render correctly
- [ ] Theme matches the design reference

> Draft — refine against the actual `packages/chat/` contents before opening (this body was
> assembled from the chat commit history + design notes, not a line-by-line review of the package).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
