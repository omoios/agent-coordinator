# Action log — the durable diary

> Append-only. Newest at top. One entry per work session or notable action. This is what an
> agent reads to answer "what did we just do / where did we leave off." Keep it factual;
> decisions go to ADRs, this records *actions*.


## 2026-06-05 (late night) — controller-cutover W1b S1 executed

- **Phase A — Verify (all GREEN):** `controller-mode-do.test.ts` (1/1), `controller-mode-disruption-do.test.ts` (4/4), regression trio (12/12), full suite (1075 passed, 8 skipped), typecheck clean.
- **Phase B-opt — harden control case:** added positive assertions to disruption control test (token count > 0, terminal execution_complete exists). Previously only asserted negatives — a silent no-op would have passed via collector timeout.
- **Phase C — handoff-integrity check (ADR-0002 discipline):** temporarily commented out the fail-closed `broadcastToClients({type:"execution_complete", success:false})` in `#drainControllerPrompt` catch block. The `provider.create disruption` test went RED: `expected null not to be null` at line 204. Reverted immediately; test back to GREEN. The negative tests bite.
- **Working tree is clean:** no uncommitted source changes beyond B-opt (test-only) and the reverted throwaway edit.
## 2026-06-05 (night) — controller-cutover handoff plan written

- **Wrote `docs/decisions/handoff-controller-cutover.md`** — a parallelizing-agent handoff to
  land the W1b controller-mode cutover (prove `SANDBOX_RUNTIME=controller` through the REAL
  SessionDO, then commit). 5 tracks split by file-contention: T1 DO-level e2e test + T2
  disruption/fail-closed test are `test/`-only (parallel-safe); T3 `parseRunContract` dedup
  serializes on `session-do.ts`; T4 stray-CSV hygiene; T5 merge.
- **Drafted `test/integration/controller-mode-do.test.ts`** (UNRUN) as the T1 seed: `__init` →
  `__set_runtime_mode:controller` → client WS → POST `/messages` → assert echo tokens stream
  back as `sandbox_event` frames, terminal `execution_complete` last.
- **Also wrote `docs/design/llm-gateway/tenancy-delta.md`** (committed `e498c9f`, pushed) —
  catches the optimistic LLM-gateway design up to the current tenancy model (D1→PG, port layer,
  live LiteLLM, `allowedRoutes` = the policy stub).
- **No source changes, no test run, no commit beyond `e498c9f`.** Controller code untouched
  per Kevin's "don't change anything yet" — the plan is for handoff to the other agent.

## 2026-06-05 (evening) — target locked + learnings layer built

- **Confirmed today's target: real local loop, no Modal** (ADR-0006 Rung 1 + frontend reach).
  Critical path (0→4, each test-gated) written into `current-state.md`. Long pole = a
  `LocalProcessSandbox` adapter (only modal/daytona/fake exist today).
- **Verified the skeleton is green:** 21/21 in-memory tests (conformance + walking-skeleton +
  disruption + golden) in 1.4s. The gap is the cutover + frontend, not more ports.
- **Reviewed the helper's new docs** — `.opencode/rules/architectural-rules.md` (34-rule
  charter distilled) + `docs/design/architecture-retrospective/verification-techniques.md`
  (propagation / metamorphic / property-based / replay-equivalence / golden / stress). Both
  kept; they fill the dimensions the fault-catalog missed.
- **Built the learnings layer** (ADR-0005 realization): `learnings.md` (hot, ~20, seeded with
  L-001…L-009) + `learnings-archive/` (cold, monthly) + rotation rule + milestone-trigger
  convention (hook deferred).
- **Captured the harness-loading caveat** (L-009 + ADR-0005): Claude Code loads only AGENTS.md,
  not `.opencode/rules/*.md` — matters for Kevin's "move rules over + reset instance" plan.
- Still no commits; controller code untouched. Next: Step 0 (frontend reach via echo agent).

## 2026-06-05 (afternoon) — context recovery + decisions packet

- **Recovered nearly-lost notes.** `files.zip` (the 7-file architecture retrospective) and
  `~/Downloads/test_conformance.zip` (bridge harness snapshot) located and preserved into
  the repo: `docs/design/architecture-retrospective/` (+ `_bridge-harness-zip-variant/`).
  Finding: the repo's live harness is ahead of the zip; nothing lost.
- **Confirmed what survived in git:** `a312ead` already carries the port layer, the
  conformance/disruption/walking-skeleton tests, and the full design pack. The only at-risk
  work is the uncommitted `SANDBOX_RUNTIME=controller` wiring.
- **Created this decisions packet** (`docs/decisions/`): README, decision-log, ADRs 0001–0007,
  fault-catalog (load-bearing bearings), current-state, this log, rules-for-agents. All
  DRAFT pending Kevin's confirm/edit.
- **Saved a durable memory pointer** (`recovered-retrospective-pack`) so the pack location +
  the port-bundle DoD survive across sessions.
- **No commits, no code changes.** Controller code untouched per Kevin's direction.

### Decisions captured this session (see ADRs)
- Scrap hard Modal coupling; Modal → adapter; local-disk first (0004).
- Own interfaces shaped by ACP/MCP/OTel/OpenAI; swap gateway adapter (0003).
- Layered memory, repo docs authoritative (0005).
- Walking skeleton grown outward through the same contracts (0006).
- Adopt the controller-flag *intent*, re-derive with context (0007).

### Pending for next session
- Kevin to inspect/export the large chat session; cross-reference into the ADRs.
- Confirm/edit each fault-catalog bearing and each DRAFT ADR.
- Decide D-a … D-d (decision-log.md).
