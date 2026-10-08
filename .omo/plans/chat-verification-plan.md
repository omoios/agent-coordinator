# Chat Package Verification

## TL;DR
> **Summary**: Multi-wave automated verification of the `@agent-coordinator/chat` package — visual baselines, interaction flows, tool card rendering, and integration guardrails. Uses `agent-browser` (OpenCode Playwright CLI) + `playwright-best-practices` (Currents-dev) + Vitest. Executed by agents loading structured prompt files from `.sisyphus/prompts/`.
> **Deliverables**:
> - 4-wave verification run with evidence (screenshots, reports, test results)
> - Visual baseline catalog for all component states
> - Interaction flow verification (send, cancel, scroll, double-send prevention)
> - All 16 tool card types verified visually + via unit tests
> - Mode-switching architecture validated (mock ↔ demo ↔ real)
> - Missing component tests identified and written
> - Guardrail enforcement audits
> **Effort**: Medium
> **Parallel**: Partial — Wave 2 and Wave 3 can run in parallel after Wave 1
> **Critical Path**: Wave 1 → Wave 2/Wave 3 (parallel) → Wave 4

## Context

### Original Request
Verify that the `@agent-coordinator/chat` package UI resembles polished coding agents (Claude/Codex/OpenCode-like), all interaction flows work, all tool card types render correctly, and the mode-switching architecture is sound. Use `agent-browser` (OpenCode Playwright CLI) and `playwright-best-practices` (Currents-dev) for browser automation. The verification should be self-correcting — if deviations are found, adjust and re-verify.

### Package Overview
`packages/chat/` is a Void React Pages app (Cloudflare SPA target) with:
- React 19, Tailwind v4, assistant-ui v0.12.28
- streamdown v2.5.0 markdown rendering (with @streamdown/math, @streamdown/mermaid)
- Vitest + happy-dom test harness
- 16 tool card types defined in `sample-conversation.ts`
- 17 existing component test files
- Three operational modes: mock, demo, real

### Mode Architecture
The package has three modes — each verification wave targets a specific mode:

| Mode | Activation | Adapter | Produces | Used In |
|------|-----------|---------|----------|---------|
| **mock** | `npm run dev` (default) | `mock-adapter.ts` | text, reasoning, agentctl-tool (3 types) | Wave 1, Wave 2 |
| **demo** | `VITE_DEMO_MODE=true` (`npm run dev:demo`) | `demo-adapter.ts` + `pages/index.tsx` replay | ALL 16 card types from SAMPLE_CONVERSATION | Wave 3 |
| **real** | `VITE_CHAT_MODE=real` (`npm run dev:real`) | `real-adapter.ts` (+ SDK + API key) | Live LLM output | Wave 4 |

### Key Constraints
- No auth, no sidebar, no multi-session — verified in Wave 1 and Wave 4
- Mock mode makes zero backend network requests — verified in Wave 4
- Edit and branch navigation are NOT implemented yet — deferred from Wave 2
- Real mode requires `VITE_API_KEY` — skip live streaming if unavailable
- Demo replay takes ~45 seconds — Playwright timeouts must account for this

## Work Objectives

### Core Objective
Execute a 4-wave automated verification of the chat package that produces:
1. Visual baselines proving the UI looks polished
2. Interaction tests proving core flows work
3. Tool card verification proving all 16 types render correctly
4. Integration tests proving mode switching and guardrails hold

### Deliverables
- Evidence directory: `.sisyphus/evidence/wave-{1,2,3,4}/` with screenshots + reports
- Playwright test scripts for each wave
- Missing component tests (ToolCard, ReasoningBlock, MessageRenderer, Composer, ThreadWelcome)
- Wave reports with pass/fail verdicts and specific evidence

### Definition of Done (verifiable conditions)
- `npm run build` succeeds in `packages/chat/` ✓
- `npm run test` succeeds — all existing tests pass ✓
- Wave 1: All 10 criteria pass — screenshots captured, no console errors ✓
- Wave 2: All 10 criteria pass — send/cancel/scroll/double-send verified ✓
- Wave 3: All 16 criteria pass — every card type renders, missing tests written ✓
- Wave 4: All 13 criteria pass (or documented as blocked) — guardrails enforced ✓
- All evidence saved to `.sisyphus/evidence/` ✓

### Must Have
- Playwright visual verification via `agent-browser` skill
- Vitest component test pass verification
- Mode-specific execution (correct env vars per wave)
- Console error capture and reporting
- Network isolation verification for mock mode
- Structured report output per wave

### Must NOT Have (scope boundaries)
- No manual testing — all verification is agent-executed
- No implementation of new features (edit/branch remain deferred)
- No CI/CD pipeline configuration
- No Playwright as a permanent devDependency (used via `agent-browser` OpenCode CLI)
- No real-mode streaming tests without VITE_API_KEY

## Verification Strategy
> ZERO HUMAN INTERVENTION — all verification is agent-executed.

- **Tool stack**: `agent-browser` (OpenCode Playwright CLI, handles server lifecycle, navigation, screenshots, network monitoring) + Vitest (happy-dom)
- **Evidence**: Screenshots, network logs, test output, structured reports per wave
- **Self-correction**: If a wave fails, fix the identified issues and re-run before proceeding
- **Blocking gates**: Each wave has explicit success gates — failure halts progression

## Execution Strategy

### Wave Structure
> 4 waves. Waves 2 and 3 run in parallel after Wave 1.

```
Wave 1: Visual Baseline (mock mode, ~5 min)
├── Wave 2: Interaction Flows (mock mode, ~8 min)
└── Wave 3: Tool Card Rendering (demo mode, ~10 min)
    └── Wave 4: Integration & Guardrails (mock + real, ~10 min)
```

### Wave Summaries

| Wave | Mode | Duration | Prompt File | Description |
|------|------|----------|-------------|-------------|
| 1 | mock | ~5 min | `wave-1-visual-baseline.txt` | Screenshots at 4 viewports, dark/light themes, token verification, console error check |
| 2 | mock | ~8 min | `wave-2-interaction-verification.txt` | Send/cancel/double-send/scroll flows, 10 criteria |
| 3 | demo | ~10 min | `wave-3-tool-card-rendering.txt` | All 16 card types, missing tests, interactive elements |
| 4 | mock+real | ~10 min | `wave-4-integration-verification.txt` | Mode switching, SDK prereqs, guardrails, network isolation |

### Dependency Matrix

| Task | Blocks | Blocked By |
|------|--------|------------|
| Wave 1 | Wave 2, Wave 3 | — |
| Wave 2 | Wave 4 | Wave 1 |
| Wave 3 | Wave 4 | Wave 1 |
| Wave 4 | — | Wave 2, Wave 3 |

### Agent Dispatch Summary

- Wave 1: `deep` — visual comparison requires thorough screenshot analysis
- Wave 2: `deep` — interaction flows require stateful Playwright scripting
- Wave 3: `deep` — card rendering + test writing, heavy task
- Wave 4: `deep` — mode switching, multi-server orchestration

All waves use skills: `agent-browser` (OpenCode), `playwright-best-practices` (Currents-dev), `vitest`

## TODOs
> Each wave is ONE task. Prompts are loaded from `.sisyphus/prompts/` — the agent reads the wave file and executes.
> Evidence goes to `.sisyphus/evidence/wave-{N}/`.

### Wave 1: Visual Baseline Verification

- [ ] **Execute Wave 1**

  **What to do**: Load `.sisyphus/prompts/wave-1-visual-baseline.txt` and execute all steps. Start dev server (mock mode), run Playwright scripts, capture screenshots at 375/768/1280/1440px viewports, verify dark/light themes, check `--color-accent` token value, capture console errors. Output structured report.

  **Mode**: `mock` — `npm run dev`
  **Must NOT do**: Do not use demo mode. Do not skip console error capture. Do not hardcode port without verifying.

  **Recommended Agent Profile**:
  - Category: `deep` — thorough visual verification with screenshot analysis
  - Skills: `['agent-browser']` — Playwright-based browser automation, screenshots, dev server lifecycle, `['playwright-best-practices']` — reliable selectors and waiting strategies

  **Parallelization**: Can Parallel: NO | Wave 1 | Blocks: [Wave 2, Wave 3] | Blocked By: []

  **Acceptance Criteria**:
  - [ ] All 11 criteria pass (C1-C11)
  - [ ] Screenshots captured for all 4 viewports + dark/light modes
  - [ ] Programmatic color verification (page.evaluate) confirms dark mode and token values
  - [ ] Zero errors across ALL error channels (console.error, pageerror, crash, React boundaries)
  - [ ] Report saved to `.sisyphus/evidence/wave-1/report.md`

  **QA Scenarios**:
  ```
  Scenario: Welcome state renders
    Tool: Playwright
    Steps: Navigate to discovered port, wait for networkidle, screenshot
    Expected: "Start a conversation" heading with 3 suggestion chips visible
    Evidence: .sisyphus/evidence/wave-1/welcome-empty.png

  Scenario: Message send → response
    Tool: Playwright
    Steps: Type "What does this codebase do?", click send, wait for response
    Expected: User bubble (right) + assistant bubble (left) with text content
    Evidence: .sisyphus/evidence/wave-1/conversation.png

  Scenario: Color values are programmatically correct
    Tool: Playwright page.evaluate()
    Steps: Read computed backgroundColor and --color-accent CSS variable
    Expected: Dark background in oklch(0.145) range, accent matches styles.css
    Evidence: .sisyphus/evidence/wave-1/computed-colors.json
  ```

### Wave 2: Interaction Verification

- [ ] **Execute Wave 2**

  **What to do**: Load `.sisyphus/prompts/wave-2-interaction-verification.txt` and execute all steps. Verify send, cancel, double-send prevention, scroll-to-bottom in mock mode. Run Vitest suite.

  **Mode**: `mock` — `npm run dev`
  **Must NOT do**: Do not test edit or branch navigation (not implemented). Do not use demo mode.

  **Recommended Agent Profile**:
  - Category: `deep` — interaction flows require stateful Playwright scripting with timing assertions
  - Skills: `['agent-browser']` — Playwright automation, `['playwright-best-practices']` — reliable async assertions

  **Parallelization**: Can Parallel: YES (with Wave 3 after Wave 1) | Wave 2 | Blocks: [Wave 4] | Blocked By: [Wave 1]

  **Acceptance Criteria**:
  - [ ] All 11 criteria pass (C1-C7, C6a/C6b, C8-C10)
  - [ ] Streaming verified with at least 2 intermediate states
  - [ ] Cancel produces stable UI state (composer re-enabled)
  - [ ] Double-send: both instant (50ms) and delayed (200ms) scenarios produce single message
  - [ ] Vitest suite passes completely

  **QA Scenarios**:
  ```
  Scenario: Cancel mid-stream
    Tool: Playwright
    Steps: Read cancel button selector from composer.tsx source, send message, wait 500ms, click cancel
    Expected: Generation stops, composer editable, partial content visible
    Evidence: .sisyphus/evidence/wave-2/cancel-state.png

  Scenario: Double-send prevention (delayed)
    Tool: Playwright
    Steps: Click send from composer.tsx selector, wait 200ms, click again
    Expected: Only one user bubble in DOM, no duplicate message
    Evidence: .sisyphus/evidence/wave-2/double-send.png
  ```

### Wave 3: Tool Card Rendering Verification

- [ ] **Execute Wave 3**

  **What to do**: Load `.sisyphus/prompts/wave-3-tool-card-rendering.txt` and execute all steps. Run Vitest, identify missing tests, write tests for ToolCard/ReasoningBlock/MessageRenderer/Composer/ThreadWelcome, verify all 16 card types in demo mode.

  **Mode**: `demo` — `npm run dev:demo` (VITE_DEMO_MODE=true)
  **Must NOT do**: Do not use mock mode (only shows 3 card types). Do not skip test writing. Do not use short Playwright timeouts (demo replay takes ~45s).

  **Recommended Agent Profile**:
  - Category: `deep` — card rendering + test writing + visual verification
  - Skills: `['vitest']` — test patterns, `['agent-browser']` — Playwright screenshots, `['playwright-best-practices']` — reliable selectors

  **Parallelization**: Can Parallel: YES (with Wave 2 after Wave 1) | Wave 3 | Blocks: [Wave 4] | Blocked By: [Wave 1]

  **Acceptance Criteria**:
  - [ ] All 16 criteria pass (C1-C16)
  - [ ] Demo replay trigger verified (read pages/index.tsx first, confirm replayDemoConversation is called onSubmitPrompt)
  - [ ] Missing tests written and passing: ToolCard, ReasoningBlock, MessageRenderer, Composer, ThreadWelcome
  - [ ] All 16 card types visually verified with Playwright screenshots via demo replay
  - [ ] All existing component tests pass

  **QA Scenarios**:
  ```
  Scenario: All 16 card types render in demo replay (confirmed trigger)
    Tool: Playwright
    Steps: Read pages/index.tsx to confirm trigger, start dev:demo, type prompt, click send, wait 60s
    Expected: Each card type from SAMPLE_CONVERSATION appears in sequence, no layout collapse
    Evidence: .sisyphus/evidence/wave-3/cards-*.png

  Scenario: Reasoning block expands/collapses
    Tool: Playwright
    Steps: During demo replay, find reasoning block header, click to toggle
    Expected: Content hides on collapse, metadata ("Line N · M chars") visible
    Evidence: .sisyphus/evidence/wave-3/reasoning-expanded.png
  ```

### Wave 4: Integration & Guardrail Verification

- [ ] **Execute Wave 4**

  **What to do**: Load `.sisyphus/prompts/wave-4-integration-verification.txt` and execute all steps. Build sibling packages, verify mock mode network isolation, attempt real mode build + adapter construction, audit guardrails.

  **Mode**: `mock` + `real` — two separate dev servers
  **Must NOT do**: Do not try to switch modes in a running server (VITE_CHAT_MODE is build-time). Do not fail if VITE_API_KEY is unavailable (document as blocked). Do not skip network isolation check.

  **Recommended Agent Profile**:
  - Category: `deep` — multi-server orchestration + import audits + guardrail enforcement
  - Skills: `['agent-browser']` — network log capture, `['playwright-best-practices']` — reliable selectors, `['vitest']` — test suite verification

  **Parallelization**: Can Parallel: NO | Wave 4 | Blocks: [] | Blocked By: [Wave 2, Wave 3]

  **Acceptance Criteria**:
  - [ ] All 13 criteria pass (or documented as blocked)
  - [ ] Mock mode makes zero external network requests (verified via page.on('request'))
  - [ ] Real mode builds and adapter constructs
  - [ ] No auth, sidebar, or multi-session UI present in DOM
  - [ ] All three import audits return zero results (parent dir, wrangler, root aliases)
  - [ ] Programmatic UI comparison confirms same tokens and structure across modes

  **QA Scenarios**:
  ```
  Scenario: Mock mode network isolation
    Tool: Playwright
    Steps: Navigate to mock mode (port-discovered), monitor ALL page.on('request') events
    Expected: All request URLs contain 'localhost' or '127.0.0.1'
    Evidence: .sisyphus/evidence/wave-4/mock-network-log.txt

  Scenario: Guardrails hold — import audit
    Tool: grep
    Steps: Run three concrete grep audits for package leakage
    Expected: Zero matches for parent-dir, wrangler, or root-alias imports
    Evidence: .sisyphus/evidence/wave-4/import-audit.txt

  Scenario: Programmatic mode comparison
    Tool: Playwright page.evaluate()
    Steps: Extract hasComposer, hasThread, cssVariables in both mock and real modes
    Expected: All structural keys match (both true), CSS tokens match exactly
    Evidence: .sisyphus/evidence/wave-4/mock-vs-real.json
  ```

## Final Verification Wave
> After all 4 waves complete, run a consolidated review. Present findings to user.

- [ ] F1. **Cross-Wave Consistency Audit** — Verify that wave screenshots are consistent (same UI structure across modes) and that no regression was introduced between waves.

- [ ] F2. **Evidence Completeness Check** — Verify that `.sisyphus/evidence/wave-{1,2,3,4}/` contains all expected artifacts (screenshots, reports, test outputs).

- [ ] F3. **Scope Fidelity Check** — Verify that verification stayed within scope (no auth tested, no sidebar verified as present, no real streaming forced without API key).

- [ ] F4. **Recommendation Summary** — Consolidate all wave findings into a single actionable recommendations list.

## Commit Strategy
- Verify in-place — no commits needed (verification artifacts go to `.sisyphus/evidence/`, not to source control)

## Success Criteria
- All 4 waves complete with passing gates (or documented blockers) ✓
- Missing component tests (ToolCard, ReasoningBlock, MessageRenderer) written and passing ✓
- Visual baselines established for future regression comparison ✓
- Three-mode architecture validated: mock, demo, real all functional ✓
- Guardrails confirmed: no auth, no sidebar, no multi-session ✓
