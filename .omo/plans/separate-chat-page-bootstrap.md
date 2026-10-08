# Separate Chat Page Bootstrap

## TL;DR
> **Summary**: Build a fresh single-page chat app in a new `packages/chat/` package using **Void React Pages mode from day one**, with a single `pages/`-based chat surface that feels production-real immediately, starts with high-fidelity mocked non-chat actions, and then swaps in real chat streaming via the existing SDK + assistant adapter.
> **Deliverables**:
> - new `packages/chat/` Void + React + Tailwind v4 app scaffold
> - single-page chat UI with composer, streamed markdown/code blocks, reasoning blocks, and tool-result cards
> - deterministic mock adapter and mock action layer
> - real chat transport integration via existing SDK/assistant adapter
> - frontend test harness for the new package
> **Effort**: Large
> **Parallel**: YES - 4 waves
> **Critical Path**: 1 → 3 → 6 → 8 → F1-F4

## Context
### Original Request
Create a separate fresh chat page, independent from the existing control plane shell, that uses Void, feels like Claude/OpenCode/Codex, and starts blank. Keep phase one local/dev-only, no auth, no sidebars, mock interactions first, then merge in real behavior.

### Interview Summary
- New app/package under `packages/`, not inside the current web shell.
- Use **Void** as the app framework from the first scaffold, not as a later migration.
- First shipped surface is **chat + tool output**, not the full workspace UI.
- No authentication in phase one; assume public-repo usage.
- Page is **single chat window + inputs only**.
- Reuse primitives/patterns from existing web package, not whole features.
- High-fidelity mocks first; first real integration is **real chat transport** through existing SDK + assistant adapter.
- Manual Void deployment later; optimize first for a simple local SPA shell.

### Metis Review (gaps addressed)
- Prevent scope creep: no sidebar, settings, auth, multi-session, deploy pipeline, or workspace shell.
- Lock package location and package name now: `packages/chat`, package name `@agent-coordinator/chat`.
- Lock framework choice now: use **Void React Pages mode** with a `pages/` directory and Cloudflare target conventions.
- Lock mock boundary now: mock at the Assistant/UI adapter layer for deterministic UI behavior; integrate real chat transport later.
- Lock reuse strategy now: copy/adapt tiny self-contained components locally; import SDK/adapter/tool-renderers from existing sibling packages.
- Lock test strategy now: new package gets its own Vitest + DOM test setup; do not depend on root Worker test harness.

## Work Objectives
### Core Objective
Bootstrap a fresh, isolated **Void** chat application under `packages/chat/` that renders a polished Claude-style conversation surface, uses a simple `pages/` structure that is easy for AI and humans to reason about, supports streamed markdown/code output plus tool cards, and can later swap from mocked flows to real agent chat transport without architectural rework.

### Deliverables
- `packages/chat/` Void application scaffold
- single route/page chat shell with no sidebar
- reusable local components for message rendering, reasoning, tool cards, code blocks, and composer
- deterministic mock runtime for phase-one interaction design
- real chat integration path using `@agent-coordinator/sdk` + `@agent-coordinator/assistant-adapter`
- dedicated frontend test configuration and initial tests
- DeltaKit-based streaming markdown integration
- Tool UI copy/paste integration points for structured tool results where useful

### Definition of Done (verifiable conditions with commands)
- `npm run build` succeeds inside `packages/chat/`
- `npm run test` succeeds inside `packages/chat/`
- local dev app renders a single chat page with streamed assistant output, code blocks, reasoning blocks, and tool cards
- mock mode works without backend services
- integration mode can stream real chat from the existing SDK path while mocked tool/file actions remain intact

### Must Have
- new package under `packages/chat/`
- Void + React + Tailwind v4 scaffold
- Assistant UI runtime wiring
- DeltaKit streamed markdown with fenced code blocks
- deterministic mocked non-chat interactions
- real chat transport integration after mock validation
- local component-level test harness

### Must NOT Have (guardrails, AI slop patterns, scope boundaries)
- no auth, login, API-key settings, or cross-workspace flows
- no sidebar, session list, routing shell, or multi-session UX
- no npm workspace migration or root package-manager refactor
- no extraction of a new shared UI package in this phase
- no CI/CD or Void deployment automation in this phase
- no full file manager / terminal / dashboard implementation in the first shipped page
- no file tree/sidebar integration; `@pierre/trees` is explicitly deferred
- no global diff-rendering system as a foundational dependency; `@pierre/diffs` is only for targeted diff/code artifact rendering when needed

## Verification Strategy
> ZERO HUMAN INTERVENTION - all verification is agent-executed.
- Test decision: **tests-after** with package-local Vitest + jsdom/happy-dom + React Testing Library
- QA policy: Every task includes agent-executed scenarios
- Evidence: `.sisyphus/evidence/task-{N}-{slug}.{ext}`

## Execution Strategy
### Parallel Execution Waves
> Target: 5-8 tasks per wave. <3 per wave (except final) = under-splitting.
> Extract shared dependencies as Wave-1 tasks for max parallelism.

Wave 1: scaffold Void package and test foundation (`quick`, `unspecified-high`)

Wave 2: build mock/runtime/rendering primitives in parallel (`quick`, `visual-engineering`, `unspecified-high`)

Wave 3: assemble the single-page chat surface and polish interaction states (`visual-engineering`, `unspecified-high`)

Wave 4: swap in real chat transport and lock package docs/scripts (`unspecified-high`, `quick`)

### Dependency Matrix (full, all tasks)
- 1 blocks 3, 4, 5
- 2 blocks 6, 9
- 3 blocks 6, 8
- 4 blocks 6, 7
- 5 blocks 6
- 6 blocks 8, 9
- 7 blocks 9
- 8 blocks F1-F4
- 9 blocks F1-F4

### Agent Dispatch Summary (wave → task count → categories)
- Wave 1 → 2 tasks → `quick`, `unspecified-high`
- Wave 2 → 3 tasks → `quick`, `visual-engineering`, `unspecified-high`
- Wave 3 → 2 tasks → `visual-engineering`, `unspecified-high`
- Wave 4 → 2 tasks → `unspecified-high`, `quick`

## TODOs
> Implementation + Test = ONE task. Never separate.
> EVERY task MUST have: Agent Profile + Parallelization + QA Scenarios.

- [x] 1. Scaffold `packages/chat` Void app shell

  **What to do**: Create a new package named `@agent-coordinator/chat` at `packages/chat/` using **Void React Pages mode** from the first scaffold. The package must use a `pages/` directory with a single chat page (`pages/index.tsx`) and may include a root `pages/layout.tsx` only if needed for a minimal shell. Configure Void with `voidPlugin()` and `voidReact()` in Vite, use Tailwind v4 styling, and keep the app to one page with no sidebar or route tree beyond the root chat page. Include package scripts for `dev`, `build`, `preview`, `deploy`, and `test` if Void conventions support them cleanly. Match repo TypeScript conventions, including module mode and type-import discipline.
  **Must NOT do**: Do not modify root `package.json`. Do not add npm workspaces. Do not scaffold a generic Vite SPA that plans to migrate later. Do not wire auth, settings pages, or sidebar routes.

  **Recommended Agent Profile**:
  - Category: `quick` - Reason: targeted package scaffolding and config creation
  - Skills: `[]` - no special skill needed
  - Omitted: `['shadcn']` - no shadcn component generation should happen yet

  **Parallelization**: Can Parallel: NO | Wave 1 | Blocks: [3,4,5] | Blocked By: []

  **References**:
  - Pattern: `packages/web/package.json` - dependency and script conventions
  - Pattern: `packages/web/src/styles.css` - Tailwind import and theme-token pattern
  - External: `https://void.cloud/guide/pages-routing/overview` - React Pages mode setup with `voidPlugin()` + `voidReact()` and `pages/` directory
  - External: `https://void.cloud/reference/config` - Cloudflare target and project-level `void.json` expectations

  **Acceptance Criteria**:
  - [ ] `packages/chat/package.json` exists with `@agent-coordinator/chat` name and expected scripts
  - [ ] `packages/chat/vite.config.ts`, `tsconfig.json`, `void.json`, and `pages/index.tsx` exist
  - [ ] `npm run build` succeeds in `packages/chat/`

  **QA Scenarios**:
  ```
  Scenario: Scaffold builds successfully
    Tool: Bash
    Steps: Run `npm run build` in `packages/chat/`
    Expected: TypeScript and Vite build succeed with no missing-package or config errors
    Evidence: .sisyphus/evidence/task-1-scaffold-build.txt

  Scenario: Dev entry renders shell
    Tool: Bash
    Steps: Run the package dev server and fetch the root page
    Expected: Root HTML loads through Void Pages mode and contains the chat shell without route or asset errors
    Evidence: .sisyphus/evidence/task-1-shell-load.txt
  ```

  **Commit**: YES | Message: `feat(chat): scaffold void chat app shell` | Files: `packages/chat/**`

- [x] 2. Add frontend test harness for `packages/chat`

  **What to do**: Add a package-local Vitest setup with a DOM environment, React Testing Library, and test bootstrap helpers. Keep it isolated from the root Worker-focused Vitest configuration. Add one smoke test proving the Void page shell renders.
  **Must NOT do**: Do not alter the root Vitest config. Do not introduce Playwright in this phase.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: new frontend test infrastructure with no prior local pattern
  - Skills: `['vitest']` - package-local test setup guidance
  - Omitted: `['e2e-testing']` - browser E2E is explicitly deferred

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: [6,9] | Blocked By: []

  **References**:
  - Pattern: `packages/sdk/vitest.config.ts` - package-level test script convention
  - Constraint: root `vitest.config.ts` - Worker-specific config that must remain untouched

  **Acceptance Criteria**:
  - [ ] `packages/chat/vitest.config.ts` exists and uses a DOM environment
  - [ ] `npm run test` in `packages/chat/` executes at least one passing render test
  - [ ] no root-level test config changes are required to run chat tests

  **QA Scenarios**:
  ```
  Scenario: Local test harness runs
    Tool: Bash
    Steps: Run `npm run test` in `packages/chat/`
    Expected: Tests execute in the package-local DOM environment and pass
    Evidence: .sisyphus/evidence/task-2-test-harness.txt

  Scenario: Worker tests remain isolated
    Tool: Bash
    Steps: Inspect `packages/chat` test command and config, then run only the package test script
    Expected: No dependency on root worker bindings or miniflare config
    Evidence: .sisyphus/evidence/task-2-test-isolation.txt
  ```

  **Commit**: YES | Message: `test(chat): add frontend test harness` | Files: `packages/chat/vitest.config.ts`, `packages/chat/src/**/*.test.*`, `packages/chat/package.json`

- [x] 3. Build deterministic mock chat runtime

  **What to do**: Implement a mock runtime/adapter layer that produces realistic streaming chat behavior for the single-page UI. It must stream assistant text token-by-token, optionally emit a reasoning block, optionally emit a tool card event, and terminate cleanly. The interface must be easy to swap later for the real SDK adapter.
  **Must NOT do**: Do not couple the mock layer to backend APIs or session persistence. Do not simulate auth.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: interface design must support later adapter swap cleanly
  - Skills: `[]` - repo-local adapter design is enough
  - Omitted: `['better-auth-complete']` - auth is out of scope

  **Parallelization**: Can Parallel: YES | Wave 2 | Blocks: [6,8] | Blocked By: [1]

  **References**:
  - Pattern: `packages/assistant-adapter/src/index.ts` - real adapter shape and event translation responsibilities
  - Pattern: `packages/sdk/src/types.ts` - event/message typing expectations
  - Pattern: `packages/web/src/components/ChatScreen.tsx` - Assistant UI runtime/provider wiring sequence

  **Acceptance Criteria**:
  - [ ] mock runtime can drive the page without any backend service
  - [ ] at least three deterministic demo flows exist: plain response, reasoning + response, tool call + response
  - [ ] tests cover emitted states/order well enough to make UI work predictable

  **QA Scenarios**:
  ```
  Scenario: Mock stream yields visible progressive output
    Tool: Bash
    Steps: Run package tests covering token streaming behavior
    Expected: Tests prove the assistant text arrives incrementally, not only as a final block
    Evidence: .sisyphus/evidence/task-3-mock-stream.txt

  Scenario: Mock stream completes cleanly after tool event
    Tool: Bash
    Steps: Run the tool-event fixture test
    Expected: Tool state renders, assistant continues, and the runtime reaches a completed state with no dangling generation flag
    Evidence: .sisyphus/evidence/task-3-mock-tool-flow.txt
  ```

  **Commit**: YES | Message: `feat(chat): add deterministic mock runtime` | Files: `packages/chat/src/**`

- [x] 4. Port reusable render primitives locally

  **What to do**: Copy/adapt the smallest self-contained presentational pieces needed from the existing web package into `packages/chat/`, including reasoning rendering and tool-card presentation patterns. Keep these local to the new package for speed. Import `@agent-coordinator/tool-renderers` as a sibling dependency rather than re-implementing tool summary logic.
  **Must NOT do**: Do not import `ChatScreen.tsx` wholesale. Do not create a new shared UI package.

  **Recommended Agent Profile**:
  - Category: `quick` - Reason: controlled local extraction/copy with minor adaptation
  - Skills: `[]` - straightforward component porting
  - Omitted: `['refactor']` - this is not a repo-wide refactor

  **Parallelization**: Can Parallel: YES | Wave 2 | Blocks: [6,7] | Blocked By: [1]

  **References**:
  - Pattern: `packages/web/src/components/ToolCard.tsx` - tool result UI
  - Pattern: `packages/web/src/components/ReasoningBlock.tsx` - collapsible reasoning UI
  - Pattern: `packages/web/src/components/MessageRenderer.tsx` - message-part dispatch logic
  - External: sibling package `packages/tool-renderers/` - renderer source of truth
  - External: `https://diffs.com/docs` - targeted diff/code artifact rendering option when a tool card needs rich diff presentation

  **Acceptance Criteria**:
  - [ ] chat package contains local tool-card and reasoning components adapted for the new page
  - [ ] tool summaries/details still come from `@agent-coordinator/tool-renderers`
  - [ ] no dependency on existing sidebar/store/hooks is introduced

  **QA Scenarios**:
  ```
  Scenario: Reasoning block renders and toggles
    Tool: Bash
    Steps: Run the component test for the reasoning block
    Expected: Summary metadata is visible and content expands/collapses correctly
    Evidence: .sisyphus/evidence/task-4-reasoning-block.txt

  Scenario: Tool card renders a mocked tool result
    Tool: Bash
    Steps: Run the tool-card component test with a known renderer fixture
    Expected: Summary is visible, expand control works, and renderer output is stable
    Evidence: .sisyphus/evidence/task-4-tool-card.txt
  ```

  **Commit**: YES | Message: `feat(chat): port local render primitives` | Files: `packages/chat/src/components/**`, `packages/chat/package.json`

- [x] 5. Implement streaming markdown and code-block rendering

  **What to do**: Add **`@deltakit/markdown`** as the default streaming-safe markdown renderer for assistant text with first-pass support for paragraphs, lists, inline formatting, fenced code blocks, and basic tables where supported. Add a dedicated code-block component with language label and copy action. Use DeltaKit inside the chat package’s message renderer rather than plain `<p>` rendering.
  **Must NOT do**: Do not start with a huge rehype/remark plugin stack. Do not make Shiki a hard requirement for phase one. Do not treat markdown rendering as a later enhancement.

  **Recommended Agent Profile**:
  - Category: `visual-engineering` - Reason: rendering fidelity and code-block UX matter to the core page feel
  - Skills: `[]` - repo-local implementation based on selected renderer
  - Omitted: `['frontend-design']` - this is rendering behavior, not broad styling invention

  **Parallelization**: Can Parallel: YES | Wave 2 | Blocks: [6] | Blocked By: [1]

  **References**:
  - Pattern: `packages/web/src/components/MessageRenderer.tsx` - current text-part handling to replace
  - External: `https://deltakit.dev/docs/markdown` - DeltaKit streaming markdown behavior and supported feature scope

  **Acceptance Criteria**:
  - [ ] assistant text is rendered with DeltaKit markdown, not plain pre-wrapped text
  - [ ] fenced code blocks render distinctly with copy affordance
  - [ ] streaming incomplete markdown does not visibly break the UI during generation

  **QA Scenarios**:
  ```
  Scenario: Streamed markdown stabilizes correctly
    Tool: Bash
    Steps: Run markdown renderer tests with partial/incremental content fixtures
    Expected: Partial markdown renders without throwing and resolves to the correct final output
    Evidence: .sisyphus/evidence/task-5-streaming-markdown.txt

  Scenario: Code block copy action returns exact code
    Tool: Bash
    Steps: Run the code-block interaction test
    Expected: Copy action places the raw code content on the clipboard without markdown fences
    Evidence: .sisyphus/evidence/task-5-code-copy.txt
  ```

  **Commit**: YES | Message: `feat(chat): add streaming markdown renderer` | Files: `packages/chat/src/components/**`, `packages/chat/package.json`

- [x] 6. Assemble the single-page chat surface

  **What to do**: Build the actual page: chat thread, welcome/empty state, composer, send/cancel controls, scroll behavior, user/assistant bubbles, and mocked tool/result presentation. Use the mock runtime from Task 3 plus render primitives from Tasks 4 and 5. Keep layout centered, polished, and intentionally minimal with no sidebar or extra navigation.
  **Must NOT do**: Do not add settings, multi-session navigation, or dashboard panels.

  **Recommended Agent Profile**:
  - Category: `visual-engineering` - Reason: primary UX assembly and polish
  - Skills: `['shadcn']` - only if shadcn primitives are used for consistent button/input composition
  - Omitted: `['playwright-best-practices']` - no browser E2E setup in this phase

  **Parallelization**: Can Parallel: NO | Wave 3 | Blocks: [8,9] | Blocked By: [2,3,4,5]

  **References**:
  - Pattern: `packages/web/src/components/ChatScreen.tsx` - overall page structure and Assistant UI composition pattern
  - Pattern: `packages/web/src/styles.css` - baseline sizing/theme conventions
  - API/Type: `packages/assistant-adapter/src/index.ts` - future swap target for the mock runtime

  **Acceptance Criteria**:
  - [ ] app renders a single polished chat page with no sidebar
  - [ ] send/cancel flow works with the mock runtime
  - [ ] assistant messages can show markdown, code blocks, reasoning, and tool cards together
  - [ ] the page is usable on common laptop viewport widths without layout breakage

  **QA Scenarios**:
  ```
  Scenario: Happy-path mock conversation
    Tool: Bash
    Steps: Run component tests that submit a prompt and await a full mocked assistant response
    Expected: User message appears, assistant streams, optional reasoning/tool blocks render, generation completes
    Evidence: .sisyphus/evidence/task-6-mock-conversation.txt

  Scenario: Cancel stops active generation
    Tool: Bash
    Steps: Run component test that sends a prompt and triggers cancel mid-stream
    Expected: Generation stops, UI exits streaming state, and partial content remains stable without error
    Evidence: .sisyphus/evidence/task-6-cancel-flow.txt
  ```

  **Commit**: YES | Message: `feat(chat): assemble single-page conversation UI` | Files: `packages/chat/src/**`

- [x] 7. Add mocked non-chat action affordances

  **What to do**: Add believable mocked affordances for the first non-chat actions the page needs to suggest future capability: e.g. a mocked tool-result sequence, optional mocked attachment/file-drop strip, and inline action affordances that visually communicate “this can eventually run files/tools.” Prefer **Tool UI-style copy/paste components** or local equivalents inspired by Tool UI where that improves tool-result clarity. If one mocked artifact is specifically a diff/code-review artifact, use `@pierre/diffs/react` only for that artifact instead of inventing a custom diff renderer. Keep everything local and memory-only.
  **Must NOT do**: Do not implement real file sync, terminal execution, or skill invocation yet.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: interaction design must feel real while staying safely mocked
  - Skills: `[]` - no special external skill needed
  - Omitted: `['route-tester']` - no authenticated route testing is relevant

  **Parallelization**: Can Parallel: YES | Wave 3 | Blocks: [9] | Blocked By: [4]

  **References**:
  - Pattern: `packages/web/src/components/FileDropZone.tsx` - future real file-drop reference only
  - Pattern: `packages/web/src/components/ToolCard.tsx` - mocked tool result display style
  - External: `https://github.com/assistant-ui/tool-ui` - copy/paste, schema-validated tool UI model built on shadcn/ui

  **Acceptance Criteria**:
  - [ ] mocked non-chat affordances are clearly functional in UI but have no backend coupling
  - [ ] mocked action state is deterministic enough for tests and demos
  - [ ] no real file or terminal API dependencies are required

  **QA Scenarios**:
  ```
  Scenario: Mocked action affordance renders predictably
    Tool: Bash
    Steps: Run the component tests for the mocked tool/file affordance state
    Expected: The UI presents the mocked interaction state consistently and transitions complete as designed
    Evidence: .sisyphus/evidence/task-7-mocked-affordances.txt

  Scenario: Mocked actions stay local-only
    Tool: Bash
    Steps: Inspect test coverage and run the suite with no backend services running
    Expected: All mocked interaction tests pass without network/backend dependencies
    Evidence: .sisyphus/evidence/task-7-local-only.txt
  ```

  **Commit**: YES | Message: `feat(chat): add mocked action affordances` | Files: `packages/chat/src/**`

- [x] 8. Replace mock chat transport with real SDK-backed chat streaming

  **What to do**: Introduce an integration mode that swaps the mock runtime for the real `@agent-coordinator/sdk` + `@agent-coordinator/assistant-adapter` path. Keep non-chat actions mocked. The page must still preserve the same visual states and message rendering contract so the swap is architectural, not a redesign.
  **Must NOT do**: Do not expand into auth, settings, or real file/terminal integrations during this task.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: cross-package runtime integration with streaming behavior
  - Skills: `[]` - existing repo packages provide the implementation pattern
  - Omitted: `['better-auth-complete']` - auth remains excluded

  **Parallelization**: Can Parallel: YES | Wave 4 | Blocks: [F1,F2,F3,F4] | Blocked By: [3,6]

  **References**:
  - API/Type: `packages/sdk/src/index.browser.ts` - browser client entry
  - API/Type: `packages/sdk/src/sessions.ts` - session creation/streaming resources
  - API/Type: `packages/assistant-adapter/src/index.ts` - real adapter factory
  - Pattern: `packages/web/src/hooks/useClient.ts` - existing client creation pattern to simplify for the new package

  **Acceptance Criteria**:
  - [ ] chat package supports a real streaming mode using existing sibling packages
  - [ ] mock mode still remains available for local UI-only work
  - [ ] switching from mock to real chat does not require changing message-render components

  **QA Scenarios**:
  ```
  Scenario: Real chat transport renders a streamed response
    Tool: Bash
    Steps: Run package tests/mocked integration checks plus a local integration command path documented for the package
    Expected: The chat page can be configured into real transport mode and render streamed assistant text through the existing adapter
    Evidence: .sisyphus/evidence/task-8-real-chat.txt

  Scenario: Mock mode still works after real integration
    Tool: Bash
    Steps: Run the mock-mode test suite after enabling real transport support
    Expected: Mock mode remains intact and unchanged for UI iteration
    Evidence: .sisyphus/evidence/task-8-mock-regression.txt
  ```

  **Commit**: YES | Message: `feat(chat): integrate sdk-backed streaming chat` | Files: `packages/chat/src/**`, `packages/chat/package.json`

- [x] 9. Harden package ergonomics and implementation guardrails

  **What to do**: Finalize package scripts, local README/setup notes if needed inside the package, explicit mode-switch configuration for mock vs real chat, Void-oriented local/deploy commands, and tests that prevent accidental mock leakage into real mode or accidental backend coupling in mock mode.
  **Must NOT do**: Do not add CI or deployment automation. Do not broaden the app surface.

  **Recommended Agent Profile**:
  - Category: `quick` - Reason: packaging and guardrail finish work
  - Skills: `[]` - repo-local cleanup only
  - Omitted: `['update-docs']` - no broader docs sweep needed

  **Parallelization**: Can Parallel: YES | Wave 4 | Blocks: [F1,F2,F3,F4] | Blocked By: [2,6,7]

  **References**:
  - Pattern: `packages/web/package.json` - build/dev script style
  - Pattern: guardrails defined in this plan's `Must NOT Have` and task-level exclusions

  **Acceptance Criteria**:
  - [ ] package has an explicit, documented way to run mock mode and real mode
  - [ ] tests assert mock mode requires no backend
  - [ ] tests assert real mode path is distinct from mock path

  **QA Scenarios**:
  ```
  Scenario: Mock mode command is reproducible
    Tool: Bash
    Steps: Run the documented mock-mode dev/test path from the package
    Expected: The chat app starts or tests successfully without backend services
    Evidence: .sisyphus/evidence/task-9-mock-command.txt

  Scenario: Real-mode path is explicitly separated
    Tool: Bash
    Steps: Inspect mode switch configuration and run associated tests
    Expected: Real mode and mock mode are both intentional, discoverable, and not conflated
    Evidence: .sisyphus/evidence/task-9-mode-guardrails.txt
  ```

  **Commit**: YES | Message: `chore(chat): finalize package guardrails` | Files: `packages/chat/**`

## Final Verification Wave (MANDATORY — after ALL implementation tasks)
> 4 review agents run in PARALLEL. ALL must APPROVE. Present consolidated results to user and get explicit "okay" before completing.
> **Do NOT auto-proceed after verification. Wait for user's explicit approval before marking work complete.**
> **Never mark F1-F4 as checked before getting user's okay.** Rejection or user feedback -> fix -> re-run -> present again -> wait for okay.
- [x] F1. Plan Compliance Audit — oracle
- [x] F2. Code Quality Review — unspecified-high
- [x] F3. Real Manual QA — unspecified-high (+ playwright if UI)
- [x] F4. Scope Fidelity Check — deep

## Commit Strategy
- Commit 1: test scaffold
- Commit 2: app scaffold
- Commit 3: mock runtime + local render primitives
- Commit 4: markdown/code renderer
- Commit 5: assembled chat surface + mocked affordances
- Commit 6: real SDK-backed chat integration
- Commit 7: package guardrails cleanup

## Success Criteria
- A new `packages/chat/` package exists and runs independently of the current `packages/web/` shell
- The page feels production-real in mock mode before backend expansion
- Real chat transport can be swapped in without reworking the UI contract
- The implementation stays inside the agreed single-page, no-auth, no-sidebar scope
- The package has its own reliable frontend test loop
