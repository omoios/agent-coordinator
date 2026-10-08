# Claim evidence report

Generated: 2026-06-12T14:48:07Z
Branch:    main
Commit:    e4b357a
Working tree: 11 changed file(s)

## Tiers

| Tier | Description | Default |
|------|-------------|---------|
| code | symbol / file greps | on |
| test | targeted vitest runs | on |
| build | `npm test` + `npm run typecheck` | on (--no-build to skip) |
| live | real stack (acdev + worker + mock) | off (--live to enable) |

## Summary

| Status | Count |
|--------|-------|
| PASS   | 2 |
| FAIL   | 0 |
| SKIP   | 0 |
| total  | 70 |

## Results

| ID | Task | Kind | Status | Claim | Evidence |
|----|------|------|--------|-------|----------|
| BLD.1 | BUILD | build | ✅ PASS | `npm test` exits 0 (no regressions in the suite) | `   Duration  141.03s (transform 1.08s, setup 0ms, collect 16.52s, tests 122.85s, environment 0ms, prepare 120ms)\n` |
| BLD.2 | BUILD | build | ✅ PASS | `npm run typecheck` exits 0 (no TS errors) | `├───────────────────────╯\n` |

## Failures (deltas: claim vs actual)

_No failures._

## How to read this

- ✅ **PASS** = the claim is observable in the tree / in the tests.
- ❌ **FAIL** = the claim is broken or stale; the evidence block shows what we actually saw.
- ⏸ **SKIP** = the check needs the dev stack (or build was disabled); re-run with `--live` / drop `--no-build`.

Each FAIL here is a **delta** between what the handoff doc claims and what the code/tests actually do. Fix the claim, fix the code, or drop the claim — but mark it explicitly.
