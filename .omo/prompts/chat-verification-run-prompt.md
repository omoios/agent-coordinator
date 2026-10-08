# Chat-Package Verification Run Prompt

> Source of truth for executing `.sisyphus/plans/chat-verification-plan.md` with parallel
> sub-agents. Saved here because the `/goal` condition caps at 4000 chars (this is 5.5k).
> Target-look reference screenshots: `.sisyphus/evidence/reference/target-look-*.png`.

Execute the chat-package verification plan with parallel sub-agents. Context has just been compacted, so treat this prompt as the source of truth.

## What to run
Plan: `.sisyphus/plans/chat-verification-plan.md` (read it first).
Wave prompt files (each is self-contained — a sub-agent loads its file and executes all steps):
- `.sisyphus/prompts/wave-1-visual-baseline.txt`        (mode: mock)
- `.sisyphus/prompts/wave-2-interaction-verification.txt` (mode: mock)
- `.sisyphus/prompts/wave-3-tool-card-rendering.txt`     (mode: demo)
- `.sisyphus/prompts/wave-4-integration-verification.txt` (mode: mock + real)
- `.sisyphus/prompts/chat-verification-manifest.json`    (mode/skill map)
Repo root: `/Users/kevinhill/Coding/Projects/agent-coordinator`. Target package: `packages/chat`.
Evidence goes to `.sisyphus/evidence/wave-{1,2,3,4}/`.

## Tooling (validated this session — use it; don't re-shop)
- **agent-browser CLI v0.26.0** at `/opt/homebrew/bin/agent-browser` is the PRIMARY browser tool — it's exactly what the wave prompts assume (their `agent-browser` skill). Load usage with `agent-browser skills get core` once. Core loop: `open <url>` → `snapshot -i -c` (a11y tree with @eN refs, ~150 tokens) → `click/fill @eN` → re-`snapshot`. Also: `screenshot <path>`, `wait --load networkidle`, `console` (console-log capture for Wave 1), `network requests` / `network har start|stop` / `network route "**/x" --abort|--body` (Wave 4 isolation + stubbing). Refs go stale on any page change — re-snapshot.
- **Parallel browsers**: `agent-browser --session <name>` is a fully isolated browser (own cookies/tabs/refs). This is what makes Wave 2 ∥ Wave 3 safe — give each its own session name.
- Skills available: `agent-browser`, `playwright-best-practices`, `webapp-testing` (Python Playwright + `scripts/with_server.py`, a fallback for custom scripts), `vitest`, `assistant-ui`.
- Fallback only if agent-browser misbehaves: `claude-in-chrome` MCP (single shared GUI Chrome — NOT for parallel waves). Tools load via ToolSearch.

## Parallelization (the point of this run)
DAG: **Wave 1 → { Wave 2 ∥ Wave 3 } → Wave 4 → Final consolidation (F1–F4)**.
Dispatch via the Agent tool, one sub-agent per wave (general-purpose), each given its wave file path + the wave's acceptance criteria as its success contract:
1. Run **Wave 1** alone. Gate: it must pass its success gate before proceeding (self-correct — fix and re-run — on failure).
2. After Wave 1 passes, dispatch **Wave 2 and Wave 3 in a single message (two Agent calls)** so they run concurrently. Each gates independently.
3. After both pass, run **Wave 4**.
4. Then do the Final Verification Wave yourself (F1 cross-wave consistency, F2 evidence completeness, F3 scope fidelity, F4 recommendation summary) and present consolidated findings.

## Operational discipline (gotchas — enforce these)
- **One dev server per wave on a DEDICATED port.** Suggested: Wave1 mock `:5181`, Wave2 mock `:5182`, Wave3 demo `:5183`, Wave4 mock `:5184` + real `:5185`. Start with `npx vite --port <P>` (Wave3 demo: `VITE_DEMO_MODE=true npx vite --port 5183`; Wave4 real: `VITE_CHAT_MODE=real npx vite --port 5185`). Parse the actual port from the vite log; never hardcode 5174.
- **Do NOT run the wave prompts' hardcoded `lsof -ti:5174 | xargs kill`** — it would kill a sibling parallel wave's server. Each sub-agent kills only its own assigned port, on its own way out.
- Each parallel wave uses its own `agent-browser --session waveN`; `agent-browser close` only its session at the end.
- **Demo replay (Wave 3) takes ~45s** — use waits ≥60s; the conversation replays only after submitting a prompt (confirm the trigger in `pages/index.tsx` first).
- mock mode = 3 part types (text/reasoning/agentctl-tool); demo mode = all 16 cards; real mode = live SDK. Don't mix them up.
- **Wave 4 real mode** needs `VITE_API_KEY` + sibling packages (`packages/sdk`, `packages/assistant-adapter`). If unavailable, DOCUMENT AS BLOCKED — do not fail the wave.

## Current intentional state of packages/chat — do NOT flag these as regressions
These changes landed this session and are correct/expected baselines:
- Prose renders via **streamdown** (v2.5.0, + `@streamdown/math` static, `@streamdown/mermaid` loaded client-only); markdown code blocks AND diffs render via **`@pierre/diffs`** (`File`/`PatchDiff`). NOT deltakit (which was removed).
- **Assistant messages have NO bubble** — they render flush across the full column width. Only USER messages get a bubble (right-aligned, accent bg). This is deliberate.
- **`SubAgentCard` is a bare divider-line row** — no background, no 🤖 icon, no status pill (status is plain colored text + spinner). Deliberate.
- `void.json` has `worker.compatibility_flags: ["nodejs_compat"]` — required so the worker SSR resolves Node builtins pulled in by streamdown→mermaid→debug (tty/util). If SSR 500s with "Failed to load url tty/util", that flag (and a `.vite` cache clear + `--force` restart) is the fix.
- Expected tokens: dark-first, `neutral-950` background, `--color-accent` = `oklch(0.78 0.16 250)` (see `src/styles.css`).
- Baseline tests: `cd packages/chat && npm run build` + `npm run test` (128 tests) should pass before/after.

## Definition of done
All 4 waves pass their gates (or are documented as blocked), missing component tests (ToolCard, ReasoningBlock, MessageRenderer, Composer, ThreadWelcome) written and passing, evidence in `.sisyphus/evidence/wave-{1,2,3,4}/`, and a consolidated F1–F4 report presented. Clean up all dev servers and `agent-browser close --all` at the end.
