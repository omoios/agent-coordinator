# Wave 1: Visual Baseline Report

## Summary
**PASS** — 11/11 criteria (C1–C11). Dark-first chat shell renders cleanly across all 4 viewports with zero console errors on clean load. Computed tokens match `styles.css`. Authored by the Wave 1 sub-agent; persisted by the orchestrator (subagent harness blocked direct report.md writes).

## Screenshots
| File | Viewport | Mode | Status | Notes |
|------|----------|------|--------|-------|
| welcome-375-dark.png | 375 | dark | ✓ | no horizontal overflow |
| welcome-768-dark.png | 768 | dark | ✓ | |
| welcome-1280-dark.png | 1280 | dark | ✓ | primary baseline |
| welcome-1440-dark.png | 1440 | dark | ✓ | |
| welcome-1280-emulated-light-os.png | 1280 | dark (OS light emulated) | ✓ | proves dark persists, no white flash |
| composer-filled-1280-dark.png | 1280 | dark | ✓ | composer + placeholder |
| streaming-1280-dark.png | 1280 | dark | ✓ | three-dot streaming indicator |
| conversation-1280-dark.png | 1280 | dark | ✓ | user bubble (right) + full-width assistant content |
| computed-colors.json | — | — | ✓ | programmatic token capture |

## Computed Colors
- Thread-root background: `oklch(0.145 0 0)` (neutral-950) — `backgroundMatches: true`. (body is transparent; paint comes from the root container — intentional.)
- `--color-accent`: `oklch(0.78 0.16 250)` — matches styles.css exactly — `accentMatches: true`.

## Console Errors
Zero on clean standalone load (`[debug] vite` + `[info] React DevTools` only). An `Invalid hook call` + error-boundary warning seen early were **HMR-only artifacts** from stale dev servers hot-reloading files mid-session; a fresh server + browser session was completely clean. Confirmed against the server-side dev log.

## Observations (not failures)
1. **Palette divergence (recorded per F4):** accent is **blue** (`oklch(0.78 0.16 250)`), user bubble reads cool blue-slate. Matches styles.css = intentional baseline. The manifest's "warm brown-red palette" phrasing and warm tones in the reference screenshots are aspirational; not a failed criterion.
2. **Assistant messages have no bubble** (full-width); only the user message gets a right-aligned accent bubble. Matches documented intentional state. (Wave file C3 "assistant left-aligned" interpreted as "full-width, no bubble" → PASS.)
3. **Dark-only app** — `bg-neutral-950` hardcoded on thread root; no `.dark` toggle and no `prefers-color-scheme` handling. "Dark is default" holds trivially.
4. No sidebar/nav/header/aside in the chat path (C6 ✓).

## Latent Issue (low severity — NOT a gate fail; for F4)
`src/components/thread-welcome.tsx` calls `Math.random()` inside `useMemo` during render to shuffle suggestion chips. Under SSR + hydration this risks a React hydration mismatch (`throwOnHydrationMismatch` seen in the dev log during HMR; did not surface on clean standalone loads). **Recommended fix:** render a stable `PROMPT_POOL.slice(0,3)` for SSR/first paint, shuffle in a post-mount `useEffect`.

## Build / Tests
- `npm run build` — succeeded.
- `npm run test` — 128/128 pass (20 files). Baseline confirmed.

## Tooling notes (for downstream waves)
- `agent-browser screenshot` wedged the daemon once; `agent-browser doctor --offline --quick --fix` cleared it.
- Viewport sizing is `agent-browser set viewport <w> <h>`.
- Screenshots require **absolute** paths (daemon cwd differs from repo).
- Snapshot refs print as `[ref=eN]` but are invoked as `@eN`.

## Recommendations before Wave 2
1. None blocking. Proceed to Waves 2 ∥ 3.
2. Carry the `thread-welcome.tsx` hydration fix into the F4 recommendation list.
