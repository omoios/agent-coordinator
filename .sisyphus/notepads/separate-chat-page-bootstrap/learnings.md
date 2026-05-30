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
