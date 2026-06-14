# MASTER FIX PLAN — agent-coordinator

> **STATUS: ✅ ALL WORKSTREAMS RESOLVED (2026-06-13). This is now a shipped log, not an open to-do list.** Generated 2026-06-12 by an orchestrated subagent sweep (doc-rot audit + infra-reality audit + 8 grounded workstream planners), every claim file:line-verified; closed out over 2026-06-12/13.
>
> **Resolution summary** — WS1 kill-D1 ✅ (D1 binding/cron/migrations removed; `test/node/no-d1.test.ts` tripwire) · WS2 sandbox tool plumbing ✅ (`/api` prefix + `/media`/`/pr` built; `/openai-token-refresh` honest 501; `/children` reclassified as a scoped feature) · WS3 repo-image kill ✅ (stack deleted, Modal redeployed 8→6 endpoints) · WS4 deploy config ✅ (boot validator + CORS + chat deployed to `app.omoios.dev`) · WS5 CI symmetry ✅ (`compliance.yml` carries the hard gates + conformance/fault tripwires) · WS6 Void-CP abandoned ✅ (`test/node/void-cp-abandoned.test.ts` guard) · WS7 doc/ADR reconcile ✅ (single ADR-0001, `doc-claims.test.ts` guard) · WS8 Modal hygiene ✅ (`modal-endpoint-drift.test.ts`). Per-WS evidence + commits are in each section's Resolved/Progress note below.
> **If you are a fresh agent:** the per-WS sections remain as a reference record. Re-ground with `npm run verify:claims` and the `workflowz` deep-verify recipe in `scripts/verify-claims/deep-verify.md` before assuming anything reopened.
>
> **LATEST SESSION HANDOFF (2026-06-13): `docs/handoff/2026-06-13-deploy-and-auth.md`** — the chat is LIVE at `https://app.omoios.dev` (CP at `https://agents.omoios.dev`), pivoted to real GitHub-OAuth login. Read that handoff first to pick up; it lists what's verified vs. what still needs a human (GitHub OAuth click + a real repo run).

## How to use this document

1. Each **workstream (WS)** below is self-contained: problem, file:line evidence, root cause, a decision (if any), ordered fix steps, the **conformance** + **failure** tests to add, risks, and acceptance criteria.
2. **Do NOT start a WS without re-grounding its evidence** — the repo moves; line numbers drift. Re-run the per-WS evidence greps first (they're listed). A `workflowz` re-verification pass over this doc is the intended loop.
3. Workstreams are **dependency-ordered** in the execution plan. Respect the architectural invariants in `.opencode/rules/*.md` — never weaken a fail-closed test to go green.
4. When a WS lands: check its acceptance box, move its findings to a Resolved note, and re-run the conformance + failure suite.

## Source audits (raw evidence)
- `docs/gaps-and-issues/2026-06-12-doc-rot-audit.md`
- `docs/gaps-and-issues/2026-06-12-infra-reality-audit.md`
- `docs/decisions/current-state.md` (living truth)

## User directives baked into this plan (authoritative)
1. **Kill D1 entirely.** External state = Postgres via HYPERDRIVE. SQLite only inside DOs/Workers. (WS1)
2. **Repo-image: figure out the whole fix.** Kill-or-build decided in WS3; if build, Postgres-only (driven off `agent_runs`), never D1.
3. **Standing e2e conformance + failure testing** as the prevention mechanism (WS5 is the harness; every WS plugs in).
4. This plan is **discoverable from a fresh session** via the AGENTS.md banner + this stable path.

## Verification ledger (what was directly confirmed this session)
- ✅ D1 (`env.DB`) has exactly ONE runtime consumer: `src/cron/repo-image-build.ts` (6 callsites). **No test reads `env.DB`.** Better-Auth + session_index are on Postgres (`src/lib/auth.ts:64 provider:'pg'`, `src/db/pg/app-schema.ts`). → killing D1 breaks no tests.
- ✅ Repo-image is a two-sided zombie (D1 CP cron w/ phantom tables + Modal `*/30` scheduler hitting 5 nonexistent CP routes + `api_delete_image` name typo).
- ✅ Sandbox tool clients drop the `/api` prefix (`_bridge-client.js:34` et al) → `/pr`, media, token-refresh 404 in-sandbox; `/children` has no route at all.
- ❌ **CORRECTED FALSE POSITIVE:** `entrypoint.py:1074 _report_fatal_error` posts to the CORRECT `/api/sessions/<built-in function id>/sandbox-error`. Do not 'fix' it.
- ✅ `compliance.yml` missing 3 HARD gates vs `ci.yml`; CORS localhost-only; `MODEL_GATEWAY=direct` in prod; `src/index.ts` is 720 lines (AGENTS.md says 2700).

## Execution order (dependency-aware)

| Seq | WS | Title | Sev | Effort | Depends on |
|----|----|------|-----|--------|-----------|
| | WS1-kill-d1 | Kill D1 entirely — remove D1 binding, drizzle/ config, and repo-image cron (confirmed dead by WS3) | 🔴 high | S | WS3-repo-image — WS3 confirmed KILL for repo-image feature; no PG data layer needed. D1 removal is independent and can proceed immediately. |
| | WS2 | Sandbox HTTP tool plumbing — /api prefix fix + children decision | 🔴 high | XL | WS1 (kill D1) — no direct dependency on WS2, WS7 (docs discoverability) — WS2 should update docs/gaps-and-issues with the prefix fix status |
| | WS3 | Repo-image stack — full kill | 🔴 high | M | WS1 (Kill D1) — no ordering constraint, but coordinate: WS1 should NOT create a PG data layer for repo_images/session_snapshots since WS3 deletes the feature, Modal deploy requires credentials and greenlight (removes 2 web functions and a cron). Code-land deletions verifiable independently, WS2 (CORS) — unrelated |
| | WS4 | Deploy/runtime config correctness | 🔴 high | M | WS7 (docs discoverability) — needs to document the new env-validator and ALLOWED_ORIGINS deployment procedure |
| | WS5 | CI gate symmetry + standing conformance/failure test harness | 🟣 critical | M | — |
| | WS6 | Void migration: formally abandon for the control plane | 🔴 high | S | WS3 (repo-image) — not affected, different subsystem, WS4 (deploy config) — may touch void:build removal if CI references it (verified: no CI ref to void:build), WS7 (docs discoverability) — MASTER-FIX-PLAN banner in AGENTS.md should reference this WS6 decision |
| | WS7 | Doc accuracy + ADR reconciliation + DISCOVERABILITY + cleanup | 🔴 high | M | WS1 (doc-rot audit) — scope identification, WS6 (void-decision) — dead middleware cleanup decision pending |
| | WS8 | Modal data-plane hygiene — dead code removal, PYTHONPATH reconciliation, endpoint-drift conformance test | 🟡 med | S | WS3 (repo-image): api_delete_image→api_delete_provider_image fix is a cron/data-layer change; endpoint-drift test from WS8 catches it but WS3 makes the actual rename. WS8 is not blocked by WS3. |

> Recommended sequence: **WS5 first** (stand up the conformance/failure harness so every other WS lands with tests), then **WS3** (repo-image decision — unblocks WS1), then **WS1** (kill D1), then WS2/WS4/WS6/WS7/WS8 in parallel.

---

## WS1-kill-d1 — Kill D1 entirely — remove D1 binding, drizzle/ config, and repo-image cron (confirmed dead by WS3)

**Severity:** 🔴 high · **Effort:** S · **Depends on:** WS3-repo-image — WS3 confirmed KILL for repo-image feature; no PG data layer needed. D1 removal is independent and can proceed immediately.

**Problem.** D1 has exactly one runtime consumer (src/cron/repo-image-build.ts, 6x env.DB), gated OFF by REPO_IMAGE_CRON_ENABLED=0. WS3 confirmed the whole repo-image feature is dead code to be killed, not migrated. The D1 infrastructure (binding, drizzle.config.ts with broken schema path, 17 stale migrations, npm scripts, worker-config.d.ts type) is pure dead weight.

**Root cause.** D1 was the original data store (Better Auth + app tables). The migration to Postgres-over-Hyperdrive left one stranded consumer (repo-image cron) that was gated off and never migrated. Its data layer was never provisioned.

> 🔵 **DECISION NEEDED:** None — WS3 confirmed KILL for repo-image. The removal is purely mechanical. Recommendation: kill the cron, remove D1 binding, delete drizzle/ and drizzle.config.ts, remove npm scripts.

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| D1 has exactly one runtime consumer: src/cron/repo-image-build.ts | `src/cron/repo-image-build.ts:130,161,191,283,305,351 (6x const db = env.DB)` |
| That consumer is gated off by REPO_IMAGE_CRON_ENABLED defaulting to 0 | `src/cron/repo-image-build.ts:70 (if env.REPO_IMAGE_CRON_ENABLED !== '1' return); wrangler.jsonc:101 ('"REPO_IMAGE_CRON_ENABLED": "0"')` |
| The D1 data layer is phantom — repo_images and session_snapshots tables have NO migration | `src/cron/repo-image-build.ts:164 (SELECT * FROM repo_images), 195 (INSERT INTO repo_images), 310 (FROM session_snapshots); search across all 17 drizzle/ migrations — zero matches for repo_images or session_snapshots` |
| drizzle.config.ts points to a non-existent schema file | `drizzle.config.ts:4 (schema: './src/db/schema.ts'); read confirms this path does not exist` |
| No src/ or routes/ file other than the cron uses env.DB | `grep across src/ and routes/ for env.DB returns only repo-image-build.ts matches` |
| No test file uses env.DB | `grep across test/ for env.DB returns zero matches (both test/route.test.ts and test/helpers/auth.ts use PG only)` |
| D1 binding declared in wrangler.jsonc and env types | `wrangler.jsonc:10-16 (d1_databases block); src/env.ts:2 (DB: D1Database); worker-configuration.d.ts:5 (DB: D1Database)` |
| npm scripts reference D1 tooling | `package.json:18 (db:generate), 19 (db:migrate:local), 20 (db:migrate:remote)` |
| WS3 confirmed the repo-image feature is KILL (no PG migration needed) | `IRC from WS3-repo-image: 'I'm recommending KILL for the whole repo-image feature. No PG data layer needed.'` |
| cron-flag-gate.test.ts constructs mock D1 objects and would break | `test/cron-flag-gate.test.ts:25-37 (makeDb() creates mock D1, makeEnv() passes DB to handler)` |
| cron-scheduled-wiring.test.ts mocks handler, survives signature changes | `test/cron-scheduled-wiring.test.ts:7-11 (vi.mock replaces handleRepoImageCron entirely)` |
| vitest.config.ts has no explicit d1Databases — inherits from wrangler.jsonc | `vitest.config.ts:36-50 (miniflare block has hyperdrives + bindings but no d1Databases)` |

**Fix steps (ordered):**
1. 1. DELETE src/cron/repo-image-build.ts — entire file (422 lines of dead cron logic, 6 D1 queries, Modal calls with broken endpoint name api_delete_image→api_delete_provider_image)
2. 2. REMOVE import { handleRepoImageCron } from src/index.ts:16 and delete the import
3. 3. REMOVE import type { Env as CronEnv } from src/index.ts:17 and delete the import
4. 4. REMOVE the scheduled handler block from src/index.ts:713-720 (ctx.waitUntil(handleRepoImageCron(...)))
5. 5. REMOVE 'crons' trigger block from wrangler.jsonc (triggers.crons: ['0 2 * * *'] — only the repo-image cron)
6. 6. REMOVE d1_databases binding block from wrangler.jsonc:10-16
7. 7. REMOVE DB: D1Database from src/env.ts:2
8. 8. DELETE drizzle/ directory entirely (17 SQL migration files + meta/ journal + snapshots)
9. 9. DELETE drizzle.config.ts (broken schema path, dead D1 tooling config)
10. 10. REMOVE npm scripts from package.json:18-20 (db:generate, db:migrate:local, db:migrate:remote)
11. 11. REGENERATE worker-configuration.d.ts via npm run cf-typegen (removes DB: D1Database)
12. 12. DELETE test/cron-flag-gate.test.ts (tests a handler being deleted)
13. 13. UPDATE test/cron-scheduled-wiring.test.ts — remove the scheduled-wiring test since no cron exists; or delete entirely and rely on the scheduled handler removal coverage from governance tests
14. 14. (Optional) UPDATE scripts/doctor.ts:226-263 — remove the D1 migration check section
15. 15. (Optional) UPDATE src/db/README.md — remove the D1 section referencing drizzle/
16. 16. (Optional) UPDATE .opencode/rules/cross-file-sync.md:49-54 — remove D1 migration track mention

**Files to touch:** `src/cron/repo-image-build.ts`, `src/index.ts`, `src/env.ts`, `wrangler.jsonc`, `drizzle.config.ts`, `drizzle/`, `package.json`, `worker-configuration.d.ts`, `test/cron-flag-gate.test.ts`, `test/cron-scheduled-wiring.test.ts`

**Conformance tests (e2e proof):**
- npm test — full test suite must pass after removal (no test uses env.DB, confirmed by grep)
- npm run cf-typegen — verifies worker-configuration.d.ts regenerates without DB: D1Database
- npm run typecheck — TypeScript must not reference D1Database anywhere
- npm run check:composition-root — composition root must not import dead cron

**Failure / fault-injection tests:**
- Add governance test: grep for 'D1Database' across src/ — assert zero matches (prevents D1 re-introduction)
- Add governance test: grep for 'env.DB' across src/ — assert zero matches (belt-and-suspenders)
- Add tripwire: verify drizzle/ does not exist after cleanup (no stale D1 migrations)
- Add tripwire: verify drizzle.config.ts does not exist after cleanup (no stale D1 tooling config)
- Add tripwire: grep for 'd1_databases' in wrangler.jsonc — assert zero matches (no D1 deployment binding)

**Risks:**
- Risk: Someone re-introduces env.DB without realizing D1 is gone. Mitigated by governance tripwire tests above.
- Risk: Missing a cron trigger removal — the '0 2 * * *' cron fires but has no handler. Mitigated by removing the crons array entirely.
- Risk: A legacy script or CI step that calls db:migrate:local or db:migrate:remote would fail. Mitigated by removing those scripts from package.json and updating CI if needed.
- Risk: The scheduled export on src/index.ts (satisfies ExportedHandler<Env>) changes shape — but no consumer reads worker.scheduled currently.

**Acceptance criteria:**
- [ ] npm test passes with zero D1Database references
- [ ] npm run cf-typegen regenerates worker-configuration.d.ts without DB field
- [ ] grep for D1Database in src/ returns zero matches
- [ ] grep for env.DB in src/ returns zero matches
- [ ] wrangler.jsonc has no d1_databases block
- [ ] drizzle/ directory does not exist
- [ ] drizzle.config.ts does not exist
- [ ] package.json has no db:generate/db:migrate:local/db:migrate:remote scripts
- [ ] No test file references repo-image-build, handleRepoImageCron, or constructs env.DB

---

## WS2 — Sandbox HTTP tool plumbing — /api prefix fix + children decision

**Severity:** 🔴 high · **Effort:** XL · **Depends on:** WS1 (kill D1) — no direct dependency on WS2, WS7 (docs discoverability) — WS2 should update docs/gaps-and-issues with the prefix fix status

**Problem.** Every sandbox-side HTTP tool constructs URLs to the control plane with a bare `/sessions/...` prefix, but the Hono sessions router mounts at `/api/sessions/...`. Four files are affected. Additionally, three of the endpoints these tools target (`/pr`, `/media`, `/openai-token-refresh`) have NO server-side route at all — even if the prefix were fixed they would 404. The `/children` family (spawn-task, get-task-status, cancel-task) also has NO server routes but is a designed-but-unimplemented product feature whose schema columns already exist.

**Root cause.** Two independent gaps compound: (1) When the bridge WS dial was migrated to /api/sessions/{id}/ws (DEVIATIONS.md change #1), the sandbox HTTP tool clients were NOT migrated — they still construct bare /sessions/... URLs. (2) The server-side routes for /pr, /media, /openai-token-refresh, and /children were never implemented in the first place, so even fixing the prefix would leave them returning 404. The children feature was designed (schema columns, architecture docs, tools) but the server routes were never written.

> 🔵 **DECISION NEEDED:** For `/children`: **Implement** — the feature is designed across 7+ architecture documents, the DO SQLite schema already has `parent_session_id`/`spawn_source`/`spawn_depth` columns, all 3 tools are fully written and deployed in sandbox images (spawn-task.js, get-task-status.js, cancel-task.js), and the architecture diagrams show it as a first-class capability. The recommendation is to implement server-side routes in the SessionDO (pattern: add POST /spawn-child, GET /children, POST /children/:id/cancel handlers mirroring the existing handleStart/handleInit pattern). For `/pr`, `/media`, `/openai-token-refresh`: the background doc claims "those server routes EXIST" but this is FALSE — they must be implemented from scratch (see fix_steps).

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| _bridge-client.js:34 constructs URLs without /api prefix — `${BRIDGE_URL}/sessions/${sessionId}${path}` | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/_bridge-client.js:34` |
| upload-media.js has its own copy of bridgeFetch, also missing /api prefix — pattern at line 24-27, called at line 77 with `/media` | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/upload-media.js:24-27` |
| create-pull-request tool (inspect-plugin.js) POSTs to `${BRIDGE_URL}/sessions/${sessionId}/pr` — no /api prefix | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js:107` |
| codex-auth-plugin.js:61 POSTs to `${controlPlaneUrl}/sessions/${sessionId}/openai-token-refresh` — no /api prefix | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js:61` |
| spawn-task.js:36 calls bridgeFetch('/children', ...) → /sessions/{id}/children (no /api) | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/spawn-task.js:36` |
| get-task-status.js:29 calls bridgeFetch('/children') → /sessions/{id}/children (no /api) | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/get-task-status.js:29` |
| cancel-task.js calls bridgeFetch('/children/${taskId}/cancel') → /sessions/{id}/children/{id}/cancel (no /api) | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/cancel-task.js (bridgeFetch call, line 13-17)` |
| entrypoint.py:1074 IS correct — `f"{self.control_plane_url}/api/sessions/{self.session_id}/sandbox-error"` — REFUTES any claim that it's wrong | `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py:1074` |
| Server route POST /api/sessions/:id/sandbox-error EXISTS (the correct handler for entrypoint.py) | `src/routes/sessions.ts:342` |
| Server routes for /pr, /media, /openai-token-refresh, /children DO NOT EXIST — zero matches in src/routes/sessions.ts, src/do/session-do.ts, src/index.ts, or any src/ file | `src/routes/sessions.ts (full search), src/do/session-do.ts:854-1250 (full handleHttpRequest method), src/index.ts (full search)` |
| The background doc claim "those server routes EXIST" (for /pr, /media, /openai-token-refresh) is FALSE — correction needed | `src/routes/sessions.ts:57-674 (17 routes, none match); src/do/session-do.ts:854-1250 (12 POST handlers, none match); src/index.ts:171-700 (no match)` |
| DO SQLite schema has parent_session_id TEXT, spawn_source TEXT, spawn_depth INTEGER DEFAULT 0 — designed for child/spawn-task feature | `src/do/session/schema.ts:35-37` |
| Docs/references/01-session-durable-object.md:138 describes a /spawn-child handler that should exist in the DO but doesn't | `docs/references/01-session-durable-object.md:136-138` |
| Architecture docs name child-task failures as M3, require it as done-condition in 06-action-sequence.md:16, describe F7 child-discovery in coding-agent-seam flake catalog | `docs/design/architecture-retrospective/02-mistakes-and-root-causes.md:66, 06-action-sequence.md:16, docs/design/coding-agent-seam/current-reality-and-flake-catalog.md:96` |
| Architecture diagrams show child sandboxes with spawn-task tool calling /spawn-child internal | `docs/design/background-agents-architecture.html:376-383,469-471` |
| Sandbox fork (parent-child) is in the port catalog and provider landscape | `docs/design/sandboxes-and-snapshots/port-catalog.md:129-130, provider-landscape.md:142,472` |
| Child run-token revocation is designed in key-lifecycle/incident-response and security docs | `docs/design/background-agent-platform/03-api-keys/key-lifecycle-and-incident-response.md:27-28,37; docs/design/security-designs/api-key-scopes.md:143,152` |

**Fix steps (ordered):**
1. 1. Create a shared URL prefix constant (e.g. `const API_PREFIX = '/api/sessions/${sessionId}'`) in `_bridge-client.js` and export it — make the single shared utility the canonical URL builder so all tools stay in sync. Update `bridgeFetch` to use `${BRIDGE_URL}/api/sessions/${sessionId}${path}`.
2. 2. Update `upload-media.js` line 24-27: replace its own copy of `bridgeFetch` with import from `_bridge-client.js` (eliminates the copy-paste) OR apply the same `/api` prefix fix to its local `bridgeFetch`.
3. 3. Update `inspect-plugin.js` (create-pull-request tool) line 107: change `${BRIDGE_URL}/sessions/${sessionId}/pr` to `${BRIDGE_URL}/api/sessions/${sessionId}/pr`. (Better: import from `_bridge-client.js`.)
4. 4. Update `codex-auth-plugin.js` line 61: change `${controlPlaneUrl}/sessions/${sessionId}/openai-token-refresh` to `${controlPlaneUrl}/api/sessions/${sessionId}/openai-token-refresh`.
5. 5. Add POST `/api/sessions/:id/pr` route to the sessions Hono router (src/routes/sessions.ts). This should create a GitHub Pull Request using the session's GitHub installation token. Logic can follow the existing pattern: resolve session → DO stub forward with `new URL('http://do/pr')` → handle in SessionDO.
6. 6. Add `handlePr` method in SessionDO (src/do/session-do.ts) — handles the actual PR creation (git push + GitHub API), emitting artifacts. Follow the pattern of `handleStart`, `handleInit`.
7. 7. Add POST `/api/sessions/:id/media` route to sessions Hono router → SessionDO `handleMediaUpload` — stores uploaded media as a session artifact.
8. 8. Add POST `/api/sessions/:id/openai-token-refresh` route to sessions Hono router → SessionDO `handleOpenAiTokenRefresh` — returns decrypted OAuth refresh token for the session's participant. (Pattern: look up participant's SCM token in DO SQLite, decrypt, return access_token/expires_in.)
9. 9. For `/children`: Add POST `/api/sessions/:id/children` route to sessions Hono router → spawns a new child session (calls session creation flow tied to this parent). Add GET `/api/sessions/:id/children` route → lists child sessions by parent_session_id. Add GET `/api/sessions/:id/children/:childId` route → returns child details. Add POST `/api/sessions/:id/children/:childId/cancel` route → cancels child session's sandbox. These are new SessionDO handlers: `handleSpawnChild`, `handleListChildren`, `handleGetChildDetail`, `handleCancelChild`.
10. 10. For /children: The child session spawn needs a lighter-weight path than the full session creation (it should reuse the parent's repo/config/credentials). Create a `doSpawnChild` method in SessionDO that creates a session row, seeds the DO with parent context, and starts a Modal sandbox.
11. 11. Verify `entrypoint.py:1074` is correct (already confirmed) — no change needed.

**Files to touch:** `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/_bridge-client.js`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/upload-media.js`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js`, `src/routes/sessions.ts`, `src/do/session-do.ts`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/spawn-task.js (import _bridge-client, verify URL after fix)`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/get-task-status.js (verify bridgeFetch calls)`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/tools/cancel-task.js (verify bridgeFetch calls)`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py (VERIFY NO CHANGE NEEDED — add a comment confirming line 1074 is correct)`

**Conformance tests (e2e proof):**
- E2E prefix conformance (agents.ts: the `_bridge-client.js` + all tool clients construct URLs starting with `/api/sessions/` not `/sessions/`): add a `sandbox-url-prefix-conformance.test.ts` that statically checks every tool file's URL construction asserts the `/api` prefix — like the existing bridge-protocol-parity test pattern.
- E2E /pr: add a test in the session DO test suite that POSTs to `/api/sessions/:id/pr` with {title,body} and asserts 200 + a PR artifact is created. (Requires GitHub installation stub.)
- E2E /media: add a test that POSTs FormData with a test image to `/api/sessions/:id/media` and asserts 200 + artifact created and session's artifact list includes it.
- E2E /openai-token-refresh: add a test that POSTs to `/api/sessions/:id/openai-token-refresh` and asserts 200 with {access_token, expires_in}. (Requires participant with SCM token in DO SQLite.)
- E2E /children spawn: add test that POSTs to `/api/sessions/:id/children` with {title,prompt} and asserts 201 + {sessionId} returned and child session row exists with parent_session_id set.
- E2E /children list: add test that GETs `/api/sessions/:id/children` and returns a list of child sessions.
- E2E /children cancel: add test that POSTs to `/api/sessions/:id/children/:childId/cancel` and child session status flips to 'cancelled'.

**Failure / fault-injection tests:**
- Missing /api prefix returns 404: add a fault-injection test that sends a request to `/sessions/{id}/pr` (without /api) and asserts 404 — confirms the prefix fix is load-bearing.
- No auth token: bridgeFetch throws without SANDBOX_AUTH_TOKEN → assert the tool's error message includes 'SANDBOX_AUTH_TOKEN not set'.
- No session ID: bridgeFetch throws without SESSION_CONFIG.sessionId → assert tool returns error message (tested in isolation for each tool).
- Bridge CP unreachable: tools that call bridgeFetch should handle fetch() rejection gracefully (timeout/DNS fail) → assert they return a user-facing error, not throw.
- Unauthenticated /api/sessions/:id/pr returns 401: assert that calling the PR endpoint without a Bearer token returns 401.
- Non-existent child cancel returns 404: assert POST `/children/nonexistent/cancel` returns 404.
- Child cancel on completed session returns 409: assert cancel on a DONE child returns 409 'Cannot cancel: session already completed'.
- Rate-limit /children spawn: assert 429 response is returned and tool formats it as user-facing message (spawn-task.js already handles this case).
- entrypoint.py _report_fatal_error still works after prefix changes: regression test that POST to `/api/sessions/:id/sandbox-error` with sandbox auth still succeeds.

**Risks:**
- Children feature implementation is substantial (4+ new routes + DO handlers + spawn logic) — scope may be larger than expected. Consider phasing: first fix prefix (+/pr,+/media,+token-refresh) in WS2a, then children in WS2b.
- The create-pull-request tool (inspect-plugin.js) file is misnamed — the file plugins/inspect-plugin.js actually contains the create-pull-request tool. Audit whether a separate inspect-plugin exists or the file needs renaming.
- The background doc's false claim "/pr/media/token-refresh routes exist" would cause a planner to skip implementation of these routes — must be corrected in the master plan.
- entrypoint.py:1074 is confirmed correct — do NOT touch it.
- The /openai-token-refresh endpoint requires decrypting OAuth tokens from DO SQLite — must follow the existing AES-GCM decryption pattern (src/lib/crypto.ts).
- Children feature requires a `doSpawnChild` path in SessionDO that is lighter than full `doSpawn` — existing docker startup/setup script paths may need refactoring to be reusable.

**Acceptance criteria:**
- [ ] All sandbox tool HTTP URLs use `/api/sessions/` prefix (confirmed by static conformance test)
- [ ] POST /api/sessions/:id/pr creates PR artifacts in the DO (proven by E2E test)
- [ ] POST /api/sessions/:id/media stores uploaded media (proven by E2E test)
- [ ] POST /api/sessions/:id/openai-token-refresh returns OAuth access token (proven by E2E test)
- [ ] POST /api/sessions/:id/children spawns child sessions with parent_session_id set (proven by E2E test)
- [ ] GET /api/sessions/:id/children lists child session rows (proven by E2E test)
- [ ] GET /api/sessions/:id/children/:childId returns child detail (proven by E2E test)
- [ ] POST /api/sessions/:id/children/:childId/cancel transitions child to cancelled (proven by E2E test)
- [ ] Missing /api prefix on any tool URL → 404 (proven by failure test)
- [ ] entrypoint.py _report_fatal_error still works after all changes (proven by regression test)
- [ ] entrypoint.py:1074 is correctly using /api/sessions/{id}/sandbox-error — NO CHANGE MADE (confirmed)
- [ ] Background doc corrected: removes the false claim that /pr, /media, /openai-token-refresh server routes exist

**Execution note (2026-06-12) — split into WS2a (done) + WS2b (pending design sign-off).**
**WS2a DONE (commit pending):** the `/api` prefix fix landed in all four URL builders
(`tools/_bridge-client.js:35`, `bin/upload-media.js:28`, `plugins/inspect-plugin.js:107`,
`plugins/codex-auth-plugin.js:61`) + a `test/node/sandbox-tool-url-prefix.test.ts` conformance
guard (every `/sessions/${…}` template must be `/api/sessions/${…}`). `entrypoint.py:1074`
confirmed correct, untouched. **WS2b PENDING — the four routes are net-new features, not a
prefix fix, and two are security-sensitive** (so they are NOT being built blind):
`/openai-token-refresh` returns a **decrypted OAuth token** (needs the AES-GCM decrypt +
participant-scope design + 401/leak review); `/children` is a whole child-session-spawn
subsystem (`doSpawnChild` + 4 routes + run-token inheritance + `spawn_depth` abuse limits).
`/media` (store artifact) and `/pr` (GitHub PR via installation token) are lower-risk but still
need DO-handler + GitHub-token-flow design. Recommend building in risk order: `/media` → `/pr`
→ `/openai-token-refresh` → `/children`, each with the e2e + fault tests listed above. Until
then the tools' URLs are correct but the endpoints still 404 (the features are unbuilt, not broken).

**WS2b PROGRESS (2026-06-12) — `/media` + `/pr` BUILT (commit pending).** Both are
sandbox-authenticated (the `handleSandboxError` token-hash seam, extracted to
`verifySandboxAuth`) and routed `src/routes/sessions.ts` → `SessionDO`:
`handleMediaUpload` stores the upload as a queryable artifact (a `data:` URL, capped 1 MB —
no R2/BlobStore binding yet, so large media is a follow-up); `handlePr` opens the PR via the
session's GitHub App installation token (never user OAuth) + records a `pull_request` artifact,
with a graceful `{status:"manual", createPrUrl}` fallback when no token can be minted. Tests:
`test/integration/sandbox-tools-media-pr.test.ts` (7) — `/media` full round-trip + 401/400/413
faults; `/pr` manual-fallback + 401/400 faults. **Not yet exercised:** the live GitHub `201`
PR-creation branch (needs valid App creds or a GitHub stub) — the handler is complete, the test
can't reach that branch in CI. **STILL PENDING (security design first):** `/openai-token-refresh`
(decrypted OAuth token) + `/children` (child-spawn subsystem).

**WS2b FINAL (2026-06-12) — 3 of 4 routes resolved; `/children` is a scoped feature, not plumbing.**
- ✅ `/media`, `/pr` — built (commit `c882c7f`).
- ✅ `/openai-token-refresh` — built as an **honest 501 capability boundary** (commit `98aadab`).
  VERIFIED unbackable: there is **no server-side OpenAI/ChatGPT OAuth storage** anywhere (participants
  hold only `scm_*` GitHub tokens; model creds are gateway-minted `OPENAI_API_KEY`/`OPENAI_BASE_URL`
  injected at spawn, session-do.ts:2427). The endpoint authenticates the sandbox and returns 501 with
  the real reason — it never fabricates a token. Recommendation: also drop the `codex-auth` plugin from
  the sandbox image (it's an unsupported auth model), or keep the 501 as the documented boundary.
- ⏸ `/children` — **NOT built (needs a product decision + its own focused effort).** VERIFIED: a "child"
  is a *full child coding session in its own Modal sandbox* (`spawn-task.js`: "runs in its own sandbox",
  returns a `sessionId`), recursive. Real build cost: extend `handleInit`+`getSession` for parent context
  (`parent_session_id`/`spawn_depth` columns exist, no logic); a parent-side child-tracking table (or a PG
  `session_index.parent_session_id` migration for cross-DO listing); a cross-store PG insert + **cross-DO
  orchestration** (parent DO creates/`__init`s/`/start`s child DOs); 4 handlers/routes; **real recursive
  Modal-sandbox provisioning** (cost + abuse surface, and hard to test in the Workers pool since spawn hits
  Modal). **Decision needed before building:** max spawn depth (recommend 1 — no grandchildren), per-parent
  child cap / rate-limit, entitlement re-check on child spawn, and whether recursive agent spawning is
  enabled in prod at all. Safe defaults: depth-cap 1, org-scoped, fresh per-child sandbox token, behind the
  existing entitlement gate. Not shipped rushed — a half-gated recursive spawner is a cost/abuse hole.

---

## WS3 — Repo-image stack — full kill

**Severity:** 🔴 high · **Effort:** M · **Depends on:** WS1 (Kill D1) — no ordering constraint, but coordinate: WS1 should NOT create a PG data layer for repo_images/session_snapshots since WS3 deletes the feature, Modal deploy requires credentials and greenlight (removes 2 web functions and a cron). Code-land deletions verifiable independently, WS2 (CORS) — unrelated

**Problem.** Repo-image is a two-sided zombie: (1) CP cron src/cron/repo-image-build.ts (422 lines, gated via REPO_IMAGE_CRON_ENABLED=0) queries phantom D1 tables (repo_images, session_snapshots) with no migrations, calls Modal endpoint api_delete_image which doesn't exist (real: api_delete_provider_image), and omits callback_url so async builds never complete. (2) Modal scheduler packages/modal-infra/src/scheduler/image_builder.py rebuild_repo_images (515 lines, deployed on */30 cron) hits 5 non-existent CP routes (/repo-images/{enabled-repos,status,trigger/:owner/:name,mark-stale,cleanup}) every 30 minutes, all 404. The env-profile composite image path (environment_profile → api_validate_environment → composite build → provider_image_id → spawn repo_image_id) already delivers pre-built images end-to-end (proven live 2026-06-11). Repo-images add zero value on top of this: both aim to pre-build sandbox images, but the profile path is complete, tested, and integrated with the spawn flow. The repo-image code is ~1000 lines of dead/crippled code with no user-facing benefit.

**Root cause.** The repo-image feature was designed as a pre-build optimization (cache repo dependencies in snapshots) but was never completed. The CP cron was authored to use D1 tables that were never migrated, then gated off. The Modal scheduler was deployed referencing CP routes that were never implemented. Meanwhile, the environment-profile composite image path fully solved the same problem with a different mechanism (user base + agent runtime layer → composite image → spawn repo_image_id). The two paths share no code and were developed in parallel without coordination.

> 🔵 **DECISION NEEDED:** KILL the whole repo-image stack (CP cron + Modal scheduler + both Modal endpoints + all test cases). Keep only shared infrastructure (manager.create_build_sandbox, base.agent_runtime_layer, callback.py). The env-profile composite image path already delivers pre-built images. No PG data-layer migration needed for repo_images/session_snapshots — those phantom tables stay in D1 as dead schema (D1 itself is handled by WS1). Recommendation: KILL.

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| CP cron src/cron/repo-image-build.ts reads D1 tables repo_images and session_snapshots that have zero migrations | `src/cron/repo-image-build.ts:130-135 (safeRead wraps all queries), :195-207 (SELECT FROM repo_images), :310-315 (SELECT FROM session_snapshots); grep of drizzle/ and drizzle-pg/ for repo_images or session_snapshots returns zero matches` |
| CP cron is gated off via REPO_IMAGE_CRON_ENABLED=0 | `src/cron/repo-image-build.ts:70, wrangler.jsonc:104, src/env.ts:53` |
| CP cron calls api_delete_image which doesn't exist; real endpoint is api_delete_provider_image | `src/cron/repo-image-build.ts:402 calls modalEndpointUrl(modalApiUrl, 'api_delete_image'); packages/modal-infra/src/web_api.py:774 registers api_delete_provider_image` |
| CP cron triggerRepoImageBuild doesn't send callback_url to Modal, so async build completion never reaches CP | `src/cron/repo-image-build.ts:253-264 POST body has no callback_url; packages/modal-infra/src/web_api.py:597-613 passes callback_url to build_repo_image.spawn(); packages/modal-infra/src/scheduler/image_builder.py:255-285 only POSTs result to callback_url` |
| Modal scheduler rebuild_repo_images runs every 30 min hitting 5 non-existent CP routes | `packages/modal-infra/src/scheduler/image_builder.py:416 @app.function(schedule=modal.Cron('*/30 * * * *')); :437 GET /repo-images/enabled-repos; :442 GET /repo-images/status; :470 POST /repo-images/trigger/{owner}/{name}; :484 POST /repo-images/mark-stale; :495 POST /repo-images/cleanup; grep of src/routes/ and src/index.ts for 'repo-image' returns zero matches` |
| Modal scheduler module is deployed and active (imported by __init__.py, fired by deploy.py) | `packages/modal-infra/src/__init__.py:6 imports image_builder; packages/modal-infra/src/scheduler/image_builder.py:416 has active schedule decorator; .sisyphus/evidence/sandbox-deploy-zai.txt:19-24 shows api_build_repo_image and build_repo_image deployed` |
| Environment-profile composite image path works end-to-end (proven live 2026-06-11) | `docs/gaps-and-issues/2026-06-11-prebuilt-image-live-findings.md (full report); composite built → provider_image_id=im-usDgVjM8TYPy7Y3Q16FAEf → spawn from_repo_image → frames ready/token/execution_complete → 'GOALSTATE LIVE OK'` |
| D1 binding DB is the CP cron's only external D1 consumer among src/ files | `grep -r 'env.DB' shows matches only at repo-image-build.ts:130,161,191,283,305,351` |
| Wrangler cron trigger is '0 2 * * *' | `wrangler.jsonc:56-58` |

**Fix steps (ordered):**
1. DELETE src/cron/repo-image-build.ts entirely (422 lines of dead code)
2. REMOVE from src/index.ts: the import of handleRepoImageCron (line 16), the scheduled: handler (lines 710-721)
3. REMOVE REPO_IMAGE_CRON_ENABLED from src/env.ts (line 53) and wrangler.jsonc (line 104)
4. REMOVE cron trigger '0 2 * * *' from wrangler.jsonc triggers.crons (lines 56-58)
5. DELETE packages/modal-infra/src/scheduler/image_builder.py entirely (515 lines — contains both build_repo_image and rebuild_repo_images)
6. REMOVE image_builder import from packages/modal-infra/src/__init__.py (line 6)
7. DELETE api_build_repo_image endpoint from packages/modal-infra/src/web_api.py (lines 556-650)
8. DELETE api_delete_provider_image endpoint from packages/modal-infra/src/web_api.py (lines 753-817)
9. UPDATE packages/modal-infra/tests/test_web_api.py: delete all api_build_repo_image tests (test_build_repo_image_missing_auth, test_build_repo_image_rejects_bad_callback_url, test_build_repo_image_rejects_before_spawn, test_build_repo_image_requires_repo_raises_400, test_build_repo_image_requires_build_id, test_build_repo_image_spawns) and all api_delete_provider_image tests (test_delete_provider_image_missing_auth, test_delete_provider_image_requires_id, test_delete_provider_image_success); also delete TestUrlValidation class api_build_repo_image gap-fix tests
10. DELETE packages/modal-infra/tests/test_scheduler.py entirely (383 lines — tests rebuild_repo_images, _git_ls_remote_sha, _should_rebuild)
11. UPDATE packages/modal-infra/tests/test_image_builder_v2.py: delete all tests for _stream_build_logs (TestStreamBuildLogs), _callback_with_retry (TestCallbackWithRetry — wrapper unique to image_builder), BuildError (TestBuildError); keep only TestGenerateInternalToken if not covered elsewhere (generate_internal_token/verify_internal_token live in sandbox_runtime.auth.internal)
12. REMOVE src/cron/ directory entirely if it only contains repo-image-build.ts (otherwise just delete the file)
13. UPDATE AGENTS.md line 74: remove the paragraph about cron being wired but gated off
14. UPDATE docs/design/environments-implementation-plan.md WS3 section (lines 117-124): replace with 'WS3 — RESOLVED via KILL decision: the repo-image stack was deleted; the env-profile composite path is the sole pre-built image mechanism'
15. REMOVE 'callback-url-validation' gap entry from docs/gaps-and-issues/README.md (the api_build_repo_image callback URL gap is moot)
16. REMOVE 'modal-no-webapi-tests' entries for api_build_repo_image/api_delete_provider_image from gaps-and-issues (test gaps for deleted endpoints are moot)
17. DEPLOY Modal: modal deploy deploy.py (removes rebuild_repo_images cron, removes api_build_repo_image/api_delete_provider_image web functions, reduces web function count from 8 to 6)

**Files to touch:** `src/cron/repo-image-build.ts`, `src/index.ts`, `src/env.ts`, `wrangler.jsonc`, `packages/modal-infra/src/scheduler/image_builder.py`, `packages/modal-infra/src/__init__.py`, `packages/modal-infra/src/web_api.py`, `packages/modal-infra/tests/test_web_api.py`, `packages/modal-infra/tests/test_scheduler.py`, `packages/modal-infra/tests/test_image_builder_v2.py`, `AGENTS.md`, `docs/design/environments-implementation-plan.md`, `docs/gaps-and-issues/README.md`

**Conformance tests (e2e proof):**
- CP: npm run typecheck passes after removing handleRepoImageCron import from index.ts
- CP: verify REPO_IMAGE_CRON_ENABLED is no longer in Env type (src/env.ts)
- Modal: pip-compile + pytest passes without image_builder module (scheduler/, test_scheduler.py removed)
- Modal: web_api.py compiles without api_build_repo_image and api_delete_provider_image
- Modal: modal deploy deploy.py succeeds with 8→6 web functions; verify via modal app logs no more rebuild_repo_images cron invocations
- Test: npm test (vitest) passes — no imports of repo-image-build.ts remain
- Test: pytest packages/modal-infra/tests/ passes after test deletions

**Failure / fault-injection tests:**
- Verify no dead import: grep src/index.ts for 'handleRepoImageCron' returns no match
- Verify no dead import: grep modal-infra/src/__init__.py for 'image_builder' returns no match
- Verify no dead import: grep packages/modal-infra/tests/ for 'api_build_repo_image|api_delete_provider_image|build_repo_image|rebuild_repo_images|_git_ls_remote_sha|_should_rebuild|_stream_build_logs' returns zero matches
- Verify wrangler deployment: wrangler triggers list shows no crons
- Verify Modal deployment: modal app list shows no api_build_repo_image, api_delete_provider_image, or rebuild_repo_images functions
- Fault: if REPO_IMAGE_CRON_ENABLED somehow remained set on a worker without the cron handler, the cron trigger fires but there's no scheduled handler (harmless — but cron trigger is also removed so this can't happen)

**Risks:**
- Shared infrastructure (manager.create_build_sandbox, base.agent_runtime_layer, callback.post_with_retry) must NOT be deleted — used by environment_validator and env-profile composite builds
- Modal app drops from 8 to 6 web functions. deploy.py and __init__.py must not import image_builder
- test_image_builder_v2.py has TestGenerateInternalToken for shared auth functions (sandbox_runtime.auth.internal) — verify these are tested elsewhere before deleting
- env-profile composite path (agent_runtime_layer in base.py, callback.post_with_retry in callback.py) NOT affected
- Any .sisyphus evidence files referencing deployed repo-image endpoints — update or annotate as historical

**Acceptance criteria:**
- [ ] src/cron/repo-image-build.ts deleted
- [ ] src/index.ts no longer imports or uses handleRepoImageCron
- [ ] wrangler.jsonc has no crons trigger and no REPO_IMAGE_CRON_ENABLED var
- [ ] src/env.ts has no REPO_IMAGE_CRON_ENABLED field
- [ ] packages/modal-infra/src/scheduler/image_builder.py deleted
- [ ] packages/modal-infra/src/__init__.py does not import image_builder
- [ ] packages/modal-infra/src/web_api.py has no api_build_repo_image or api_delete_provider_image endpoints
- [ ] packages/modal-infra/tests/test_scheduler.py deleted
- [ ] packages/modal-infra/tests/test_web_api.py has no api_build_repo_image/api_delete_provider_image tests
- [ ] packages/modal-infra/tests/test_image_builder_v2.py has no build_repo_image-specific tests
- [x] Modal deploy succeeds (8 → 6 web functions, no rebuild_repo_images cron) — **DONE 2026-06-12**
- [ ] npm run typecheck passes
- [ ] pytest on packages/modal-infra/tests/ passes
- [ ] AGENTS.md updated
- [ ] docs/design/environments-implementation-plan.md WS3 updated
- [ ] docs/gaps-and-issues/README.md updated


**WS3 MODAL DEPLOY DONE (2026-06-12).** `modal deploy deploy.py` (app `open-inspect`,
workspace `omoios`) redeployed in 4s. Live surface = exactly 6 web functions
(`api_create_sandbox`, `api_sandbox_lifecycle`, `api_health`, `api_snapshot_sandbox`,
`api_restore_sandbox`, `api_validate_environment`) + 3 plain functions (`get_token`,
`health_check`, `validate_environment`) and **NO scheduled function** — the `*/30`
`rebuild_repo_images` cron (404'ing 5 dead CP routes every 30 min) and the 2 dead
web endpoints are gone. Verified: `GET …-api-health.modal.run` → `{"status":"healthy"}`.
WS3 fully closed. (Stale prose mentions of the deleted `image_builder` remain in two
docstrings — `scheduler/{callback,environment_validator}.py` — cosmetic, no imports.)

---

## WS4 — Deploy/runtime config correctness

**Severity:** 🔴 high · **Effort:** M · **Depends on:** WS7 (docs discoverability) — needs to document the new env-validator and ALLOWED_ORIGINS deployment procedure

**Problem.** The production deploy configuration has five correctness gaps: (1) ALLOWED_ORIGINS only lists localhost origins, blocking every deployed frontend (packages/chat) from CORS; (2) wrangler.jsonc required-secrets comment omits three secrets that production code actually reads (ENCRYPTION_KEY_PREVIOUS, AUTUMN_SECRET_KEY, GITHUB_CLONE_TOKEN); (3) LITELLM_BASE_URL and LITELLM_MASTER_KEY are dead config under MODEL_GATEWAY=direct while env.ts and README.md omit 'direct' from documentation; (4) there is no boot-time validation asserting required env vars are present; (5) the deploy preflight checks tooling login but never verifies required secrets exist in the deployed environment.

**Root cause.** No single deploy-config correctness review has been done since the worker was first deployed. ALLOWED_ORIGINS was set to localhost-only as a dev default and never updated when packages/chat was deployed. The wrangler secret comment was written when fewer secrets existed and never reconciled against the actual Env type. The model-gateway README and env.ts comments were not updated when DirectProviderGateway was added (it was the third adapter). No boot-time or deploy-time validation enforces that the running worker has all required env vars set.

> 🔵 **DECISION NEEDED:** ALLOWED_ORIGINS strategy: (a) Move to wrangler SECRET so per-environment origins can differ, with the chat package's actual deployed hostname added, or (b) keep it as a var and append the prod chat origin to the list. Recommend (a) — a secret override is already mentioned in the wrangler comment but was never implemented; it avoids leaking prod origins into dev. Need the actual packages/chat deployed hostname (currently determined by Void deploy; search .void/project.json post-link, or check Cloudflare dashboard).

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| ALLOWED_ORIGINS only has localhost origins in wrangler.jsonc | `wrangler.jsonc:68` |
| CORS enforcement reads ALLOWED_ORIGINS at boot | `src/index.ts:137` |
| packages/chat IS deployed via Void (target exists in deploy plan) | `packages/deploy/src/plan.ts:44-52` |
| packages/web has NO deploy target (no wrangler, void, or _routes) | `packages/web/package.json (no deploy scripts); infra audit confirms` |
| packages/chat control-plane URL must be in ALLOWED_ORIGINS for CORS | `packages/chat/src/lib/control-plane.ts:9-18 (credentials:include, cross-origin)` |
| ENCRYPTION_KEY_PREVIOUS read by decryptWithFallback | `src/lib/crypto.ts:232` |
| ENCRYPTION_KEY_PREVIOUS passed as previousKey to secretRepo | `src/do/session/sandbox-env.ts:148` |
| AUTUMN_SECRET_KEY read at 8+ callsites (auth, routes, middleware) | `src/lib/auth.ts:28,52-56,120; src/index.ts:188,231,395; src/routes/me.ts:59,226; src/routes/sessions.ts:192; src/lib/route-auth.ts:50,94` |
| GITHUB_CLONE_TOKEN read by session-do spawn | `src/do/session-do.ts:2139-2143` |
| Wrangler required-secrets comment omits ENCRYPTION_KEY_PREVIOUS, AUTUMN_SECRET_KEY, GITHUB_CLONE_TOKEN | `wrangler.jsonc:55-58 (lists 7+1 secrets, none of the three)` |
| MODEL_GATEWAY=direct in wrangler vars | `wrangler.jsonc:89` |
| LITELLM_BASE_URL set despite direct mode ignoring it | `wrangler.jsonc:90-92 (comment at :92 confirms ignored)` |
| DirectProviderGateway does not read LITELLM_BASE_URL | `src/lib/model-gateway/direct-provider-gateway.ts:70-72 (reads MODEL_PROVIDER_BASE_URL only)` |
| env.ts MODEL_GATEWAY docstring omits 'direct' | `src/env.ts:65-67 ('"litellm" (default) \| "bifrost"')` |
| model-gateway README title says 'The two adapters' but three exist | `src/lib/model-gateway/README.md:9` |
| model-gateway README table omits DirectProviderGateway | `src/lib/model-gateway/README.md:22-28` |
| No boot-time env validation exists in src/index.ts | `src/index.ts:1-721 (no validate-env call; worker starts unconditionally)` |
| Deploy preflight checks tooling but not secret presence | `packages/deploy/src/preflight.ts (checks wrangler/whoami, void/login, void/project-link only)` |
| LITELLM_STRIP_BYOK comment assumes gateway mode, misleading under direct | `wrangler.jsonc:93 ('safe rollout' — but in direct mode, stripping would remove all provider keys with no gateway)` |

**Fix steps (ordered):**
1. WS4-F1: **Move ALLOWED_ORIGINS to a wrangler SECRET** — remove from wrangler.jsonc vars (line 68), add a comment noting it's now a required secret. Update the CORS comment at wrangler.jsonc:73-80 to explain per-environment override via `wrangler secret put ALLOWED_ORIGINS <env-specific-list>`. Determine the actual deployed packages/chat hostname (`npx void deploy` output or Cloudflare dashboard) and include it in the production ALLOWED_ORIGINS secret value.
2. WS4-F2: **Update wrangler.jsonc required-secrets comment** (line 55-58) to add ENCRYPTION_KEY_PREVIOUS, AUTUMN_SECRET_KEY, and GITHUB_CLONE_TOKEN. Annotate each: ENCRYPTION_KEY_PREVIOUS as 'optional key-rotation fallback; needed when rotating ENCRYPTION_KEY', AUTUMN_SECRET_KEY as 'needed when BILLING_ENABLED=1 (Autumn Stripe-proxy)', GITHUB_CLONE_TOKEN as 'PAT for git clone; skip if using GitHub App installation endpoint'. Also update the stale T5 mention: LITELLM_MASTER_KEY is already set in prod, change 'will add' to 'set when MODEL_GATEWAY=litellm'.
3. WS4-F3: **Update env.ts MODEL_GATEWAY docstring** (line 65-67) to include 'direct': `"litellm" (default) | "bifrost" | "direct"`.
4. WS4-F4: **Update model-gateway README.md** to replace 'The two adapters' with 'The three adapters' and add a DirectProviderGateway row to the comparison table: name=direct, BYOK=no, Backs onto='No managed gateway; tenant provider key used directly'.
5. WS4-F5: **Update LITELLM_STRIP_BYOK comment** in wrangler.jsonc (line 93) to clarify it only applies when MODEL_GATEWAY=litellm/bifrost. In direct mode, the value is read but stripping is effectively a no-op (no gateway to provide replacement keys); document this.
6. WS4-F6: **Add boot-time env validation** — create `src/lib/env-validator.ts` with a function `validateRequiredEnv(env: Env): string[]` that returns missing required env var names. Call it at the top of `src/index.ts` default export (before app.use middleware). The function checks: BETTER_AUTH_SECRET, ENCRYPTION_KEY, GITHUB_APP_PRIVATE_KEY, GITHUB_CLIENT_SECRET, GITHUB_WEBHOOK_SECRET, MODAL_API_SECRET, RESEND_API_KEY, HYPERDRIVE (binding, not a string), CONTROL_PLANE_URL, MODAL_API_URL, GITHUB_APP_ID, BETTER_AUTH_URL. Also conditionally: GITHUB_CLONE_TOKEN when no GitHub App installation path is configured; AUTUMN_SECRET_KEY when BILLING_ENABLED=1; LITELLM_MASTER_KEY when MODEL_GATEWAY=litellm. On missing required vars, log a hard error with all missing keys and return 500 from every route (use an early middleware).
7. WS4-F7: **Add deploy-time secret presence check** — add a preflight step to `packages/deploy/src/preflight.ts` (in the control-plane checks) that runs `wrangler secret list` and verifies every name in the `REQUIRED_SECRETS` list (from the wrangler.jsonc comment) is present. Fail the deploy with actionable message if any are missing. Include all 10+ secrets from the updated comment.
8. WS4-F8: **Keep LITELLM_BASE_URL/LITELLM_MASTER_KEY as ready config** — add a comment to each in wrangler.jsonc: 'Kept for future gateway switch — harmless dead config while MODEL_GATEWAY=direct'. Do NOT remove; they enable a zero-downtime switch to litellm mode. However, verify LITELLM_MASTER_KEY IS set in prod (should be, per infra audit).
9. WS4-F9: **Add a conformance test** — `test/deploy-config/env-presence.test.ts` that creates a minimal Env object with all required vars and asserts `validateRequiredEnv()` returns empty array. Then an iteration with each required var missing individually asserts that var's name appears in the return value. Tests the env-validator function independent of worker boot.
10. WS4-F10: **Add a boot integration test** — in `test/deploy-config/boot-validation.test.ts`, spawn the worker (or route through the boot path) with one required env var missing and assert the response is 500 with structured error body listing the missing key.

**Files to touch:** `wrangler.jsonc`, `src/lib/env-validator.ts`, `src/index.ts`, `src/env.ts`, `src/lib/model-gateway/README.md`, `packages/deploy/src/preflight.ts`, `test/deploy-config/env-presence.test.ts`, `test/deploy-config/boot-validation.test.ts`

**Conformance tests (e2e proof):**
- test/deploy-config/env-presence.test.ts — verify validateRequiredEnv() returns empty array when all required vars are present
- test/deploy-config/env-presence.test.ts — verify each missing required var individually appears in the missing list
- test/deploy-config/boot-validation.test.ts — spawn worker with a missing required secret → assert 500 + error body
- test/deploy-config/boot-validation.test.ts — spawn worker with all secrets → assert route returns normally (e.g. GET /health 200)

**Failure / fault-injection tests:**
- test/deploy-config/env-presence.test.ts — missing ENCRYPTION_KEY should list 'ENCRYPTION_KEY' in output, even with all other vars set
- test/deploy-config/env-presence.test.ts — empty Env object should list all required vars
- test/deploy-config/boot-validation.test.ts — missing GITHUB_WEBHOOK_SECRET → 500 before any auth route can be hit (fail-closed)
- test/deploy-config/env-presence.test.ts — conditional errors: MODEL_GATEWAY=litellm WITHOUT LITELLM_MASTER_KEY → should report missing LITELLM_MASTER_KEY; MODEL_GATEWAY=direct WITHOUT LITELLM_MASTER_KEY → should NOT report it

**Risks:**
- Adding boot-time env validation could cause deploy rollback loops if a required secret is misconfigured in prod — mitigate by making the validation log-only for the first 60s after deploy (grace period), then switch to hard-block. This gives the operator time to `wrangler secret put` a missing value before traffic is blocked.
- Moving ALLOWED_ORIGINS from var to secret means dev environments may need their own `wrangler secret put ALLOWED_ORIGINS` or .dev.vars entry — document in local-setup guide.
- The env-validator could become a maintenance burden if new secrets are added without updating the list. Mitigate with a compile-time assertion or a source-of-truth file.

**WS4 PROGRESS (2026-06-12) — F2–F10 DONE; F1 (CORS) RESOLVED — not a live bug (chat not deployed).**
The high-value piece — a **boot-time env validator** (`src/lib/env-validator.ts`: pure
`validateRequiredEnv()` + `envValidationMiddleware`) — is built and mounted in `src/index.ts`
right after tracing. Enforcement uses a **shadow/enforce flag** (`ENV_VALIDATION_ENFORCE`,
default `shadow`) mirroring `ENTITLEMENT_ENFORCE` — chosen over the plan's "60s grace period"
(unimplementable statelessly in a Worker) and avoids rollback loops the same way. Deviations from
the plan, deliberate: (a) **F1 kept ALLOWED_ORIGINS as a var** (not moved to a secret) — the code
already honors a `wrangler secret put ALLOWED_ORIGINS` override (a secret shadows a same-named var),
so no code change is needed; moving it now would break local dev and still needs the prod hostname.
The comment documents the override. (b) **F10 asserts 503** (Service Unavailable — correct for a
misconfigured worker), not 500. (c) **F3/F4 were already done** by an earlier doc pass.

**Acceptance criteria:**
- [x] CORS posture is correct for the current state — **RESOLVED, not blocked (2026-06-12).** Investigated: the chat frontend is NOT publicly deployed (`agent-coordinator.void.app` + `chat.void.app` both 404; `packages/chat/.void/project.json` absent → not linked; `void auth whoami` → not logged in; the only `void.app` reference is the *abandoned* CP-on-Void migration hypothetical). The active flow is local chat (`localhost:5174`, `dev:real`) → prod CP, which the current `ALLOWED_ORIGINS` (`localhost:5173,5174`) already permits, and the allowlist is tested (`route.test.ts:1855-1912`: allowed-origin echo, evil-origin rejection, server-to-server, credentials). So WS4-F1's premise ("blocks every deployed frontend") is moot until a frontend is deployed.
- [x] **Domain scheme decided + CORS pre-wired (2026-06-12).** Investigated Cloudflare (`omoios.dev` zone `1e364696…` on this account): **CP is already live at `agents.omoios.dev`** (Workers custom domain → `agent-coordinator` worker); `api.omoios.dev` is taken (Railway). **Chat → `app.omoios.dev`.** Added `https://agents.omoios.dev` + `https://app.omoios.dev` to the `ALLOWED_ORIGINS` var (CORS tests still green). The chat is a Void-platform app (worker bundle references `__VOID_PROXY_TOKEN` + a `COUNTER` DO), so it publishes via `void deploy` (needs Void login — interactive), NOT raw wrangler.
- [x] **Chat DEPLOYED to `app.omoios.dev` (2026-06-13).** Found the Void build emits `dist/ssr/wrangler.json` (a wrangler-deployable worker: `agent-coordinator-chat`, no DO bindings — the `COUNTER`/`__VOID_PROXY_TOKEN` refs are inert scaffolding), so it ships **directly to this Cloudflare account via `wrangler deploy`** — no Void login needed. Built real mode (`VITE_BASE_URL=https://agents.omoios.dev`, `VITE_API_KEY`=a least-privilege `ac_` key minted by `scripts/prod-spa-provision.ts` → throwaway org `AZAV4A9x2CUojRd5utNUxc0ADv51KOHv`, scopes `sessions:*`+`runs:*`). Attached `app.omoios.dev` custom domain (CF API), redeployed the CP so live `ALLOWED_ORIGINS` includes it. VERIFIED: `app.omoios.dev` → 200/valid-cert, full SSR UI, zero console errors, CORS preflight 204 `allow-origin: app.omoios.dev`, and the baked key authenticates (settings/Models returns a real `insufficient_scope` 403 — expected for the least-privilege key; the core chat has `sessions:*`/`runs:*`). Deploy = `cd packages/chat && VITE_BASE_URL=… VITE_CHAT_MODE=real VITE_API_KEY=… npx vite build`, then `mv .wrangler/deploy/config.json aside && cd dist/ssr && npx wrangler deploy`. CAVEAT: the `ac_` key is baked into the public bundle (single-tenant dogfood, accepted) — revoke via that org if needed. `BETTER_AUTH_URL`/`CONTROL_PLANE_URL` still on `kevin-c73.workers.dev` (migrating needs the GitHub OAuth callback updated — deferred).
- [x] wrangler.jsonc required-secrets comment lists ENCRYPTION_KEY_PREVIOUS, AUTUMN_SECRET_KEY, GITHUB_CLONE_TOKEN (+ LITELLM_MASTER_KEY conditional)
- [x] env.ts MODEL_GATEWAY docstring reads `"litellm" (default) | "bifrost" | "direct"` (already done)
- [x] model-gateway README has 'The three adapters' header and DirectProviderGateway row (already done)
- [x] `validateRequiredEnv()` exists and the middleware runs at boot (shadow default; `ENV_VALIDATION_ENFORCE=enforce` to fail closed)
- [x] `wrangler secret list` is checked by deploy preflight (control-plane unit, best-effort)
- [x] LITELLM_BASE_URL wrangler comment clarifies 'kept for future gateway switch'
- [x] LITELLM_STRIP_BYOK wrangler comment clarifies it's gateway-mode-only
- [x] All conformance + failure tests exist and pass (`test/deploy-config/{env-presence,boot-validation}.test.ts`, 27 tests)

---

## WS5 — CI gate symmetry + standing conformance/failure test harness

**Severity:** 🟣 critical · **Effort:** M · **Depends on:** none

**Problem.** Compliance.yml is missing three HARD gate steps that ci.yml has: check:adapter-coverage, test:node, and npm run build --prefix packages/acp-client. This allows PRs to merge without adapter-coverage enforcement or Node-lane bridge transport validation. Separately, the conformance/fault-testing infrastructure is mature but fragmented — there is no unified, discoverable, CI-enforced mechanism that every workstream plugs its tests into, and no CI tripwire that fails when a new adapter/port lacks both a conformance test and a fault test. This is the prevention layer the user demands.

**Root cause.** compliance.yml was authored as a parallel PR-only workflow but was not kept in sync with ci.yml when check:adapter-coverage, test:node, and acp-client build were added to ci.yml. The gate-config.test.ts tripwire only checks job-level presence, not step-level contents. The conformance/fault infrastructure grew organically — there is no meta-layer that discovers all conformance suites and asserts every port has one (beyond the registry bijection test which only checks fakes, not real adapters or executable faults).

> 🔵 **DECISION NEEDED:** none — purely mechanical compliance.yml additions (dictated by ci.yml parity) plus a design-and-build for the unified harness layer. The adapter-coverage waiver semantics are already settled. The gate-config.test.ts REQUIRED_JOBS enum needs extending.

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| compliance.yml gate job has no npm run build --prefix packages/acp-client step | `.github/workflows/compliance.yml:16-67` |
| ci.yml typescript-tests job has acp-client build step at line 27 | `.github/workflows/ci.yml:27` |
| compliance.yml gate job has no check:adapter-coverage step | `.github/workflows/compliance.yml:16-67` |
| ci.yml has check:adapter-coverage at line 49-53 | `.github/workflows/ci.yml:49-53` |
| compliance.yml gate job has no test:node step | `.github/workflows/compliance.yml:16-67` |
| ci.yml has test:node at line 44-46 | `.github/workflows/ci.yml:44-46` |
| compliance.yml check:architectural-rules is BLOCKING (no continue-on-error) | `.github/workflows/compliance.yml:53-54` |
| ci.yml check:architectural-rules has continue-on-error: true (non-blocking) | `.github/workflows/ci.yml:47-48` |
| check:single-transport declared in package.json:36 but never called in any CI workflow | `package.json:36, .github/workflows/ (zero references)` |
| PORT_REGISTRY has 16 ports with fakeAdapter + fault catalogs | `src/lib/ports/registry.ts:49-168` |
| conformance-registry.test.ts verifies every fake resolves, every port has >=1 fault, no orphan fakes | `test/ports/conformance-registry.test.ts:67-104` |
| check-adapter-coverage.ts skips fakes, checks real adapters against conformance suites + waivers | `scripts/check-adapter-coverage.ts:84-87` |
| Shared SandboxProvider conformance suite runs against 4 adapter implementations | `test/sandbox/provider-conformance-suite.ts, test/node/modal-provider.conformance.test.ts, test/node/local-process-provider.conformance.test.ts, test/sandbox/provider-conformance.test.ts` |
| Shared SandboxBridge conformance suite runs against FakeBridge + LocalSandboxBridge | `test/sandbox/sandbox-bridge-conformance.test.ts:67-111` |
| Shared CodingAgent conformance suite runs against FakeCodingAgent + EchoCodingAgent | `test/agent/coding-agent-conformance.test.ts:39-83` |
| Shared SecretsManager conformance suite runs against FakeSecrets + PgSecretsManager | `test/secrets/secrets-conformance-suite.ts, test/secrets/secrets-manager-conformance.test.ts` |
| Shared SandboxFiles conformance suite runs against 3 adapter implementations | `test/sandbox/sandbox-files-conformance-suite.ts, test/node/sandbox-files-conformance.test.ts` |
| TransportChannel contract harness runs against InProcessChannel + DoWebSocketChannel | `test/transport/channel-contract.ts:58-117` |
| Disruptor layer wraps Provider, CodingAgent, EventSink, SessionState with injection seams | `src/lib/ports/disruptor.ts` |
| disruption.test.ts exercises every controller seam with chaos wrappers | `test/integration/disruption.test.ts` |
| controller-mode-disruption-do.test.ts exercises same seams through real SessionDO | `test/integration/controller-mode-disruption-do.test.ts:111-165` |
| Walking skeleton runs full lifecycle in-memory all-fakes | `test/integration/walking-skeleton.test.ts` |
| gate-config.test.ts REQUIRED_JOBS lists typecheck, conformance, disruption, scan-secrets, bijection, architecture-boundary | `test/governance/gate-config.test.ts:9-17` |
| acp-client/dist/ is gitignored; ci.yml builds it at line 27; compliance.yml does not | `packages/acp-client/package.json exports dist/*.js, compliance.yml:16-67 has no build step` |
| gate-config.test.ts uses import.meta.glob to check compliance.yml exists with required jobs | `test/governance/gate-config.test.ts:28-54` |

**Fix steps (ordered):**
1. Add npm run build --prefix packages/acp-client step to compliance.yml gate job (before typecheck), matching ci.yml:27
2. .github/workflows/compliance.yml
3. Add npm run check:adapter-coverage step to compliance.yml gate job (after composition-root), matching ci.yml:49-53
4. .github/workflows/compliance.yml
5. Add npm run test:node step to compliance.yml gate job (after typecheck), matching ci.yml:44-46
6. .github/workflows/compliance.yml
7. Add continue-on-error: true to compliance.yml's check:architectural-rules step to match ci.yml:47-48 (non-blocking behavior)
8. .github/workflows/compliance.yml
9. Update gate-config.test.ts REQUIRED_JOBS to add 'test:node', 'adapter-coverage', 'acp-client-build' so the tripwire catches future drift between ci.yml and compliance.yml
10. test/governance/gate-config.test.ts
11. Create test/ports/conformance-suite-registry.ts: a discoverable ledger of all shared conformance suites (one per port) plus fault-injection suites. Each entry: port name, shared suite file path, fault suite file path (or null if missing). Export CONST array the CI meta-gate iterates.
12. test/ports/conformance-suite-registry.ts
13. Create test/ports/conformance-suite-tripwire.test.ts: imports conformance-suite-registry.ts + PORT_REGISTRY, asserts every port has >=1 conformance suite registered, and every fault in the port's fault catalog has at least one @fault-tagged test (scans test/ for @fault annotations). Red build if new port added without conformance suite AND fault test.
14. test/ports/conformance-suite-tripwire.test.ts
15. Create docs/gaps-and-issues/fault-coverage-gaps.md: document which port faults currently have NO executable fault-injection test. This is the honest ledger the prevention layer works from.
16. docs/gaps-and-issues/fault-coverage-gaps.md
17. Add missing fault-injection tests for ports lacking per-seam fault suites. Follow DisruptingSessionState pattern in session-state-fault.test.ts. Minimum: SecretsManager fault (cross-tenant-read, revoked-but-cached), TransportChannel fault (disconnection, fatal-handshake), Repository fault (transaction-conflict, query-timeout).
18. test/secrets/secrets-manager-fault.test.ts (new), test/transport/transport-channel-fault.test.ts (new), test/gateway/model-gateway-fault.test.ts (new)
19. Add npx vitest run test/ports/conformance-suite-tripwire.test.ts to compliance.yml gate job as hard gate (fails build when port missing conformance coverage)
20. .github/workflows/compliance.yml
21. Add npm run check:single-transport to ci.yml (typescript-tests job) since it is declared in package.json but never executed in any CI workflow
22. .github/workflows/ci.yml
23. Update gate-config.test.ts to use step-level checker (parse YAML step `name:`) rather than just job-level string includes, to catch the kind of drift where a required step is entirely absent from a job that has other steps
24. test/governance/gate-config.test.ts
25. Delete dead routes/middleware files (self-documented as NOT wired, Blocking Issue #1) — removes dead code from the CI coverage picture. Delete 01.cors.ts, 02.correlation.ts, 03.auth.ts.
26. routes/middleware/01.cors.ts, routes/middleware/02.correlation.ts, routes/middleware/03.auth.ts
27. Document WS5 design in docs/decisions/adr/0008-ci-gate-and-conformance-prevention.md: records decisions about unified harness, tripwire meta-tests, and 'every port must have conformance + fault test' invariant
28. docs/decisions/adr/0008-ci-gate-and-conformance-prevention.md

**Files to touch:** `.github/workflows/compliance.yml`, `.github/workflows/ci.yml`, `test/governance/gate-config.test.ts`, `test/ports/conformance-suite-registry.ts`, `test/ports/conformance-suite-tripwire.test.ts`, `test/secrets/secrets-manager-fault.test.ts`, `test/transport/transport-channel-fault.test.ts`, `test/gateway/model-gateway-fault.test.ts`, `docs/gaps-and-issues/fault-coverage-gaps.md`, `docs/decisions/adr/0008-ci-gate-and-conformance-prevention.md`, `routes/middleware/01.cors.ts`, `routes/middleware/02.correlation.ts`, `routes/middleware/03.auth.ts`

**Conformance tests (e2e proof):**
- Compliance.yml gate run: acp-client build + check:adapter-coverage + test:node all green; check:architectural-rules is non-blocking (continue-on-error)
- npx vitest run test/ports/conformance-suite-tripwire.test.ts passes when every port has a conformance suite registered and every fault has a test
- npx vitest run test/governance/gate-config.test.ts passes with REQUIRED_JOBS matching current compliance.yml job set including new steps
- npx vitest run test/ports/conformance-registry.test.ts unchanged: 16 ports, all fakes resolve, all have faults
- npx tsx scripts/check-adapter-coverage.ts exits 0: every reachable real adapter is covered or waived
- npx tsx scripts/check-single-transport.ts exits 0 (now active in ci.yml typescript-tests job)

**Failure / fault-injection tests:**
- Compliance.yml gate goes RED if check:adapter-coverage finds a reachable uncovered adapter without waiver
- Conformance-suite-tripwire.test.ts fails RED if a new port is added to PORT_REGISTRY without a corresponding conformance-suite-registry entry
- Conformance-suite-tripwire.test.ts fails RED if a new fault added to PORT_REGISTRY[].faults has no @fault-annotated test
- Conformance-suite-tripwire.test.ts fails RED if a real adapter is added to PORT_REGISTRY and wired into composition root but has no conformance suite entry and no waiver
- gate-config.test.ts fails RED if a future edit removes one of the required steps from compliance.yml without updating REQUIRED_JOBS/REQUIRED_STEPS
- Remove the check:adapter-coverage waiver for any currently-waived adapter (ModalProvider, DaytonaProvider) and confirm the build goes RED (reachable but uncovered)

**Risks:**
- Adding acp-client build to compliance.yml increases gate runtime by ~15s; if the build consistently fails due to unrelated TS errors it could block PRs that don't touch acp-client — mitigation: the build only fails if acp-client code is broken, which is the correct gate behavior
- The fault-coverage tripwire will initially fail for many ports that have no fault-injection test yet — must start with the honest gap document (step 8) and phase in coverage; do NOT make it blocking day one unless the gap doc is first signed off
- Adding check:single-transport to ci.yml could cause false positives if any test code legitimately imports the raw WS transport — the script only checks src/ imports, not test/, but verify this is correct
- The conformance-suite-registry.ts ledger will become stale if developers add ports and forget to register — the tripwire test prevents this, but only after both files exist; brief window during implementation where ledger is being built
- Check:architectural-rules is currently non-blocking in ci.yml for a reason (3 known violations) — making it non-blocking in compliance.yml too is the correct symmetry, but the 3 violations should eventually be fixed (out of scope for WS5)

**Acceptance criteria:**
- [ ] compliance.yml runs acp-client build, check:adapter-coverage, test:node, and has check:architectural-rules as non-blocking (continue-on-error: true)
- [ ] gate-config.test.ts verifies both job-level AND step-level presence of required gates
- [ ] test/ports/conformance-suite-registry.ts exists with discoverable entry per port (suite path, fault-suite path)
- [ ] test/ports/conformance-suite-tripwire.test.ts fails RED when a port lacks a conformance suite entry or when a fault catalog entry has no @fault-tagged test
- [ ] Every currently-uncovered fault (per the gap document) has either a test or a written waiver in the tripwire
- [ ] check:single-transport runs in ci.yml — prevents naive acp-client WS transport import in src/
- [ ] docs/decisions/adr/0008-ci-gate-and-conformance-prevention.md records the unified harness design and invariant
- [ ] routes/middleware dead code files deleted — no confusion in the CI coverage picture

---

## WS6 — Void migration: formally abandon for the control plane

**Severity:** 🔴 high · **Effort:** S · **Depends on:** WS3 (repo-image) — not affected, different subsystem, WS4 (deploy config) — may touch void:build removal if CI references it (verified: no CI ref to void:build), WS7 (docs discoverability) — MASTER-FIX-PLAN banner in AGENTS.md should reference this WS6 decision

**Problem.** The Void framework migration for the agent-coordinator control plane is permanently blocked by a fundamental Void limitation: its generated entry cannot re-export custom Durable Object classes (SessionDO, OrgEventsDO) that the Cloudflare Worker requires at wrangler main. This was confirmed by a June 4 spike build (`void:build` produces dist/ssr/index.js with only `export default { fetch, scheduled }` — DOs are tree-shaken out since no Void route imports them) and reconfirmed by this session's code-level audit. The project has already worked around this via the additive-mount pattern (Void `defineHandler` files imported into the Hono entry and registered via `app.get()`), but formal documentation, dead scaffolding, and the 835-line migration plan remain, creating maintenance drag and misleading anyone who reads AGENTS.md's claim that 'Void migration is barely started' — it's blocked, not just delayed.

**Root cause.** Void has no first-class hook to re-export arbitrary user Durable Object classes from its generated entry (confirmed by reading node_modules/void/dist/index.mjs in the June 4 spike). Since SessionDO and OrgEventsDO are hibernation DOs with complex internal state (alarms, FIFO queues, per-sandbox WebSocket tracking), rewriting them as `void/ws` rooms (the only Void-native DO pattern) would require a fundamental architectural change incompatible with the current sandbox-socket model. The DO-shim workaround fails because Void's build output is a self-contained Vite bundle where wrangler cannot inject additional exports.

> 🔵 **DECISION NEEDED:** The user must approve abandoning Void for the control plane. Recommendation: ABANDON for the CP. Keep Void for `packages/chat` (SSR SPA, no custom DOs, already deployed via `npx void deploy` — `packages/chat/.void/entry.ts` has no DO exports and doesn't need them). The DO-shim option (a wrapper importing from `.void/entry.ts` and re-exporting SessionDO/OrgEventsDO) was evaluated and rejected: Void's generated entry imports from `virtual:void-routes` (a Vite virtual module) that wrangler cannot resolve, so `wrangler deploy` cannot bundle a wrapper that imports from `.void/entry.ts`. A post-build injection hack (patching `dist/ssr/index.js` to add DO re-exports) would be too fragile. The additive-mount pattern already works: `routes/*.ts` files use `defineHandler` from `void/handler` (lightweight subpath, bundleable in Workers), are imported by `src/index.ts`, and mounted via `app.get(path, handler as unknown as AppHandler)`. This pattern should be continued for any future route extraction — it provides file-route DX without the need for an entry switch.

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| Void-generated entry cannot re-export custom DOs | `.void/entry.ts:1-102 — exports only `export default { fetch, scheduled }`, no SessionDO/OrgEventsDO` |
| src/index.ts exports DO classes at line 91 (required by wrangler bindings) | `src/index.ts:91 — `export { SessionDO, OrgEventsDO }`` |
| wrangler.jsonc declares DO bindings by class_name | `wrangler.jsonc:30-42 — `class_name: SessionDO`, `class_name: OrgEventsDO` in durable_objects bindings` |
| routes/middleware/*.ts self-document as NOT WIRED | `routes/middleware/01.cors.ts:16-21 — 'NOT yet wired into the Void entry — the wrangler entry is still src/index.ts (Blocking Issue #1)'` |
| routes/middleware/02.correlation.ts same status | `routes/middleware/02.correlation.ts:19-24 — identical NOT-wired header block` |
| routes/middleware/03.auth.ts same status | `routes/middleware/03.auth.ts:36-42 — identical NOT-wired header block` |
| No code imports routes/middleware/* | `search('routes/middleware') across src/ + routes/ — zero import statements (only self-referencing comments)` |
| void:build script is never used in CI or deploy | `search('void:build\|void build') across .github/workflows/ — zero matches` |
| void:build creates dist/ssr/index.js without DO exports (tree-shaken) | `docs/gaps-and-issues/void-migration-findings.md:28-34 (execution-verified June 4 spike)` |
| Void migration plan is 835 lines of unstarted work | `.sisyphus/plans/void-migration-plan.md:1-835 — full FADES plan; routes/ sub-plan has 7/57 routes migrated` |
| packages/chat IS Void-deployed successfully (no custom DOs) | `search('SessionDO\|OrgEventsDO') across packages/chat/ — zero matches` |
| packages/chat/.void/entry.ts has no DO exports | `packages/chat/.void/entry.ts:1-79 — only `export default { fetch, scheduled }`` |
| AGENTS.md says 'Void migration barely started' (misleading — it's blocked) | `AGENTS.md:169 — 'Void migration barely started' while real blocker was identified June 4` |
| void.json `appType: 'spa'` is wrong for an API worker | `void.json:3 — `inference.appType: 'spa'` for a non-SPA CP worker` |
| Additive mount pattern works: 9 handlers use defineHandler from void/handler, imported by src/index.ts, mounted via app.get() | `src/index.ts:29-41 imports from routes/* + src/index.ts:171-176 mounts them; routes/api/runs/index.ts:1-4 uses defineHandler` |
| void/handler is a lightweight subpath that bundles in Workers (not the full 'void' entry that pulls vite/node) | `routes/api/runs/index.ts:1-3 — 'Import from the lightweight void/handler subpath...this file IS bundled, since src/index.ts mounts it'` |
| 0 routes from src/index.ts are duplicated in routes/api/runs/* (they were extracted, not copied) | `src/index.ts:350-362 — runs routes only mount the extracted handlers; no inline run handler logic remains` |
| Dual-maintenance risk: routes/middleware/*.ts diverges from src/index.ts middleware blocks | `routes/middleware/01.cors.ts (seemingly identical) vs src/index.ts:97-143 (the actual live middleware) — same behavior but two independently-editable copies` |

**Fix steps (ordered):**
1. AGENTS.md:169 — Change 'Void migration barely started — only routes/{index,health,api/config,health/db}.ts; the 2700-line src/index.ts Hono app is still the entry' to 'Void framework: packages/chat uses Void (SSR SPA). Control plane ABANDONED — blocked by Void inability to re-export custom DOs (SessionDO, OrgEventsDO). routes/ files use additive-mount pattern (void/handler imported into Hono entry). 3 dead middleware files need removal. See src/index.ts:91 for DO exports and docs/MASTER-FIX-PLAN.md for rationale.'
2. AGENTS.md:136-158 — Replace the 'Void Framework' section table (file-routing docs that don't apply) with a two-sentence notice: 'Void is used by packages/chat only. For the control plane, Void entry-switch was abandoned (blocked by custom DO re-export limitation); routes/ uses additive-mount pattern (defineHandler files imported into the Hono entry).' Keep the void/handler import reference since routes/ uses it.
3. AGENTS.md:205 — Change `.sisyphus/plans/void-migration-plan.md — full Void migration plan' to '.sisyphus/plans/void-migration-plan.md — ARCHIVED Void migration plan (blocked by DO limitation; CP abandoned)'
4. Delete routes/middleware/01.cors.ts, routes/middleware/02.correlation.ts, routes/middleware/03.auth.ts — dead code (~8KB total, self-document as not wired, no importers). The live middleware is src/index.ts:97-143 (two app.use('*') blocks).
5. Remove `void:build` script from package.json:25-40 (line 31: 'void:build': 'void build').
6. Fix void.json:3 — change `'inference': { 'appType': 'spa' }` to remove the inference block entirely (or set to null). AppType='spa' is incorrect for a non-SPA API worker and could affect future void behavior.
7. Delete .sisyphus/plans/void-migration-plan.md — 835-line plan that is now permanently blocked. Content is already preserved in git history if needed.
8. Archive docs/gaps-and-issues/details/void-migration.md and docs/gaps-and-issues/void-route-inventory.md — add a header banner: 'ARCHIVED 2026-06-12: Void migration for CP abandoned (DO re-export block). This file's route inventory remains valid as a reference for src/index.ts route composition.'
9. Verify `void:prepare` script in package.json:25 — KEEP this. It generates `.void/routes.d.ts` which is needed for typecheck (npm run typecheck depends on void:prepare). The `.void/` directory is auto-generated and should stay.
10. Update docs/decisions/current-state.md — add entry: 'Void migration for control plane abandoned 2026-06-12 per WS6.'
11. Bake in standing test: verify that no future PR accidentally wires routes/middleware/* into the entry (conformance check in scripts/check-architectural-rules.ts or similar).

**Files to touch:** `AGENTS.md`, `routes/middleware/01.cors.ts`, `routes/middleware/02.correlation.ts`, `routes/middleware/03.auth.ts`, `package.json`, `void.json`, `.sisyphus/plans/void-migration-plan.md`, `docs/gaps-and-issues/details/void-migration.md`, `docs/gaps-and-issues/void-route-inventory.md`, `docs/decisions/current-state.md`, `scripts/check-architectural-rules.ts (or equivalent check location)`

**Conformance tests (e2e proof):**
- Test that `search('routes/middleware') across the entire src/ and routes/ trees returns zero import statements outside the files themselves' — run via automated check.

**Failure / fault-injection tests:**
- Test that if someone re-creates a routes/middleware/* .ts file in a future PR, the check:architectural-rules script warns with 'Blocking Issue #1 remains unresolved — Void middleware not wired'
- Test that `src/index.ts DO exports exist at line 91 (`export { SessionDO, OrgEventsDO }`)` — this is an invariant that must NEVER be removed while wrangler.jsonc references those class_names.

**Risks:**
- The additive-mount pattern imports `defineHandler` from `void/handler`. If Void changes this API (unlikely for a stable subpath), all 9 route files break simultaneously.
- Future maintainers may try to 'revive' the Void migration without being aware of the fundamental DO re-export block. The AGENTS.md banner and archived docs should preempt this.
- The .void/ directory and void:prepare script remain in place (needed for typecheck). A new maintainer might see them and think Void migration is still in progress. The AGENTS.md banner should be definitive.
- packages/chat continues to use Void and its own void.json independently — no risk to chat from this decision.

**Acceptance criteria:**
- [ ] AGENTS.md Void section updated to clearly state 'abandoned for CP, chat-only'
- [ ] routes/middleware/ deleted (3 files gone)
- [ ] void:build script removed from package.json
- [ ] void.json inference.appType fixed
- [ ] .sisyphus/plans/void-migration-plan.md deleted (preserved in git)
- [ ] docs/gaps-and-issues/*void* files archived with ARCHIVED banner
- [ ] check:architectural-rules has a rule preventing re-wiring of routes/middleware/
- [ ] src/index.ts:91 DO exports verified intact
- [ ] npm run typecheck still passes (void:prepare stays)
- [ ] docs/decisions/current-state.md updated with Void abandonment decision

---

## WS7 — Doc accuracy + ADR reconciliation + DISCOVERABILITY + cleanup

**Severity:** 🔴 high · **Effort:** M · **Depends on:** WS1 (doc-rot audit) — scope identification, WS6 (void-decision) — dead middleware cleanup decision pending

**Problem.** Six interconnected doc-rot clusters and three physical-cleanup items. AGENTS.md has a 3.75x line-count error (2700→720) and stale route inventory. Model-gateway README and env.ts omit deployed DirectProviderGateway. Two ADR registries collide on '0001'. 10+ bare references ambiguous. No discoverability path for master fix plan. Stale ~8230-line namespace and OpenInspect branding on disk despite 'RESOLVED' claims.

**Root cause.** Manual doc maintenance without automated claim-verification. Parallel ADR registries created independently without prefix rule or cross-index. Branding semi-migrated with load-bearing renames deferred for coordinated redeploy.

> 🔵 **DECISION NEEDED:** ADR numbering fix: (A) Renumber docs/adr/0001 into decisions/adr as 0008 + redirect stub, (B) datestamp prefix, or (C) split registry with distinct prefixes. RECOMMENDATION: A. For branding: keep Modal app name (load-bearing), rename .openinspect/ → .hooks/ and OPENINSPECT_BOOT_MODE → BOOT_MODE (non-load-bearing subset only).

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| AGENTS.md:169 claims 2700-line src/index.ts — file is 721 lines | `AGENTS.md:169; src/index.ts:raw ends at line 721` |
| AGENTS.md:169 claims only 4 routes/ files — directory has 9 files | `AGENTS.md:169; routes/ listing shows 9 files` |
| model-gateway README says 'Two adapters' but three exist | `README.md:9,22-28; DirectProviderGateway at direct-provider-gateway.ts:38, index.ts:27-28` |
| env.ts:65-67 MODEL_GATEWAY omits 'direct' | `src/env.ts:65-67; MODEL_PROVIDER_BASE_URL at :74-78 does mention direct` |

**Fix steps (ordered):**
1. 1. AGENTS.md:169 — change '2700-line' to '720-line src/index.ts'; update route inventory to list all 9 files including docs.ts, openapi.json.ts, api/runs/*.ts; note dead middleware.
2. 2. model-gateway README.md — change 'The two adapters' to 'The three adapters'; add DirectProviderGateway row to comparison table; update Selection section to mention 'direct'.
3. 3. src/env.ts:65-67 — change MODEL_GATEWAY docstring from '"litellm" | "bifrost"' to '"litellm" (default) | "bifrost" | "direct"'.
4. 4. Move docs/adr/0001-run-store-and-data-boundary.md to docs/decisions/adr/0008-run-store-and-data-boundary.md; renumber header to ADR-0008; add decision-log.md row 0008; leave redirect README in docs/adr/.
5. 5. Fix CODEBASE_MAP.md:75 — change 'Legacy ADRs. Superseded by docs/decisions/adr/' to 'Moved to docs/decisions/adr/0008 — NOT superseded; orthogonal topic (data boundary). See decision-log.md.'
6. 6. Fix REPOSITORY_SUMMARY.md:63 — update path from docs/adr/0001 to docs/decisions/adr/0008.
7. 7. Update all 10+ bare ADR-0001 references with disambiguation path or number across: learnings.md, why-cutover.md, 0006-walking-skeleton.md, gaps-and-issues.md, design-pack-slices.md, src/do/README.md, .sisyphus learnings.md, AGENTS.md.
8. 8. Add AGENTS.md top banner linking to docs/MASTER-FIX-PLAN.md; create docs/MASTER-FIX-PLAN.md; add cross-links in current-state.md and gaps-and-issues/README.md.
9. 9. Create verify-doc-claims.ts script asserting AGENTS.md line count ≤730, route inventory count ≥9, ADR numbers unique across registries, README mentions three adapters, env.ts includes 'direct'.
10. 10. rm -rf packages/sandbox-runtime/src/sandbox_runtime/; verify zero imports remain; update gaps-and-issues.md to mark 2026-dual-namespace truly resolved.
11. 11. Rename entrypoint.py .openinspect/ → .hooks/ and OPENINSPECT_BOOT_MODE → BOOT_MODE (non-load-bearing subset only; Modal app name rename deferred to coordinated redeploy).

**Files to touch:** `AGENTS.md`, `src/lib/model-gateway/README.md`, `src/env.ts`, `docs/decisions/adr/0008-run-store-and-data-boundary.md`, `docs/decisions/decision-log.md`, `docs/adr/README.md`, `CODEBASE_MAP.md`, `REPOSITORY_SUMMARY.md`, `docs/decisions/learnings.md`, `docs/decisions/why-cutover.md`, `docs/decisions/adr/0006-walking-skeleton-grow-outward.md`, `docs/gaps-and-issues/gaps-and-issues.md`, `docs/gaps-and-issues/details/design-pack-slices.md`, `src/do/README.md`, `.sisyphus/notepads/known-gaps-sweep/learnings.md`, `docs/MASTER-FIX-PLAN.md`, `docs/decisions/current-state.md`, `docs/gaps-and-issues/README.md`, `packages/sandbox-runtime/src/sandbox_runtime/`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`, `scripts/verify-doc-claims.ts`

**Conformance tests (e2e proof):**
- scripts/verify-doc-claims.ts (NEW) — asserts AGENTS.md:169 line count ≤730, route inventory ≥9 entries, README.md mentions 'three adapters', env.ts MODEL_GATEWAY includes 'direct', no ADR number collision across directories. exit 0 = pass.
- ADR cycle-check: verify-doc-claims.ts fails if any ADR number repeats across docs/adr/, docs/decisions/adr/, docs/upstream-reference/adr/.
- After rm -rf of sandbox_runtime/: run grep -r 'from sandbox_runtime' packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/ — zero matches confirmed.

**Failure / fault-injection tests:**
- ADR collision regression: adding any new file numbered 0001 to any ADR directory triggers verify-doc-claims.ts CI failure.
- AGENTS.md line-count upper bound (864 = 720 + 20%): verify-doc-claims.ts fails if file >864 lines.
- CODEBASE_MAP.md vs REPOSITORY_SUMMARY.md path consistency: script extracts both references and asserts they point to docs/decisions/adr/0008-*, fail if old path or 'Legacy' label remains.

**Risks:**
- ADR renumbering MUST update src/db/agent-runs-schema.ts:12 in same edit or code comment points at redirect.
- Modal app name rename deferred to coordinated redeploy; path renames deploy on next wrangler deploy, existing containers have old env var (soft transition).
- Redirect README won't hide old path from grep results — acceptable search gap.

**Acceptance criteria:**
- [ ] AGENTS.md:169 correct line count (720) and route inventory (9 files)
- [ ] model-gateway README says 'three adapters', table includes DirectProviderGateway, Selection documents 'direct'
- [ ] env.ts MODEL_GATEWAY docstring includes 'direct'
- [ ] docs/adr/0001 moved to docs/decisions/adr/0008; decision-log.md has row 0008; redirect README in old path
- [ ] CODEBASE_MAP.md:75 updated; REPOSITORY_SUMMARY.md:63 updated; all 10+ ADR-0001 refs disambiguated
- [ ] docs/MASTER-FIX-PLAN.md exists; AGENTS.md top banner; current-state.md and gaps-and-issues/README.md cross-linked
- [ ] scripts/verify-doc-claims.ts created and passes
- [ ] sandbox_runtime/ directory deleted; gaps-and-issues.md entry marked resolved
- [ ] entrypoint.py .openinspect/ → .hooks/ and OPENINSPECT_BOOT_MODE → BOOT_MODE

**Execution note (2026-06-12, commit pending).** Done: gateway docs (three adapters + `direct`), AGENTS.md accuracy (already fixed earlier), ADR move `docs/adr/0001` → `docs/decisions/adr/0009` + decision-log rows 0008/0009 + redirect README + CODEBASE_MAP/REPOSITORY_SUMMARY/`agent-runs-schema.ts`/design-pack-slices repoints, and a `test/node/doc-claims.test.ts` guard (ADR-number uniqueness + gateway/env claims). The bare "ADR-0001" refs needed **no** edits — the move leaves a single 0001 (hexagonal), so they're unambiguous. **DROPPED step 10 (rm `sandbox_runtime/`):** that dir is NOT dead — it is an **untracked, load-bearing local import shim**; `modal-infra/src/{app,images/base,log_config}.py` do `import sandbox_runtime` and the image resolves it via a deliberate symlink (`base.py:184`). Deleting it breaks local `modal deploy`. Completing the rename (modal-infra → `import agent_coordinator_sandbox_runtime`, drop the symlink) is a Modal-side refactor → fold into WS8. **DEFERRED step 11 (branding rename):** `.openinspect/`→`.hooks/` + `OPENINSPECT_BOOT_MODE`→`BOOT_MODE` touch the sandbox runtime baked into Modal images; renaming now diverges the repo from the un-redeployed live runtime — do it with the coordinated Modal redeploy (WS8 + the deferred `modal deploy`).

---

## WS8 — Modal data-plane hygiene — dead code removal, PYTHONPATH reconciliation, endpoint-drift conformance test

**Severity:** 🟡 med · **Effort:** S · **Depends on:** WS3 (repo-image): api_delete_image→api_delete_provider_image fix is a cron/data-layer change; endpoint-drift test from WS8 catches it but WS3 makes the actual rename. WS8 is not blocked by WS3.

**Problem.** The modal-infra package has accumulated dead code: warm_sandbox method (manager.py:670-699) with zero callers; test_web_api.py:91/294/433 reference removed api_warm_sandbox causing AttributeError; functions.py trimmed but docs reference a 162-line version; DEVIATIONS.md stale about api_warm_sandbox and gen_token. PYTHONPATH is set in three places (base.py:87, base.py:234, manager.py:505) with build_sandbox path needing explicit env_vars override. The 8-web-function cap is saturated with zero headroom. No conformance test catches endpoint-name drift between CP callers and web_api.py registrations.

**Root cause.** When api_warm_sandbox was removed from web_api.py (consolidated into api_sandbox_lifecycle), the warm_sandbox() method in manager.py was left as dead code, test_web_api.py was not updated, and DEVIATIONS.md was not reconciled. PYTHONPATH duplication between base.py and manager.py is intentional but fragile. No conformance test enforces CP-Modal endpoint name consistency.

> 🔵 **DECISION NEEDED:** None — purely mechanical dead-code removal, test fix/replacement, plus one new conformance test. All decisions derived from grounded evidence.

**Grounded evidence:**

| Claim | Evidence |
|---|---|
| functions.py is 19 lines with only health_check; 162-line claim is stale | `packages/modal-infra/src/functions.py:1-19` |
| warm_sandbox() at manager.py:670-699 has zero callers in src/ or web_api.py | `packages/modal-infra/src/sandbox/manager.py:670-699; grep warm_sandbox in src/ returns 0` |
| test_web_api.py:91 calls web_api.api_warm_sandbox which does not exist | `packages/modal-infra/tests/test_web_api.py:91` |
| test_web_api.py:294 calls web_api.api_warm_sandbox which does not exist | `packages/modal-infra/tests/test_web_api.py:294` |
| test_web_api.py:433 calls web_api.api_warm_sandbox which does not exist | `packages/modal-infra/tests/test_web_api.py:433` |
| deploy.py triggers src/__init__.py which registers all submodules including gen_token | `packages/modal-infra/deploy.py:12-16; src/__init__.py:4-5` |
| Top-level gen_token.py has own modal.App('gen-token'), not registered by deploy.py (by design) | `packages/modal-infra/gen_token.py:10-12` |
| 8 web endpoints saturate Modal cap: api_create_sandbox, api_sandbox_lifecycle, api_health, api_snapshot_sandbox, api_restore_sandbox, api_build_repo_image, api_validate_environment, api_delete_provider_image | `packages/modal-infra/src/web_api.py (8 @fastapi_endpoint functions)` |
| Only one print() call in modal-infra src/ — cli.py:12. web_api.py uses structured logging | `packages/modal-infra/src/cli.py:12; grep print in src/ returns 1` |
| PYTHONPATH in three places: base.py:87 '/app'; base.py:234 '/app:/opt/agent-venv/lib/python3.12/site-packages'; manager.py:505 same as 234 | `base.py:85-89, base.py:229-237, manager.py:499-506` |
| create_sandbox does NOT set PYTHONPATH in env_vars, relies on image .env — correct | `manager.py:332-345` |
| create_build_sandbox env_vars PYTHONPATH has explicit comment explaining the override | `manager.py:499-506` |
| CP cron calls api_delete_image (repo-image-build.ts:402) vs web_api.py registers api_delete_provider_image (web_api.py:774) | `src/cron/repo-image-build.ts:402; web_api.py:774` |
| DEVIATIONS.md:42 says gen_token not referenced by deploy.py — misleading (src/gen_token IS via __init__.py) | `DEVIATIONS.md:42; deploy.py:12-16; src/__init__.py:4-5` |
| DEVIATIONS.md:89 claims api_warm_sandbox unchanged — actually REMOVED | `DEVIATIONS.md:89; web_api.py has no api_warm_sandbox` |

**Fix steps (ordered):**
1. DELETE warm_sandbox() from manager.py:670-699 (zero callers)
2. REPLACE 3 failing test_web_api.py tests: (a) test_warm_sandbox_missing_auth → test_lifecycle_missing_auth testing api_sandbox_lifecycle with authorization=None→401; (b) test_warm_sandbox_success → test_lifecycle_status_success testing action='status' with mocked get_sandbox_by_id; (c) test_warm_sandbox_wraps_manager_error → test_lifecycle_wraps_manager_error with mocked side_effect
3. UPDATE DEVIATIONS.md:42 to clarify gen_token registration path
4. UPDATE DEVIATIONS.md:89 to state api_warm_sandbox REMOVED
5. ADD test/modal-endpoint-drift.test.ts: declares registry of 8 Modal endpoint names; traverses all CP callers (modal-provider.ts #post, session-do.ts, environments.ts, repo-image-build.ts) asserting every referenced name is in registry; asserts api_delete_image is NOT in registry (lock in fix for repo-image-build.ts:402)
6. ADD comment at manager.py:505 explaining PYTHONPATH override invariant
7. UPDATE AGENTS.md:96 and REPOSITORY_SUMMARY.md:52 to remove api_warm_sandbox from endpoint lists

**Files to touch:** `packages/modal-infra/src/sandbox/manager.py`, `packages/modal-infra/tests/test_web_api.py`, `packages/modal-infra/DEVIATIONS.md`, `test/modal-endpoint-drift.test.ts (NEW)`, `AGENTS.md`, `REPOSITORY_SUMMARY.md`, `docs/gaps-and-issues/2026-06-12-infra-reality-audit.md`

**Conformance tests (e2e proof):**
- test_web_api.py collection passes (3 warm_sandbox tests replaced)
- test/modal-endpoint-drift.test.ts asserts all 8 registered Modal endpoint names match expected registry
- test/modal-endpoint-drift.test.ts asserts api_delete_image is NOT a registered endpoint (future-proofing for repo-image-build.ts:402 fix)
- test/modal-endpoint-drift.test.ts traverses every CP caller site and confirms every referenced endpoint name is in the registry
- DEVIATIONS.md stale claims corrected

**Failure / fault-injection tests:**
- test/modal-endpoint-drift.test.ts fails if a new endpoint is added to web_api.py but not to the registry (fail-closed)
- test/modal-endpoint-drift.test.ts fails if a CP caller starts referencing a non-existent endpoint name (e.g., future typo)
- test_web_api.py auth-gating covers all 7 remaining authenticated endpoints (lifecycle, snapshot, restore, build, validate, delete, create)
- If someone re-introduces api_warm_sandbox to web_api without updating docs or tests, the endpoint-drift test catches it as unregistered

**Risks:**
- Removing warm_sandbox() may break external tooling importing SandboxManager.warm_sandbox (no known consumers; grep confirms zero callers)
- Replacing 3 warm_sandbox tests removes specific coverage (acceptable — method is dead, lifecycle tests cover replacement)
- Endpoint-drift conformance test adds brittleness: every endpoint name change requires updating both web_api.py AND the test registry
- 8-web-function cap means any future web endpoint requires consolidation before adding
- PYTHONPATH duplication creates silent regression risk if a new sandbox-creation method sets env_vars without the venv path

**Acceptance criteria:**
- [ ] warm_sandbox() removed from manager.py (grep returns zero matches)
- [ ] test_web_api.py collects without AttributeError
- [ ] DEVIATIONS.md: no stale claims about api_warm_sandbox or gen_token
- [ ] AGENTS.md and REPOSITORY_SUMMARY.md: api_warm_sandbox removed from listings
- [ ] test/modal-endpoint-drift.test.ts passes on CI

**Execution note (2026-06-12, commit pending).** Done: deleted dead `warm_sandbox()` (zero callers); endpoint-drift guard landed as **`test/node/modal-endpoint-drift.test.ts`** (node lane, not the Workers-pool path the plan named) — it pins the registered 6, asserts every CP caller references a registered endpoint, and that removed names don't resurface in `src/`/`test/`; clarified DEVIATIONS `gen_token` registration; removed `api_warm_sandbox` from AGENTS.md + REPOSITORY_SUMMARY endpoint lists. Already done by WS3: the `test_web_api.py` `warm_sandbox` tests were replaced and the `api_delete_image` caller (`repo-image-build.ts`) was deleted; the `manager.py` PYTHONPATH override comment already exists. **DEFERRED (couples with the un-done Modal redeploy):** completing the `sandbox_runtime` → `agent_coordinator_sandbox_runtime` namespace rename (drop the image symlink + local shim) and the `.openinspect/`→`.hooks/` / `OPENINSPECT_BOOT_MODE` branding rename — both change the sandbox-runtime layout baked into Modal images, so they land together with `modal deploy`, not before. Gates green: modal pytest 172, ruff, node lane 114, typecheck.

---


---

# Red-team pass (2026-06-12) — verified plan revisions

An orchestrated adversarial pass (7 perspective-diverse red-teamers → 30 objections → refute-by-default verification) killed 26 overstated/ungrounded objections and confirmed **4 material** + **5 downgraded-but-real** issues. These AMEND the workstreams above; apply them before executing the named WS.

## Confirmed (must-apply)

### 🔴 MAJOR — AMENDS WS3: WS3 recommended first, but cannot achieve its own conformance criterion 'npm test passes'
- **Problem:** WS3 is recommended to run first (WS5 → WS3 → WS1), but its fix steps never clean up the vitest tests that import the deleted cron file, making 'npm test (vitest) passes' unachievable as scoped.
- **Evidence:** `WS3 fix steps lines 243-254 (docs/MASTER-FIX-PLAN.md) delete src/cron/repo-image-build.ts but NEVER touch test/cron-flag-gate.test.ts or test/cron-scheduled-wiring.test.ts. WS3 'Files to touch' (line 259) lists only Modal-side tests. WS3 conformance tests (line 263) claim 'npm test (vitest) passes — no imports of repo-image-build.ts remain' — but test/cron-flag-gate.test.ts:2 directly imports handleRepoImageCron from the deleted file, and test/cron-scheduled-wiring.test.ts:7 vi.mocks the same module path. vitest fails at MODULE LOAD TIME for both. The cleanup steps live in WS1 steps 12-13 instead. WS3 runs before WS1 per recommended sequence, so the tree is red after WS3.`
- **If executed blindly:** Anyone following the recommended sequence cannot get green vitest after WS3. Blocks CI gating, erodes confidence in the plan. If a dev fudges the test exclusion list to get green, they mask real WS3 failures.
- **PLAN FIX:** Move WS1 steps 12-13 (DELETE test/cron-flag-gate.test.ts, UPDATE test/cron-scheduled-wiring.test.ts) into WS3's fix steps. OR change the recommended sequence to WS5 → WS1 → WS3 (run D1 kill first so test cleanup happens with file deletion). OR declare WS3's conformance criteria honestly: 'vitest passes except for 2 cron tests that WS1 will clean up'.

### 🔴 MAJOR — AMENDS WS1-kill-d1: Deploy pipeline and dev scripts break silently after WS1
- **Problem:** Plan marks steps 14-16 (doctor.ts, db README, cross-file-sync rule) as OPTIONAL, but never mentions `scripts/dev-local.ts:193`, `scripts/setup.ts:164`, or `packages/deploy/src/plan.ts:55` which ALL call `npm run db:migrate:local` or `npm run db:migrate:remote`. After WS1 step 10 removes these npm scripts, `npm run setup` fails (setup.ts:164), `npm run dev:local --migrate` fails (dev-local.ts:193), and the deploy pipeline's `--migrate` flag fails (plan.ts:55). The PLAN's `Risks` section says `"A legacy script or CI step that calls db:migrate:local or db:migrate:remote would fail. Mitigated by removing those scripts from package.json and updating CI if needed"` but never identifies which scripts call them.
- **Evidence:** ``scripts/dev-local.ts:193` (applyMigrations calls `npm run db:migrate:local`); `scripts/setup.ts:164` (step 4 calls `npm run db:migrate:local`); `packages/deploy/src/plan.ts:55` (--migrate flag runs `npm run db:migrate:remote`); `packages/deploy/src/args.ts:75` (--migrate flag declaration); `packages/deploy/test/plan.test.ts:60` (tests the --migrate flag). None of these are in WS1's `Files to touch` list (line 93). Plan step 15 `UPDATE src/db/README.md` is marked OPTIONAL, but even that omits the three executable scripts.`
- **If executed blindly:** Developer onboarding: `npm run setup` (first-run required) crashes with npm script not found. CI/deploy: `acdeploy control-plane --migrate` fails after WS1 lands. Local dev: `npm run dev:local --migrate` fails. Each error manifests as a cryptic "Missing script: db:migrate:local" — unclear to a developer that the script was intentionally removed and the flag is now a no-op.
- **PLAN FIX:** ADD to WS1 Files to touch: `scripts/dev-local.ts`, `scripts/setup.ts`, `packages/deploy/src/plan.ts`, `packages/deploy/src/args.ts`, `packages/deploy/src/types.ts`, `packages/deploy/test/plan.test.ts`. Either remove the D1 migration call and the --migrate flag, or update them to gracefully no-op (log "D1 was removed; --migrate is a no-op") so existing workflows don't error. Make steps 14-16 MANDATORY, not optional: `scripts/doctor.ts` and `.opencode/rules/cross-file-sync.md` touch the same D1 migration surface.

### 🟡 MINOR — AMENDS WS3-repo-image: Modal stale `from D1` comments mislead after cleanup
- **Problem:** Modal manager.py lines 35 and 151 say provider keys "come via user_env_vars from D1" — but `user_env_vars` are sourced from PG tenant secrets via `fetchTenantSecrets` in `sandbox-env.ts:166-194`, not D1. After WS1 kills D1 and WS3 kills repo-image, these comments become permanently misleading doc rot. The plan's WS3 fix steps don't mention updating them.
- **Evidence:** ``packages/modal-infra/src/sandbox/manager.py:35` (`"These come from D1 (user_env_vars)"`); `manager.py:151` ("Tenant-owned provider keys are provided via user_env_vars (from D1)"); `src/do/session/sandbox-env.ts:166-194` (fetchTenantSecrets uses `getPgDb(env.HYPERDRIVE?.connectionString)` — PG, not D1); `src/do/session/sandbox-env.ts:343-355` (`buildSandboxEnvVars` merges userSecrets from PG into `user_env_vars`). Modal `web_api.py:180` receives `user_env_vars=request.get("user_env_vars")` — the comment is the only "from D1" reference; the actual flow passes through PG.`
- **If executed blindly:** Future maintainer reading Modal code sees "from D1" and may incorrectly believe D1 is still a data source. Could misdiagnose a secret-injection bug by looking at the wrong database. Minimal runtime impact since comments don't execute.
- **PLAN FIX:** ADD to WS3 fix steps: Update `packages/modal-infra/src/sandbox/manager.py:35-38` and `manager.py:149-155` to say "from PG (tenant secrets)" instead of "from D1". Also update `packages/modal-infra/src/app.py:43-47` comment ("provider keys ... come via user_env_vars from D1").

### 🟣 BLOCKER — AMENDS WS3: _stream_build_logs shared dependency not preserved — image_builder deletion breaks environment_validator
- **Problem:** Plan deletes image_builder.py entirely (step 5) but environment_validator.py imports and calls _stream_build_logs from it. That function is never extracted or preserved.
- **Evidence:** `packages/modal-infra/src/scheduler/environment_validator.py:47 imports `_stream_build_logs` from `.image_builder`; line 311 calls `await _stream_build_logs(build_handle.modal_sandbox)`. packages/modal-infra/src/scheduler/image_builder.py:103 defines `async def _stream_build_logs`. Plan's WS3 fix step 5 says 'DELETE ... image_builder.py entirely' and risk section only preserves manager.create_build_sandbox, base.agent_runtime_layer, callback.py — omits _stream_build_logs.`
- **If executed blindly:** If WS3 runs before extracting _stream_build_logs, the Modal deploy fails: `ModuleNotFoundError: No module named 'src.scheduler.image_builder'` when __init__.py triggers `from .scheduler import environment_validator` (environment_validator.py:47 import breaks). The environment validator composite-image build path (the intended replacement for repo-image) would fail to deploy.
- **PLAN FIX:** Add step before deleting image_builder.py: EXTRACT `_stream_build_logs` from image_builder.py:103-140 into a shared location (callback.py or a new _build_utils.py). Update environment_validator.py:47 to import from the new location. WS3 risk section must list `_stream_build_logs` as shared infrastructure to preserve.

## Downgraded-but-real (fold in when touching the WS)

### 🟡 WS5: WS5 'harness first' does not block other workstreams and overstates its sequencing role
- **Fix:** Remove 'Recommended sequence: WS5 first' or rephrase to 'WS5 is independent and can run in parallel with any WS.' Remove the duplicate routes/middleware deletion from WS5 step 25 (keep it in WS6 step 4 where the Void-abandonment context lives). Add a caution note: 'WS5 + WS6 both delete routes/middleware/* — coordinate so only one deletes.'

### 🟡 WS1-kill-d1: No prod-D1 state check before binding removal
- **Fix:** ADD pre-WS1 step: run `wrangler d1 execute agent-coordinator-db --command="SELECT 'user' as tbl, count(*) as cnt FROM user UNION ALL SELECT 'session', count(*) FROM session UNION ALL SELECT 'account', count(*) FROM account UNION ALL SELECT 'organization', count(*) FROM organization"` to confirm D1 has zero auth rows. If non-zero, ADD an explicit D1→PG data-migration step BEFORE removing the binding. Require the output to be reviewed and acknowledged in the PR.

### 🟡 WS2: /children spawn has no depth cap or credential narrowing — resource exhaustion and privilege amplification
- **Fix:** (1) Add a hard `MAX_SPAWN_DEPTH` (e.g., 3) enforced in the DO-side `handleSpawnChild` handler. Reject spawns at `spawn_depth >= MAX_SPAWN_DEPTH` with 403. (2) Each child MUST get its OWN fresh `SANDBOX_AUTH_TOKEN` (crypto.randomUUID pair), not the parent's token. The existing `generateAuthToken` pattern at `src/do/session-do.ts:2195-2201` proves this pattern. (3) The child's `user_env_vars` MUST be re-resolved from Postgres secrets (`fetchTenantSecrets`), NOT copied from the parent's merged env — invariant #5 requires 'Credentials are re-derived per spawn, never trusted from a snapshot.' (4) The child's model gateway key should be re-minted for the child's scope, not inherited.

### 🟡 WS4: ALLOWED_ORIGINS moved to secret but omitted from env validator — silent frontend outage on missing secret
- **Fix:** Add ALLOWED_ORIGINS to the env validator's required list in WS4-F6. The validator should check that `ALLOWED_ORIGINS` is non-empty AND that it contains at least one production origin (not just localhost). The deploy preflight step (WS4-F7, `wrangler secret list` check in `packages/deploy/src/preflight.ts`) must also verify ALLOWED_ORIGINS is present. For rolling deploys: make the validator log-only for the first 60s (as the plan already mentions for the general env-validator), and document that the old worker keeps serving until the new one picks up the secret.

### 🟡 WS1: WS1 deletes the only behavioral gated-cron test pattern with no replacement governance for recurring invariant
- **Fix:** Add a governance rule or tripwire: 'any file with a kill-switch flag (pattern: *_ENABLED or *_DISABLED) must have a corresponding test that proves the gate works (flag=0→no-op, flag=1→reaches data layer).' Document this as a cross-file-sync invariant in .opencode/rules/ alongside the existing rules. Alternatively, keep the cron-flag-gate test as a pattern template even after deleting the handler.

## Revised execution order (red-team-corrected)
The original 'WS5 → WS3 → WS1' leaves a RED TREE after WS3 (cron test imports). Corrected:

1. **WS5** (independent; stand up the harness) — can also run fully parallel.
2. **WS3 + WS1 as ONE merged cut** — they share `src/cron/repo-image-build.ts`, `src/index.ts` (cron import+handler), `wrangler.jsonc` (cron trigger), AND the cron test cleanup (`test/cron-flag-gate.test.ts`, `test/cron-scheduled-wiring.test.ts`). Do the repo-image delete + D1 kill + test cleanup in a single green commit so the tree is never red between them. **First** extract `_stream_build_logs` (the blocker).
3. **WS2 / WS4 / WS6 / WS7 / WS8** in parallel after.

> Net: WS1 and WS3 are no longer independent phases — merge their overlapping steps; the only safe boundary is 'repo-image + D1 gone, all cron tests cleaned, _stream_build_logs preserved, green vitest' in one commit.
