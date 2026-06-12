# Claim evidence report

Generated: 2026-06-12T14:58:21Z
Branch:    main
Commit:    e4b357a
Working tree: 12 changed file(s)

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
| PASS   | 64 |
| FAIL   | 0 |
| SKIP   | 0 |
| total  | 70 |

## Results

| ID | Task | Kind | Status | Claim | Evidence |
|----|------|------|--------|-------|----------|
| T1.1 | T1 | code | ✅ PASS | Postgres schema defines `agent_runs` with run_id (= session id) as primary key | `none` |
| T1.2 | T1 | code | ✅ PASS | Postgres schema defines `agent_run_events` with a (run_id, seq) unique index | `none` |
| T1.3 | T1 | code | ✅ PASS | agent_runs columns: tenantId, apiKeyId, modelSpendUsd, sandboxProvider, traceId, status, runtimeMs, prUrl are present | `none` |
| T1.4 | T1 | code | ✅ PASS | Schema carries an ADR comment recording the run==session (1:1) decision | `none` |
| T1.5 | T1 | code | ✅ PASS | Migration that creates agent_runs has been generated (a SQL file exists in drizzle-pg/) | `none` |
| T1.6 | T1 | code | ✅ PASS | SessionDO has a `flushRunToPostgres` method | `none` |
| T1.7 | T1 | code | ✅ PASS | flushRunToPostgres is invoked on every terminal transition (completed, failed, stopped, deleted, reclaimed) | `none` |
| T1.8 | T1 | code | ✅ PASS | DO flush writes to Postgres via `withPgDb` (not a fake/mock) | `none` |
| T1.9 | T1 | test | ✅ PASS | Test `test/run-flush.test.ts` asserts a completed session writes an `agent_runs` row with full attribution + cost + ordered events | `   Duration  3.16s (transform 277ms, setup 0ms, collect 2.03s, tests 218ms, environment 0ms, prepare 90ms)\n` |
| T1.10 | T1 | test | ✅ PASS | Test asserts flush reason is reflected in status (stopped, deleted, reclaimed) | `   Duration  2.90s (transform 313ms, setup 0ms, collect 2.13s, tests 8ms, environment 0ms, prepare 94ms)\n` |
| T2.1 | T2 | code | ✅ PASS | GET /api/runs route exists (tenant-scoped list) | `none` |
| T2.2 | T2 | code | ✅ PASS | GET /api/runs/:id route exists (run detail with event log) | `none` |
| T2.3 | T2 | code | ✅ PASS | Both run routes are mounted in src/index.ts | `none` |
| T2.4 | T2 | code | ✅ PASS | SDK exposes `RunsResource` with list/get/fetch and it is registered on the client | `none` |
| T2.5 | T2 | code | ✅ PASS | KNOWN_SCOPES includes runs:read and runs:write | `none` |
| T2.6 | T2 | code | ✅ PASS | DEFAULT_SCOPES includes runs:read | `none` |
| T2.7 | T2 | test | ✅ PASS | Test: scoped key without runs:read is rejected (403) | `   Duration  2.70s (transform 272ms, setup 0ms, collect 1.66s, tests 327ms, environment 0ms, prepare 91ms)\n` |
| T2.8 | T2 | test | ✅ PASS | Test: lists only the caller's org runs, never another tenant's | `   Duration  2.50s (transform 250ms, setup 0ms, collect 1.56s, tests 247ms, environment 0ms, prepare 85ms)\n` |
| T2.9 | T2 | test | ✅ PASS | Test: 404s on a run owned by a different tenant (no cross-org read) | `   Duration  2.61s (transform 263ms, setup 0ms, collect 1.61s, tests 297ms, environment 0ms, prepare 100ms)\n` |
| T3.1 | T3 | code | ✅ PASS | Web route `Runs` exists and renders a run history table | `none` |
| T3.2 | T3 | code | ✅ PASS | Web route `RunDetail` exists and reads a single run by id | `none` |
| T3.3 | T3 | code | ✅ PASS | Both routes are registered in the web router | `none` |
| T3.4 | T3 | code | ✅ PASS | Runs page fetches the SDK runs list (not a fake) | `none` |
| T3.5 | T3 | code | ✅ PASS | RunDetail page fetches the SDK run detail (not a fake) | `none` |
| T4.1 | T4 | code | ✅ PASS | Governed-run demo script exists (SDK frontend, mock data plane) | `none` |
| T4.2 | T4 | code | ✅ PASS | Demo script consumes the SDK and reads the durable run record from the same SDK | `none` |
| T5.1 | T5 | code | ✅ PASS | LiteLLM base URL is wired in env (wrangler vars) | `none` |
| T5.2 | T5 | code | ✅ PASS | SessionDO imports `stripProviderSecrets` from src/lib/litellm | `none` |
| T5.3 | T5 | code | ✅ PASS | DO injects `OPENAI_BASE_URL` (gateway) into the sandbox env | `none` |
| T5.4 | T5 | code | ✅ PASS | DO can mint a run-scoped virtual key when LITELLM is configured (not in the no-LITELLM path) | `none` |
| T6.1 | T6 | code | ✅ PASS | POST /api/runs/:id/approval route exists (the approval checkpoint) | `none` |
| T6.2 | T6 | code | ✅ PASS | agent_run_approvals table exists in Postgres schema | `none` |
| T6.3 | T6 | code | ✅ PASS | SDK exposes `client.runs.approve(id, input)` | `none` |
| T6.4 | T6 | test | ✅ PASS | Test: decisions are recorded and surfaced in the run detail (newest first) | `   Duration  2.73s (transform 324ms, setup 0ms, collect 1.77s, tests 261ms, environment 0ms, prepare 85ms)\n` |
| INV.1 | INVARIANT | code | ✅ PASS | DO-ID format is `${organizationId}:${sessionId}` (tenant isolation by construction) | `none` |
| INV.2 | INVARIANT | code | ✅ PASS | `resolveContext` is the single place that decides `organizationId` (no direct `member` reads) | `none` |
| INV.3 | INVARIANT | code | ✅ PASS | Debug-action gate is positive `=== "1"` (fail-closed) | `none` |
| INV.4 | INVARIANT | code | ✅ PASS | API-key least-privilege default scopes (no privilege escalation on key create) | `none` |
| INV.5 | INVARIANT | code | ✅ PASS | Audit writes are non-blocking (try/catch + swallow in callers) | `none` |
| BIF.1 | BIFROST | code | ✅ PASS | Bifrost side-experiment handoff doc exists and is referenced from docs/handoff/README.md | `none` |
| BIF.3 | BIFROST | code | ✅ PASS | Z.ai API key is NOT in the repo (was in transcript, should have been rotated or kept out-of-tree) | `none` |
| MOD.1 | ModalCompositeImage | code | ✅ PASS | Modal infra defines agent_runtime_layer() to layer python3.12 + bridge deps + opencode onto a custom base (e4b357a) | `none` |
| MOD.2 | ModalCompositeImage | code | ✅ PASS | The composite layer puts the venv site-packages on PYTHONPATH explicitly (the load-bearing fix) | `none` |
| MOD.3 | ModalCompositeImage | code | ✅ PASS | The composite installs a real CPython 3.12 via uv (custom base python version no longer matters) | `none` |
| ENV.1 | EnvironmentDetective | code | ✅ PASS | Environment Detective autodiscovery brain exists (src/lib/environment-detect.ts) with a DETECTION_FILES inventory (f403eb0) | `none` |
| ENV.2 | EnvironmentDetective | code | ✅ PASS | POST /api/environments/detect route is wired (the Detective endpoint) | `none` |
| ENV.3 | EnvironmentDetective | test | ✅ PASS | Environment Detective has a test (the detect route + the detection logic) | `   Duration  3.26s (transform 306ms, setup 0ms, collect 1.94s, tests 556ms, environment 0ms, prepare 101ms)\n` |
| EVT.1 | OrgEventsDO | code | ✅ PASS | OrgEventsDO platform-events Durable Object exists, is exported, and bound as ORG_EVENTS (b3fd87d) | `none` |
| EVT.2 | OrgEventsDO | code | ✅ PASS | GET /api/events/ws platform-events stream route is live | `none` |
| GW.1 | ModelGateway | code | ✅ PASS | DirectProviderGateway (BYOK-direct, MODEL_GATEWAY=direct) exists behind the ModelGateway port (c027956) | `none` |
| GW.2 | ModelGateway | code | ✅ PASS | The gateway factory selects DirectProviderGateway when MODEL_GATEWAY=direct | `none` |
| GW.3 | ModelGateway | test | ✅ PASS | Model gateway has tests (model-gateway.test.ts) | `   Duration  807ms (transform 56ms, setup 0ms, collect 57ms, tests 5ms, environment 0ms, prepare 103ms)\n` |
| PG.1 | PgPoolFix | code | ✅ PASS | getPgDb builds a fresh per-request pool unconditionally (the prod-hang fix); no module-scope cache (1b5ff35) | `none` |
| PG.2 | PgPoolFix | code | ✅ PASS | The dead cross-request cache machinery is fully removed (flag, setter, vitest setupFile) | `none` |
| DOREFAC.1 | GodObjectDecomposition | code | ✅ PASS | SessionDO helpers were extracted into src/do/session/* (schema, messages, sandbox-env, run-record, ws-clients, sandbox-state) (D1-D7) | `none` |
| DOREFAC.2 | GodObjectDecomposition | code | ✅ PASS | Worker routes were extracted into per-domain Hono routers (W1-W7): secrets, models/provider-keys, environments, github, usage/audit, sessions | `none` |
| ADAPT.1 | RepoSpecBranch | code | ✅ PASS | The adapter honors a branch by folding repo+branch into a RepoSpec (769d65c) | `none` |
| SANDBOX.1 | FailClosedClone | code | ✅ PASS | Sandbox fails closed when a configured repo fails to clone/sync (bef1ac2) | `none` |
| DOC.1 | DocRot | code | ✅ PASS | STALE-DOC CHECK: next-steps-handoff.md claims T1 (durable run) is 'NOT built', but agent_runs + flushRunToPostgres now exist. This claim PASSES when the doc has been corrected (no longer says NOT built) OR when the code is genuinely absent. It FAILS when the doc and code disagree — i.e. doc says NOT built while code IS built. | `none` |
| DOC.2 | DocRot | code | ✅ PASS | STALE-DOC CHECK: next-steps-handoff.md claims T5 (LiteLLM gateway) 'doSpawn still injects raw BYOK', but doSpawn now calls stripProviderSecrets + injects OPENAI_BASE_URL. Fails when doc and code disagree. | `none` |
| DOC.3 | DocRot | code | ✅ PASS | STALE-DOC CHECK: decisions/current-state.md snapshot date should be recent. It says 2026-06-07; flag if it is more than a few days behind the latest commit (the file claims to be updated 'at the end of every work session'). | `none` |
| DOC.4 | DocRot | code | ✅ PASS | STALE-DOC CHECK: every file:line reference in next-steps-handoff.md ground-truth section still points at a file that exists (paths not renamed out from under the doc) | `none` |
| DOC.5 | DocRot | code | ✅ PASS | STALE-DOC CHECK: AGENTS.md claims /api/usage and /api/runs EXIST — verify the routes are present (the doc moved them from 'missing' to 'EXISTS') | `none` |
| DOC.6 | DocRot | code | ✅ PASS | STALE-DOC CHECK: the prebuilt-image findings doc's final verdict is RESOLVED (composite works live), not the earlier 'NOT working yet'. The doc should carry the RESOLVED section as its last word. | `none` |

## Failures (deltas: claim vs actual)

_No failures._

## How to read this

- ✅ **PASS** = the claim is observable in the tree / in the tests.
- ❌ **FAIL** = the claim is broken or stale; the evidence block shows what we actually saw.
- ⏸ **SKIP** = the check needs the dev stack (or build was disabled); re-run with `--live` / drop `--no-build`.

Each FAIL here is a **delta** between what the handoff doc claims and what the code/tests actually do. Fix the claim, fix the code, or drop the claim — but mark it explicitly.
