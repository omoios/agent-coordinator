# agent-browser → Playwright test-gen — runbook

Capture an exploration once with **agent-browser** (token-cheap, Chrome-over-CDP, Rust), mine the
artifacts, generate a **Playwright** spec with durable locators, then run-and-heal it cold until green.

## Architecture (corrected)

```
agent-browser daemon ──CDP──▶ Chrome-for-Testing      ← exploration / capture (warm)
        │  snapshot -i -c        → a11y tree (role+name)  → LOCATORS
        │  network har start/stop→ HAR 1.2                → WAIT TARGETS + STUBS
        │  eval                  → React component names  → PLAN HINTS ONLY
        ▼
   sessions/<id>/  ──▶  orchestrate.py  ──▶  PLAN.md ──▶ spec.ts
                                                  │
                          Playwright (its OWN chromium, COLD) ◀── run + heal loop
```

The two browsers are **separate on purpose**. agent-browser's Chrome is warm (logged-in, seeded);
the generated test must pass from a cold context or it's worthless in CI.

## Install
```bash
npm run setup          # node deps (incl. tsx) + playwright chromium + global agent-browser + doctor
```

## Smoke gate first (know in seconds if the loop works)
```bash
npm run smoke          # ✓ agent-browser ✓ snapshot refs ✓ playwright — STOP if any ✗
```

## Capture → generate → heal
```bash
# agents follow TRIBE-PROMPT.md; the harness is scripts/orchestrate.ts (TypeScript)
npx tsx scripts/orchestrate.ts capture --session coupon --url https://your-app/cart
#   ...drive the flow with documented agent-browser commands...
npx tsx scripts/orchestrate.ts capture --session coupon --finish
npx tsx scripts/orchestrate.ts gen     --session coupon --url https://your-app/cart   # plan+generate+heal
```
`scripts/run.sh` is a concrete worked example of the same sequence for one flow.

## The agent-browser CLI contract (corrected against the real docs)
Use the **direct `agent-browser` binary, not `npx`** — npx routes through Node and is much slower.

| Need | Command |
|---|---|
| navigate | `agent-browser open <url>` then `agent-browser wait --load networkidle` |
| see page | `agent-browser snapshot -i -c --json`  (refs `@eN` reassigned every call, stale on DOM change) |
| act | `agent-browser find role button click --name "Apply"` / `fill "<css>" <text>` / `click @eN` |
| network | `agent-browser network har start` … `agent-browser network har stop ./session.har`  (**stop takes a PATH arg, not stdout**) |
| react | `agent-browser open --enable react-devtools <url>` then `agent-browser react tree` (**built in — do not walk `__reactFiber$`**; close a running session before relaunching with the hook); `agent-browser vitals` is framework-agnostic |
| eval | `agent-browser eval --stdin` (heredoc) or `-b <base64>`; inline `eval "…"` only for trivial expressions |
| console/errors | `agent-browser console --json` / `agent-browser errors` — baseline for the "no new error" assertion |
| receipt | `agent-browser screenshot --annotate out.png` / `record start ./flow.webm` … `record stop` (capture-side video; Playwright screencast covers the test-run side) |
| isolation | `--session <name>` (isolated browser) or `--session-name <name>` (auto-persist; alnum/`-`/`_` only). `--state <path>` loads a JSON state **file** — it is NOT a session name |
| attach existing Chrome | launch Chrome `--remote-debugging-port=9222`, then `agent-browser connect 9222` / `--cdp 9222` / `--auto-connect`. Same Chrome takes a Playwright `connectOverCDP` co-tenant — this is the real shared-browser substrate (single driver at a time) |
| health | `agent-browser doctor` (`--json`, `--fix`) |
| cleanup | `agent-browser close` / `close --all` |

## Verify against YOUR installed versions (these churn)
- `agent-browser network har -h` — confirm `start/stop` flags (added in #874).
- `agent-browser --version` — pin it in package.json; refs/flags change between releases.
- `npx playwright --version` — scaffold assumes **1.60** (removed `Locator.ariaRef()`; added
  `errorContext` aria-on-failure, `tracing.startHar`).

## Red-team — read before trusting any of this
1. **No `browser.bind()` here.** bind() exposes a Playwright-protocol endpoint; agent-browser is a
   CDP client. They don't connect. If you ever need Playwright on the *same live* Chrome, launch it
   with `--remote-debugging-port` and use `chromium.connectOverCDP` — and let only ONE tool drive at
   a time (two CDP clients race on the Network domain and navigation).
2. **You probably don't need a shared browser at all.** Capture in agent-browser; run tests cold.
   The "live Playwright observer" adds a CDP race for zero generation benefit.
3. **Refs are doubly dead.** agent-browser reassigns `@eN` per snapshot; Playwright deleted
   `ariaRef()` in 1.60. The orchestrator hard-rejects any `@e` in the emitted spec.
4. **Don't assert the whole HAR.** Analytics/telemetry/3rd-party requests are the #1 source of
   flakiness. Mine the HAR for the 1–3 app-critical responses to wait on; `route`-abort the rest.
5. **Determinism is the real failure mode, not navigation.** Externalize warm state via
   `storageState` from a real auth setup — never replay a captured cookie blob (it expires).
6. **iframes/shadow DOM.** agent-browser traverses iframes; the generated locator must use
   `frameLocator()` for any node the snapshot crossed a frame to reach, or it won't resolve cold.
7. **Build-vs-buy.** Playwright 1.56+ ships planner/generator/healer (`npx playwright init-agents`),
   codegen now auto-adds `toBeVisible()` assertions, and 1.60 `errorContext` feeds healers for free.
   Strong case to keep agent-browser as the *capture* engine (token cost, HAR, prompt-injection
   hardening) but hand artifacts to Playwright's *generator/healer* instead of hand-rolling them.
8. **agent-browser `state save` vs Playwright `storageState` — verify before reuse.** Both carry
   cookies + origins, so they're close, but field layout isn't guaranteed identical. Don't assume a
   drop-in; if you reuse `state save` output as Playwright `storageState`, validate the shape first.
   For cold-CI determinism, prefer a real `auth.setup.ts` over replaying any captured blob.
   (Cleaner warm-state options for capture: `--profile Default` reuses your real Chrome login,
   or `--headers '{"Authorization":"Bearer …"}'` scoped to an origin.)
9. **React introspection is built in.** `agent-browser open --enable react-devtools <url>` + `react tree`
   replaces any `__reactFiber$` eval-walking. Use it. `vitals`/`pushstate` work on any framework.
