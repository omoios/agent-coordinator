# Handoff Plan — Land the Controller-Mode Cutover (W1b)

> **Status:** DRAFT handoff for a parallelizing agent. Created 2026-06-05.
  
> **⚠ Superseded.** S1 landed 2026-06-05 (controller-mode cutover through real DO with fakes;
> all tests green; committed). See [`epic-01-w1b-cutover.md`](sprints/epic-01-w1b-cutover.md)
> for the implementation plan. This handoff is retained for audit trail.
> **Branch:** `integration/known-gaps-7`. **No commits made by this plan.**
> **Read first:** `docs/decisions/README.md` → `current-state.md` →
> `.opencode/rules/architectural-rules.md` (port invariants) before touching code.

## Goal

Make the in-flight `SANDBOX_RUNTIME=controller` path real: prove the
frontend→domain e2e runs through the **actual SessionDO** with fakes (no Modal),
then commit it as the first wired port. This is the bridgehead for swapping real
adapters one at a time (the W1b cutover named in `AGENTS.md` → Known gaps).

## Current state (in-flight, UNCOMMITTED on `integration/known-gaps-7`)

- `src/do/session-do.ts` (+302): controller dispatch in `processMessageQueue`,
  `#drainControllerPrompt`, `#ensureControllerRun`, `#buildController`,
  controller-mode spawn branch, `__set_runtime_mode` + `__set_disruption`
  test-only actions (hard-gated by `isProductionBlockedDebugAction`).
- `src/env.ts`: `SANDBOX_RUNTIME?` flag (absent in prod = old path untouched).
- `src/lib/agent/echo-coding-agent.ts` (new): no-LLM CodingAgent, streams the
  prompt back one token per word + step_finish + execution_complete.
- `src/lib/controller/do-broadcast-sink.ts` (new): `DoEventBroadcaster` EventSink
  — maps AgentEvent → DO wire event → persist + broadcast (same path
  `processSandboxEvent` uses for a real sandbox).
- `test/integration/controller-mode-do.test.ts` (new, DRAFT, **unrun**): the T1
  starter artifact below. Leave it; it's the seed for Track 1.
- `walking-skeleton.test.ts` is green but proves the ports **in isolation only**
  (fakes in memory, no DO). The gap this plan closes is "through the real DO."

## Definition of Done (repo rule: DoD = passing tests, never prose)

- Controller path proven **through the real DO** (Track 1 test green).
- Every controller seam proven **fail-closed** (Track 2 disruption test green).
- Working tree clean; in-flight work committed; CI green.

## ⚠ Contention warning for parallelization

`src/do/session-do.ts` is the **single most-contended file** (three plans
converge on it). Tracks that edit it must **serialize**. Tracks that live in
their own files run fully parallel. Split accordingly below.

---

## Track 1 — DO-level e2e proof   *(edits: `test/` only — PARALLEL-SAFE)*

- **T1.1** Finish `test/integration/controller-mode-do.test.ts` (draft exists):
  `__init` seed (set `model: "openai/gpt-4o"`) → `__set_runtime_mode:controller`
  → client WS via Worker route (`SELF.fetch`, inline `?key=`) → POST `/messages`
  directly on the DO stub → assert EchoCodingAgent tokens stream back as
  `{type:"sandbox_event"}` frames, terminal `execution_complete` last.
- **Harness reference:** mirror `test/ws-streaming.test.ts` (client via
  `SELF.fetch`, DO driven via `env.SESSION_DO.idFromName(\`${org}:${id}\`)`).
- **Verify:** `npx vitest run test/integration/controller-mode-do.test.ts` → green.

## Track 2 — Disruption / fail-closed proof   *(edits: `test/` only — PARALLEL-SAFE)*

- **T2.1** New test using `__set_disruption` to wrap each controller seam:
  `provider.create`, `sink.append`, `agent.error`. For each: POST a prompt,
  assert the DO surfaces **fail-closed** — message marked `failed`,
  `execution_complete {success:false}` broadcast, no silent success.
- **Repo rule:** after a hard pass, re-introduce a known fault and confirm a test
  goes RED (never weaken a fail-closed test to go green).
- **Verify:** `npx vitest run` on the new file → green.

## Track 3 — `session-do.ts` cleanup   *(edits: `src/do/session-do.ts` — SERIALIZE)*

- **T3.1** Collapse the duplicated `parseRunContract({...})` block — it appears
  verbatim in `#buildController` AND `#ensureControllerRun`, and the copy in
  `#buildController` is dead (the controller's `startRun` runs in
  `#ensureControllerRun`). Extract one `#buildContract(session)` helper.
- **Do this BEFORE or AFTER Tracks 1–2 land — never concurrent with them** (same
  file). Recommended: after T1/T2 are green so the refactor is covered.
- **Verify:** `npx vitest run test/integration/controller-mode-do.test.ts \
  test/integration/walking-skeleton.test.ts` → green; typecheck clean.

## Track 4 — Repo hygiene   *(edits: root + `.gitignore` — PARALLEL-SAFE)*

- **T4.1** Resolve the stray root-level CSVs (`port-registry.csv`,
  `disruption-seams.csv`, `port-connectivity.csv`, `session-segments.csv`) — they
  look like scan/scratch artifacts. Move under `docs/` or add to `.gitignore`.
- **Verify:** `git status` shows no stray top-level files.

## Track 5 — Merge point   *(after Tracks 1–4 green)*

- **T5.1** Commit the in-flight cutover + both tests, conventional message; push;
  confirm CI green. Suggested:
  `feat(do): wire controller-mode runtime through SessionDO (W1b bridgehead)`.

---

## Next wave (DO NOT START NOW — context only)

Once controller mode is green, swap fakes → real adapters **one port at a time**,
each its own file + conformance + disruption test (parallelizable, except final
DO wiring which serializes on `session-do.ts`): real `EventSink` (sqlite, seq
column) · `SessionState` · `WebSocketChannel` · `ModalProvider` ·
`opencode-agent` · `LiteLLMGateway`. See `AGENTS.md` → Known gaps (W1b) for the
adapter inventory (partial vs. missing).

## Verify commands (quick reference)

```bash
npx vitest run test/integration/controller-mode-do.test.ts   # Track 1
npx vitest run test/integration/walking-skeleton.test.ts     # regression
npx vitest run test/integration/disruption.test.ts           # seam fail-closed
npx vitest run test/ports/conformance-registry.test.ts       # registry bijection
```
