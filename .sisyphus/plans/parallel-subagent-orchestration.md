# Parallel Sub-Agent Orchestration (worktree + IRC)

Reusable playbook for fanning work out to many isolated sub-agents and merging
back **without hand-resolving conflicts**. Pairs with the harness `task` tool
(`isolated: true`) + the `irc` peer channel.

## The mental model (read this first)

Two **orthogonal** mechanisms that compose — neither is the other:

- **Worktree = filesystem isolation.** Each sub-agent edits its *own* git
  checkout. Edits are invisible to siblings until the batch **merges back**
  (patch or branch) *after all tasks finish*. A sub-agent cannot `read` a
  sibling's worktree.
- **IRC = the live comms channel.** Siblings in one batch get an IRC peer
  roster and can DM each other (and `Main`) mid-run. IRC carries **messages**
  (decisions, interface signatures, "done with X") — **never files**.

So "isolated agents that still communicate" = worktree FS isolation **+** IRC
side-channel. You don't get comms *from* the worktree; you get it *despite* it.

## The cardinal rules (violating any one = merge pain)

1. **Disjoint file ownership.** No two sub-agents touch the same file. Ideally
   each only *creates new files*. Overlap → patch/branch merge conflict.
2. **Hotspots are off-limits to sub-agents.** Big convergent files (here:
   `src/index.ts`, `src/do/session-do.ts`, `src/db/pg/schema.ts`,
   `wrangler.jsonc`, package barrels)
   are edited by **the orchestrator (`Main`) only**, serially, *after* merge.
   Sub-agents produce self-contained modules; `Main` does the wiring. This is
   what makes the merge conflict-free *by construction*.
3. **Shared contracts must be IRC-describable.** A type or signature → fine to
   freeze in `context` or exchange over IRC. A *large evolving artifact* one
   task consumes wholesale → **sequence it**, don't parallelize.
4. **Concurrency ≥ N.** IRC only works between *concurrently alive* siblings.
   Raise `task.maxConcurrency` to at least the batch size, or they run in waves
   and can't talk.
5. **Start from a known git state.** Isolated tasks capture the current
   baseline (incl. uncommitted) and replay it per worktree; branch mode
   *stashes* the parent first. Commit/clean first so merges + recovery are sane.

## There is no literal `goal` field

The `task` tool exposes `agent`, `tasks[{id, description, assignment}]`,
`context`, `isolated` — **no `goal` / `schema` flag**, and "Goal Mode" is a
*budget hard-ceiling*, not a run-to-completion switch. The way you make a
sub-agent "run all the way to its end goal" is the **assignment**: encode the
explicit end goal + acceptance and instruct *verify-before-yield*. The harness
already enforces finishing via the hidden `yield` tool (3 reminders), so a
crisp acceptance bar = the agent runs until it's met.

### Assignment skeleton (the goal contract)

```
# Goal: <one sentence — the end state>
# Target: <exact NEW files you own> — DO NOT touch <hotspot list>.
# Change: <ordered steps>
# Contract: <frozen signatures you must satisfy; source-of-truth file to read>
# Coordinate: DM <peer> over IRC for <contract>; DM Main on blockers/surprises.
# Acceptance (your end goal — run until ALL verified in your worktree; do not
#   yield until then):
#   - <module compiles: targeted typecheck of your file(s)>
#   - <your unit test passes>
#   - <exports match the frozen contract>
# Out of scope (Main does post-merge): <integration wiring, full suite, format>
```

Note the split: a sub-agent's **end goal is its module** (isolation-safe). The
*integration* acceptance (wiring into hotspots, full `npm test`) is the
orchestrator's serial step — folding it into the sub-agent would force a hotspot
edit and reintroduce conflicts.

## Phases

- **P0 — Preconditions.** Clean git state. Backend = `worktree`
  (`task.isolation.mode: worktree`; the right pick on macOS — FUSE overlay is
  unreliable there). `task.maxConcurrency ≥ N`. Pick merge strategy:
  **branch** (per-task `omp/task/<id>` branches — best when *you* do the final
  merge and want per-task review) vs **patch** (combined patch; fine when files
  are disjoint).
- **P1 — Decompose by file ownership.** Map every task's WRITE set. Build a
  collision matrix. Move every hotspot edit out of sub-agents into the `Main`
  serial list. Freeze cross-task contracts at the signature level + name the
  source-of-truth file.
- **P2 — Shared `context`.** Goal; MUST/NEVER (no type escapes, minimal diffs,
  skip project-wide gates/format — `Main` runs them once); frozen interfaces;
  IRC roster + who owns what.
- **P3 — Spawn** one `task({ isolated: true, agent, context, tasks })` batch.
  Each task carries the goal-contract assignment above; `id` = its IRC handle.
- **P4 — Live coordination** over IRC (contracts between peers; blockers to
  `Main`).
- **P5 — Merge.** Disjoint ownership → clean apply in any order. A failed merge
  means ownership was violated — fix the partition, don't hand-resolve.
- **P6 — `Main` serial wiring + verify.** Wire modules into hotspots; run the
  gates **once** across the union of changes.

## When NOT to use this

If tasks must see each other's *code as it's written* (tight, co-evolving
interface), worktrees hurt — sequence them, or run **non-isolated on disjoint
files** (shared cwd, live edits, no isolation). Worktree + IRC is for
*loosely-coupled* work with small, declarable contracts.
