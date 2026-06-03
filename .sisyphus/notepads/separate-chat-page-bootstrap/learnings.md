# Learnings - Wave 1: Scaffold chat package

## Key Findings

### Void Package Versions
- `void` and `@void/react` latest version: `0.9.0` (not `^0.1.0` as guessed)
- `voidPlugin()` is exported from `"void"` (the main entry), not `"void/vite"`
- `voidReact()` from `"@void/react/plugin"` works as documented
- `void` requires `@void/md` as a peer dependency at matching version

### Void CLI
- `void` CLI does NOT have `build`, `dev`, or `preview` commands
- `void` CLI is for: `init`, `deploy`, `auth`, `project`, `secrets`, `domain`, `database`, `env`, `codegen`, `agent`
- Actual Vite commands (dev/build/preview) are the standard `vite` CLI commands: `vite`, `vite build`, `vite preview`
- Scripts should use `vite` not `void` for dev/build/preview

### Native Build Issues
- `sharp` (dependency of wrangler, which void depends on) fails native build on macOS when node-gyp can't find `node-addon-api`
- Workaround: `npm install --ignore-scripts` works cleanly
- The `sharp` native build failure doesn't affect the actual vite build output

### Void React Pages Mode
- With `pages/` directory present, Void automatically activates Pages mode
- Build output includes both `client` and `ssr` (worker) environments
- Void handles SSR entry generation automatically — no manual entry points needed
- Void generates `wrangler.json` in the SSR dist output automatically
- Tailwind v4 with `@tailwindcss/vite` plugin composes cleanly with Void plugins

## Wave 3: Port render primitives

### ToolCard adaptation
- Source (`packages/web/src/components/ToolCard.tsx`) is 108 lines, fully self-contained
- No zustand/store imports — it's a pure presentational component
- Imports `safeParse`, `renderers`, `fallbackRenderer`, `statusVisual`, plus types from `@agent-coordinator/tool-renderers`
- Type imports needed `type` prefix due to `verbatimModuleSyntax: true`
- Inline `DiffView` and `DetailView` are private helpers — ported verbatim (they're the same Tailwind classes)

### ReasoningBlock adaptation
- Source is 30 lines, zero deps beyond react — ported verbatim
- Only change needed: adding `type="button"` to satisfy LSP (button element must have explicit type prop)

### MessageRenderer adaptation
- Original dispatches on `part.type` inside `<MessagePrimitive.Parts>` render-prop (assistant-ui pattern)
- Adapted version takes a flat `{ part }` prop — simpler, no assistant-ui dependency
- Text parts use `<MarkdownRenderer>` instead of raw `<p>` tags
- Must import `type { ReactNode }` from react due to `verbatimModuleSyntax: true`

### MarkdownRenderer stub
- Parallel task (Task 5 — streaming markdown) is building the full renderer
- Created minimal stub at `packages/chat/src/components/MarkdownRenderer.tsx` to unblock MessageRenderer imports
- Stub just wraps content in a `<p>` tag — will be replaced when markdown pipeline lands

# Learnings - Task: Streaming markdown rendering

## @deltakit/markdown API
- `StreamingMarkdown` — for active streaming; React.memo freezes completed blocks, only last block rerenders
- `Markdown` — lightweight, for completed/historical messages (no batching overhead)
- `ComponentOverrides.code` receives `{ language?, children: ReactNode, inline?: boolean }`
- `batchMs` defaults to 16ms — do not test content appearance with rerenders unless using fake timers
- `bufferIncomplete` defaults to true — partial syntax never breaks rendering

## Testing in happy-dom
- `navigator.clipboard` is getter-only; `Object.defineProperty` with a value descriptor silently fails
- `Object.defineProperty(navigator, 'clipboard', { get: () => ..., configurable: true })` also doesn't propagate through `navigator.clipboard.writeText`
- Best pattern: inject `copyFn?: (text: string) => Promise<void>` prop on copy-enabled components; default to `navigator.clipboard.writeText` in production
- This also makes components more composable (custom toast feedback, analytics hooks, etc.)

## File naming
- Repo uses kebab-case for component files: `code-block.tsx`, `markdown-renderer.tsx`
- Imports from downstream tasks should use `../components/markdown-renderer` (matches filename)

## Task: Mocked non-chat action affordances

### Component patterns
- `mocked-tool-result.tsx` — 3 variants (diff, table, weather) behind a single `MockedToolResult` façade with `variant` prop
- Diff variant reuses expand/collapse pattern from ToolCard.tsx
- Mock data exported as named constants (`MOCK_DIFF`, `MOCK_TABLE`, `MOCK_WEATHER`) for test assertions
- `file-attachment-strip.tsx` — memory-only, uses `initialAttachments` prop for testability, exposes `MockAttachment` type
- `inline-actions.tsx` — toast system uses `useState` + `setTimeout` cleanup; `actions` prop allows custom action sets in tests

### Testing patterns
- Fake timers needed for inline-actions toast auto-dismiss (`vi.useFakeTimers()` + `vi.advanceTimersByTime(2000)`)
- `fireEvent.click` on toast buttons works without user-event
- `formatBytes` tested implicitly through rendered text (no separate unit test needed)

### Biome/lint notes
- `organizeImports` wants alphabetical: `useCallback` before `useState`
- `noStaticElementInteractions` fires on drop-zone divs — intentional, same as reference FileDropZone.tsx in web package

## Task 6: Chat page assembly

- `MessagePrimitive.Parts` supports two exclusive modes: `components` map OR children render prop `({ part }) => ReactNode`. When using children, `components` must be omitted (enforced by TypeScript discriminated union).
- `ThreadPrimitive.ScrollToBottom` is a `<button>` element — always provide children content or it renders invisible.
- Custom adapter part types (e.g. `"agentctl-tool"`) pass through the runtime as-is at runtime despite TypeScript's `EnrichedPartState` union; `as unknown as AnyPart` double-cast is the correct pattern.
- `ThreadPrimitive.If running={false}` wraps the Send button; `ThreadPrimitive.If running` wraps Cancel — mutual exclusion handled by the primitive.
- The pages directory in void-pages mode uses React hooks in named functions (not anonymous default exports) to satisfy React's rules of hooks.

## Task 9: Package ergonomics and guardrails

- `config.ts` already existed with `getChatConfig()` + `setChatMode()` + `RealModeConfig` — just needed a `getChatMode()` convenience export
- `VITE_CHAT_MODE` env var is the mechanism; mock is default (no env var), real requires `VITE_CHAT_MODE=real`
- `getChatMode()` uses `import.meta.env.VITE_CHAT_MODE` which is baked at Vite build time — mode switch requires dev server restart
- `vitest` caches modules across `await import(use the skill dogfood

Run a full exploratory QA pass on [PASTE URL] covering [e.g. "signup + checkout flows only"].

CRITICAL — enable browser session recording: before starting, run `hermes recording start --output ~/.hermes/browser_recordings/` to capture a video of the entire session. Keep recording active until the final summary.

DOGFOOD INSTRUCTIONS:
- Navigate through every page/flow in the scope. After each navigation, open the browser console and log any errors, warnings, or network failures.
- Test every form/interactive element with valid inputs first, then invalid/empty/malformed inputs (e.g. empty strings, long text >500 chars, special characters, SQL-like injection patterns).
- Cover edge cases: empty states (no data), loading states, error toasts, 404/500 pages, responsiveness at 1280px and 375px widths.
- For each issue found, classify by severity (Critical / High / Medium / Low / Info) and category (Functional / UI / Accessibility / Security / Console Error / Performance).
- Save all screenshots and the final report.md to [e.g. ./qa-run] (default: ./dogfood-output).

When done:
1. Stop the recording and note the exact path of the video file from ~/.hermes/browser_recordings/.
2. Write a one-paragraph executive summary covering total issues found, severity breakdown, and top 2-3 actionable findings.
3. Output the final report path and the video file path in a single visible line.)` calls; `vi.stubEnv` + fresh `import` works for testing env-var-dependent config
- `getChatMode()` returns `"mock"` for any `VITE_CHAT_MODE` value other than `"real"` — fail-closed, not fail-open
- `mode-guard.test.ts` verifies: default mock, explicit real, mock runs without backend, mock adapter doesn't export SDK symbols, config caching

## Void Agent Integration (for next iteration)
- `npx void init --agents` detects Claude/Cursor/Codex/Gemini and symlinks Void skills + writes MCP config automatically
- Two skills shipped: `void` (main dev workflow) and `migrate-vite-cloudflare-to-void`
- `npx void mcp` — stdio MCP server with `list_pages`, `get_page`, `search_docs` tools
- Manual for Claude: `claude mcp add void -- npx void mcp`
- Void handlers use Hono internally — `defineMiddleware`, `defineHandler`, all `hono/*` packages work
- Could wire `npx void mcp` into this repo's agent config for context-aware Void docs during development

## Task: Cross-tab sync scaffold

- A browser-only cross-tab sync module should guard `window` access and return a noop cleanup during SSR so Void layout/bootstrap imports stay safe.
- `BroadcastChannel` works well for low-latency tab sync, but keeping `storage` listeners active preserves passive sync with Zustand `persist` writes when channels are unavailable.
- Tracking per-store outbound and inbound timestamps is enough for a lightweight last-write-wins guard without importing stores directly or creating circular dependencies.
