# verify-claims — fail-closed evidence runner for the handoff claim list

`scripts/verify-claims/verify-claims.sh` walks every claim in `claims.json`,
runs the listed check, and writes a Markdown report to
`docs/handoff/claim-evidence-<YYYY-MM-DD>.md` plus a terminal summary.

## Why

`docs/handoff/next-steps-handoff.md` and friends describe **what the code
should do**. This tool answers **what the code actually does** — for each
claim, the same day someone reads the handoff. A FAIL here is a delta
between docs and reality: stale claim, missing code, missing test, or
unrun integration. Fix or delete, but mark it explicitly.

## Tiers

| Tier   | Default | What it runs                                                  |
|--------|---------|---------------------------------------------------------------|
| code   | on      | greps / symbol checks against the source tree                |
| test   | on      | targeted vitest runs (one or a few files at a time)           |
| build  | on      | `npm test` + `npm run typecheck` (whole suite)                |
| live   | off     | real stack: `acdev` (pg0 + LiteLLM) + worker + mock Modal     |

The live tier is **off by default** because it mutates state (creates a
session, writes a row in pg0) and needs a running worker. It runs in
fail-**loud** SKIP mode when disabled — never silently PASS.

## Subagent scan (the deep pass)

The grep/test tiers answer "is the symbol present?" — they cannot judge
whether a FAIL is a **bad check** (the code is fine, the grep is wrong) or a
**true delta** (the code/doc genuinely disagree). That judgement is what the
subagent scan adds, and it is the recommended way to triage a red run.

Run `bash scripts/verify-claims/scan-with-subagents.sh` to print a ready-to-paste
delegation brief: it groups the current FAILs into clusters and emits, per
cluster, an `explore` (read-only) assignment that asks the agent to return,
for each claim id:

```
<ID>: <CHECK_BUG | TRUE_DELTA>
  truth: <what the code actually does>
  evidence: <file:line>
  fixed_check: <a shell expr that PASSes, or n/a for a true delta>
```

The main agent then (a) replaces `CHECK_BUG` checks in `claims.json` with the
returned `fixed_check`, and (b) records each `TRUE_DELTA` in the report as a
real doc/code divergence to fix or delete. Read-only agents never edit
`claims.json` — they investigate; the orchestrator applies.

Why subagents: the clusters are independent (web/SDK, invariants/security,
doc-rot, test-pattern validation) and the investigation is read-heavy, so a
parallel fan-out is both faster and keeps each agent's context small.

## Deep verification — the ultrathink + orchestrate pass

The subagent *scan* above triages a red run (bad check vs true delta). The
deep-verify pass goes further: it asks, per major change, **"is this wired
end-to-end or silently degraded?"** — the question a green test suite hides.
It is an `eval` workflow that runs `parallel(agent(...))` over the slices in
`deep-verify-slices.json`, one read-only `explore` subagent each, every one
returning a structured `WORKS | PARTIAL | BROKEN` verdict. You (the driver)
**decompose** the slices and **synthesize** the verdicts; the subagents do the
parallel deep reading. Full recipe: `deep-verify.md`. The verdicts append to
`docs/handoff/claim-evidence-<date>.md` under "Deep verification".

## Usage

```bash
# Cheap: code + test gates only (recommended daily)
npm run verify:claims

# Full: also run npm test + typecheck (default-on, opt-out via --no-build)
npm run verify:claims:no-build     # code + test only (skip the build gate)

# Live: bring up the dev stack first, then:
npm run env:up                       # pg0 + LiteLLM
npm run dev                          # worker on :8789
npm run verify:claims:live           # code + test + build + live

# Drill in
bash scripts/verify-claims/verify-claims.sh --only T1.9,T2.7
bash scripts/verify-claims/verify-claims.sh --only T5.* --live
```

## Exit codes

- `0` — every runnable claim PASS
- `1` — at least one FAIL (deltas need attention)
- `2` — misuse (bad args, missing `jq`/`node`)

## Adding a claim

1. Append to `claims.json` (keep the same shape: `id, task, kind, claim,
   check, evidence_hint`).
2. The `check` field is a shell expression; `code` greps should exit 0 on
   match, `test` should run a single `npx vitest run …` and exit 0 on pass,
   `build` runs `npm test`/`typecheck`, `live` points at an executable
   script under `scripts/verify-claims/`.
3. Use stable evidence hints (file:line, or "this test") so the report's
   "Look first at" column is actionable.

## Why not jest/playwright/etc.?

This is a **claim-evidence** tool, not a test runner. It doesn't generate
test coverage or test behavior. It documents the **delta** between the
handoff and the tree, on demand, in a format Kevin (and the next agent)
can scan in 60 seconds.
