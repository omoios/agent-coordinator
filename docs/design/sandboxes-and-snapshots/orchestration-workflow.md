# Decoupled Data Plane — Orchestration Workflow (externalized)

> **Status:** Executable workflow spec (authored 2026-06-05). Drives `./implementation-plan.md`
> as a deterministic, re-runnable multi-subagent build with a verification loop on top. This is
> the **externalized** form of the build: the phases, per-task goal-contracts, structured output
> schemas, verification policy, and hard gates live here so the run is inspectable and repeatable
> rather than ad-hoc. General mechanism: `.sisyphus/plans/parallel-subagent-orchestration.md`
> (worktree + IRC). This doc specializes it for the sandbox build and adds the eval-driven variant.

## 0. Two execution backends (pick per phase)

| Backend | Isolation | When to use here |
|---|---|---|
| **eval `agent()`/`parallel()`** | shared cwd, synchronous, inline | green phases with **disjoint** output files (G0, G1, G3): no FS isolation needed because no two tasks touch the same file; the orchestrator owns the typecheck gate |
| **`task` tool `isolated:true` (worktree+IRC)** | per-agent git worktree, merged back | only if a phase needs FS isolation or live peer IRC; follow `.sisyphus/plans/parallel-subagent-orchestration.md` |
| **orchestrator-serial (`Main`)** | n/a | red files: `src/do/session-do.ts`, `src/index.ts`, `src/db/pg/schema.ts` + migrations, the Python packages. Never a subagent. |

The default for this build is **eval `agent()` for the green waves** (per the workflow directive)
+ **orchestrator-serial for M0/W**. Both honor the cardinal rule: a parallel task only ever
creates/owns disjoint files; hotspots are `Main`-only.

## 1. The DAG with gates (what runs, what blocks)

```
S0  topology gate (DECISION, not a build) ─── BLOCKS C1/W1
        │  T1 (DO, sandbox-dials-in, thin connector)  vs  T2 (always-on controller dials out)
        ▼
G0  interfaces        [eval parallel ×4]  F1 provider · F2 contract · F3 coding-agent · F4 controller   ← EXECUTABLE NOW
        ▼
G1  adapters+fakes    [eval parallel ×6]  A1 modal · A2 daytona · A3 fake-provider · A4 opencode · A5 fake-agent · A6 registry  ← EXECUTABLE NOW
        ▼
M0  schema migration  [orchestrator-serial, RED]  UNIQUE(run_id,seq) + backfill · snapshot/lifecycle cols · drop default('modal')   ← GATED (red file)
        ▼
G2  controller+sink   [eval parallel ×2]  C1 controller-impl (T1|T2) · C2 event-sink   ← GATED (C1 needs S0; C2 needs M0)
        ▼
G3  tests             [eval parallel ×3]  T1 provider-conf · T2 agent-conf · T3 fault-injection   ← GATED (need G2)
        ▼
W   wiring            [orchestrator-serial, RED]  W1 session-do · W2 index/routes · W4 thin-the-sandbox(Python)   ← GATED (red + S0)
```

**Hard gates (do not cross without the precondition):**
- **S0** — the T1-vs-T2 topology decision is a human/Main decision (see `./decoupled-architecture.md §6`);
  C1 and W1 MUST NOT be built until it resolves. G0/G1 are topology-independent and proceed without it.
- **M0** — the UNIQUE `(run_id, seq)` index + backfill must land (orchestrator-serial) before C2/G3
  can reach their done-criteria against the real table.
- **W** — red files; orchestrator-only, after G0–G3 + the gate decisions.

## 2. The verification loop (on top of every green wave)

Each wave runs as an independent per-task chain (`build → review → [fix] → record`), then the
orchestrator runs the **gate** once across the wave's union:

```
for each task in wave (in parallel):
    1. BUILD    agent(builder_prompt, schema=BUILD_RESULT)   # writes its disjoint file(s), returns summary
    2. REVIEW   agent(review_prompt,  schema=REVIEW_VERDICT, agent_type="reviewer")
                # adversarial: checks contract conformance + constraints; default to "issues" if unsure
    3. FIX      if not verdict.passes:  agent(fix_prompt, schema=BUILD_RESULT)   # one bounded fix pass
    return {task, build, verdict}
# GATE (orchestrator, once per wave): typecheck the whole union
gate = npm run typecheck   # node 22 via mise, SHARP_IGNORE_GLOBAL_LIBVIPS=1, env -u DATABASE_URL
# F2 wave also runs the contract unit tests (it edits an existing tested file)
```

Optional adversarial depth (scale to the ask): for the interface waves, a **3-voter refute panel**
per file (each reviewer prompted to find a contract/constraint violation, keep the file only if a
majority pass). Single-vote review is enough for the fakes/registry.

## 3. Structured output schemas (branch on objects, not prose)

```jsonc
// BUILD_RESULT — every builder returns this
{ "type":"object","required":["file","exports","wrote","notes"],"additionalProperties":false,
  "properties":{
    "file":{"type":"string"},                       // path it created/edited
    "exports":{"type":"array","items":{"type":"string"}},
    "wrote":{"type":"boolean"},                      // did it actually write the file
    "red_file_edits_needed":{"type":"array","items":{"type":"string"}}, // deferred to M0/W
    "notes":{"type":"string"} } }

// REVIEW_VERDICT — every reviewer returns this
{ "type":"object","required":["passes","violations","severity"],"additionalProperties":false,
  "properties":{
    "passes":{"type":"boolean"},                     // false if ANY blocker
    "severity":{"enum":["clean","nit","blocker"]},
    "violations":{"type":"array","items":{"type":"object",
      "required":["kind","detail"],"additionalProperties":false,
      "properties":{
        "kind":{"enum":["any-type","inline-import-type","provider-default","contract-mismatch",
                        "missing-export","snapshotless","sendCommand-on-provider","other"]},
        "detail":{"type":"string"} } } } } }
```

## 4. Per-task goal-contracts (frozen)

Source of truth for each task is `./implementation-plan.md` (the owns/depends/done-criteria table)
+ `./decoupled-architecture.md §3–§5` (the interface shapes). Every assignment carries: the exact
NEW file it owns, the frozen contract to satisfy, the constraints (no `any`/`as any`; top-level
`import type`; provider-neutral `model.split("/")[0]`, bare → `"unknown"`; `sendCommand` is NOT a
provider method), and **"write the file only — do NOT run typecheck/lint/format/tests/git; Main
gates centrally."** Acceptance = "your module satisfies the frozen contract"; integration/full-suite
is Main's serial step (M0/W).

- **G0:** F1 `src/lib/sandbox/provider.ts` · F2 extend `src/contracts/agent-run-contract.ts` ·
  F3 `src/lib/agent/coding-agent.ts` · F4 `src/lib/controller/agent-controller.ts`.
- **G1:** A1 `src/lib/sandbox/modal-provider.ts` · A2 `src/lib/sandbox/daytona-provider.ts` ·
  A3 `src/lib/sandbox/fake-provider.ts` · A4 `src/lib/agent/opencode-agent.ts` ·
  A5 `src/lib/agent/fake-coding-agent.ts` · A6 `src/lib/sandbox/registry.ts`.
- **G2/G3:** see implementation-plan; gated.

## 5. How to run it (eval cell shape)

```python
# Wave = list of task dicts {id, file, builder, reviewer}. Each chain is independent → parallel().
def build_and_verify(t):
    build  = agent(t["builder"],  label=f"build:{t['id']}",  schema=BUILD_RESULT)
    verdict= agent(t["reviewer"], label=f"review:{t['id']}", schema=REVIEW_VERDICT, agent_type="reviewer")
    if not verdict["passes"]:
        build = agent(fix_prompt(t, verdict), label=f"fix:{t['id']}", schema=BUILD_RESULT)
    return {"id": t["id"], "build": build, "verdict": verdict}

phase("G0 — interfaces")
g0 = parallel([lambda t=t: build_and_verify(t) for t in G0_TASKS])
# GATE (orchestrator owns correctness):
gate = tool.bash({"command": "SHARP_IGNORE_GLOBAL_LIBVIPS=1 mise exec node@22 -- npm run typecheck",
                  "env": {"DATABASE_URL": ""}})   # or `env -u`; read gate, fix, re-gate until clean
```

Chain G1 in the next cell only after the G0 gate is green. Stop at M0/G2 — that is the topology gate.

## 6. Stop conditions / what this workflow will NOT do autonomously
- It will **not** build C1 or wire W1 before the T1/T2 decision (S0).
- It will **not** edit red files from a subagent (M0/W are orchestrator-serial).
- It will **not** commit; the orchestrator stages explicitly by path after the human reviews.
- It **logs** any coverage it drops (skipped task, ungated file) — no silent caps.
