# Claim evidence report

Generated: 2026-06-12T14:43:38Z
Branch:    main
Commit:    e4b357a
Working tree: 9 changed file(s)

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
| PASS   | 8 |
| FAIL   | 0 |
| SKIP   | 0 |
| total  | 70 |

## Results

| ID | Task | Kind | Status | Claim | Evidence |
|----|------|------|--------|-------|----------|
| T1.9 | T1 | test | ✅ PASS | Test `test/run-flush.test.ts` asserts a completed session writes an `agent_runs` row with full attribution + cost + ordered events | `   Duration  3.35s (transform 288ms, setup 0ms, collect 2.22s, tests 222ms, environment 0ms, prepare 86ms)\n` |
| T1.10 | T1 | test | ✅ PASS | Test asserts flush reason is reflected in status (stopped, deleted, reclaimed) | `   Duration  2.34s (transform 263ms, setup 0ms, collect 1.61s, tests 9ms, environment 0ms, prepare 84ms)\n` |
| T2.7 | T2 | test | ✅ PASS | Test: scoped key without runs:read is rejected (403) | `   Duration  2.70s (transform 281ms, setup 0ms, collect 1.67s, tests 335ms, environment 0ms, prepare 82ms)\n` |
| T2.8 | T2 | test | ✅ PASS | Test: lists only the caller's org runs, never another tenant's | `   Duration  2.71s (transform 302ms, setup 0ms, collect 1.71s, tests 251ms, environment 0ms, prepare 97ms)\n` |
| T2.9 | T2 | test | ✅ PASS | Test: 404s on a run owned by a different tenant (no cross-org read) | `   Duration  2.67s (transform 297ms, setup 0ms, collect 1.65s, tests 277ms, environment 0ms, prepare 90ms)\n` |
| T6.4 | T6 | test | ✅ PASS | Test: decisions are recorded and surfaced in the run detail (newest first) | `   Duration  2.60s (transform 283ms, setup 0ms, collect 1.62s, tests 249ms, environment 0ms, prepare 83ms)\n` |
| ENV.3 | EnvironmentDetective | test | ✅ PASS | Environment Detective has a test (the detect route + the detection logic) | `   Duration  3.51s (transform 433ms, setup 0ms, collect 2.12s, tests 604ms, environment 0ms, prepare 97ms)\n` |
| GW.3 | ModelGateway | test | ✅ PASS | Model gateway has tests (model-gateway.test.ts) | `   Duration  804ms (transform 41ms, setup 0ms, collect 45ms, tests 5ms, environment 1ms, prepare 99ms)\n` |

## Failures (deltas: claim vs actual)

_No failures._

## How to read this

- ✅ **PASS** = the claim is observable in the tree / in the tests.
- ❌ **FAIL** = the claim is broken or stale; the evidence block shows what we actually saw.
- ⏸ **SKIP** = the check needs the dev stack (or build was disabled); re-run with `--live` / drop `--no-build`.

Each FAIL here is a **delta** between what the handoff doc claims and what the code/tests actually do. Fix the claim, fix the code, or drop the claim — but mark it explicitly.
