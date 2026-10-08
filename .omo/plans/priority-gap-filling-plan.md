# Priority Gap-Filling Plan

> **TL;DR**: Close the highest-leverage gaps between the design pack and current codebase. The full gap analysis is at `.sisyphus/drafts/next-steps/ideal-infrastructure-gap-analysis.md`. BYOK excluded per directive.
>
> **Design docs**: `docs/design/background-agent-platform/` (target), `docs/design/agent-architecture-review/` (as-built gap analysis)
>
> **Current state**: `.sisyphus/current-work-status.json`, `docs/design/background-agent-platform/CURRENT-STATE-secrets-scopes-environments.md`
>
> **Deliverables**: 6 phases of prioritized work — security wins → key hardening → env runtime → public API → provider adapter → governance
>
> **Effort**: XXL (6 phases, ~10-16 weeks total)
>
> **Parallel**: YES — Phases 0, 1+2 (parallel), 3+5 (parallel)
>
> **Critical Path**: Phase 0 (security wins) is prerequisite-free → Phase 1 (key hardening) + Phase 2 (env runtime) in parallel → Phase 3 (public API) depends on 1 → Phase 4 (provider adapter) depends on 2+3.3 → Phase 5 (observability) parallel with 3-4 → Phase 6 (advanced) depends on all.

## Context

Based on exhaustive analysis of all 59 design files across both design directories, the current `CURRENT-STATE-secrets-scopes-environments.md` audit, and the `gaps-and-risks.md` assessment. The full gap map is in the companion draft at `.sisyphus/drafts/next-steps/ideal-infrastructure-gap-analysis.md`.

### Codebase Findings (re-verified 2026-06-02)

- 43 of 59 design files describe subsystems that are **PARTIAL** or **NOT BUILT**
- 7 subsystems are fully **DONE** (frontend, scopes 12-enum, auth core, Phase 4 secret scope model, durable runs, run history page)
- The most costly gap: **environment profiles have zero runtime effect** (`doSpawn` ignores them)
- The most dangerous gap: **no key restrictions/limits** — any valid key has full org power
- The highest-leverage gap: **no positive debug gate + incomplete audit** — hours of work, high impact
- The largest unstarted subsystem: **SandboxProvider adapter** (Slice 7)
- The most valuable missing surface: **public API** (`/v1/agent-runs`)

### Parallelizability

| Phase | Parallel | Notes |
|-------|----------|-------|
| Phase 0 | YES (5 items, all independent) | All touch different files |
| Phase 1 + 2 | YES | Key hardening (auth.ts/index.ts) vs env runtime (session-do.ts/Modal) |
| Phase 3 + 5 | YES | Public API (new routes) vs observability (audit/billing layer) |
| Phase 4 | NO (sequential) | Adapter → contract → lifecycle |
| Phase 6 | PARTIAL (some sequential) | Eval→memory→R2→OTel→autodiscovery→docker |

### File Contention Map

| File | Phases | Risk |
|---|---|---|
| `src/index.ts` | 0.2, 0.4, 1.2, 2.1, 3.1, 5.3 | HIGH — use feature flags or phased routes |
| `src/do/session-do.ts` | 2.1, 4.1, 4.2 | HIGH — adapter extraction is final shape |
| `src/lib/auth.ts` | 1.1, 1.3 | LOW |
| `src/lib/permissions.ts` | 1.1, 1.2 | LOW |
| `src/db/app-schema.ts` | 0.5, 2.2, 2.3 | LOW |
| `src/lib/secret-repo.ts` | 0.5, 2.3 | LOW |

---

## Phase 0 — Small Security Wins (Highest Leverage)

Smallest effort, highest security impact. All 5 items are parallel-safe.

### 0.1 Positive debug-action gate (TINY — ~30 min)

- **What**: Flip `debug-action-gate.ts` from negative check (relies on absence of `ALLOW_LOCAL_ORIGIN`) to positive check (`ENVIRONMENT==='production'` or explicit `DEBUG_ACTIONS_ENABLED`)
- **Why**: Current gate is config-fragile; safety depends on a var staying absent
- **File**: `src/lib/debug-action-gate.ts` + `wrangler.jsonc` (assert the var)
- **Ref**: `gaps-and-risks.md` item 2, `recommended-next-slices.md` Slice 2

### 0.2 Wire 5 more audit event classes (SMALL — ~2 hrs)

- **What**: Wire `AuditActions.SECRET_CREATED`, `RUN_CREATED`, `SANDBOX_STARTED`, `KEY_CREATED`, `APPROVAL_GRANTED` to `audit.log()`
- **Why**: `AuditActions` constants defined but unused; only 4 of 11 event classes wired
- **Files**: `src/index.ts` (secret create/DELETE, key create, approval), `src/do/session-do.ts` (run create, sandbox start)
- **Ref**: `09-observability/audit-and-compliance.md`, `gaps-and-risks.md` item on audit

### 0.3 Toggle repo entitlement from shadow to enforce (TINY — ~30 min)

- **What**: Set `ENTITLEMENT_ENFORCE='enforce'` default or document the toggle decision
- **Why**: Check exists (`isRepoEntitled`, `index.ts:1108`, `session-do.ts:1691`); currently defaults to shadow (audit-only)
- **File**: `src/lib/repo-entitlement.ts`
- **Ref**: `gaps-and-risks.md` item on entitlement, Slice 1

### 0.4 Thread teamId through resolveContext (SMALL — ~2 hrs)

- **What**: Wire `session.activeTeamId` as 4th arg at the 3 `resolveContext` call sites in `src/index.ts` (~line 297, 344, 889) + add `teamId` to `Variables`
- **Why**: Cheapest unblocker for team-scoped secrets end-to-end; validation already exists in `resolveContext.withTeam()`
- **Files**: `src/index.ts`, `src/lib/resolve-context.ts`
- **Ref**: `CURRENT-STATE` recommended step 1, `current-work-status.json` open item

### 0.5 Add secret lifecycle status column (SMALL — ~3 hrs)

- **What**: Add nullable `status` column (`active/disabled/revoked`) to `tenant_secret` + filter in `secret-repo.ts` reads (default `active`) + increment `key_version` on update
- **Why**: Disable/revoke without delete; smallest slice of the design's versions/lifecycle
- **Files**: `src/db/app-schema.ts`, `src/lib/secret-repo.ts`, new migration
- **Ref**: `CURRENT-STATE` recommended step 4

---

## Phase 1 — API Key Hardening

Depends on Phase 0.3 (entitlement enforced as precondition for key restrictions).

### 1.1 restrictions_json + limits_json on API keys (MEDIUM — ~1 week)

- **What**: Add `restrictions_json` (repo allowlist, env restriction, agent-mode, model-route, approval-bypass, production-secrets, IP allowlist) and `limits_json` (per-run budget, concurrency cap) to the API key model. Wire to Better Auth apikey metadata or sidecar D1 table. Enforce at spawn.
- **Files**: `src/lib/auth.ts`, `src/db/auth-schema.ts`, `src/index.ts` (self-mint + spawn), new migration
- **Ref**: `03-api-keys/key-scopes-and-restrictions.md`, `03-api-keys/api-key-system-design.md`

### 1.2 Ordered run-creation safety gate (MEDIUM — ~1 week)

- **What**: Implement `checklists/run-creation-safety-checklist.md` steps as a function invoked before `doSpawn`: scopes → repo → environment → budget → secret allowlist → run contract. Fail-closed.
- **Files**: `src/index.ts` (POST /api/sessions spawn path), new `src/lib/run-safety-gate.ts`
- **Ref**: `checklists/run-creation-safety-checklist.md`, `03-api-keys/api-key-spawn-flow.md`

### 1.3 Key lifecycle states + revocation cascade (MEDIUM — ~1 week)

- **What**: Add suspended/revoked support (key states: active/suspended/expired/revoked). Revocation cascade: block new runs → cancel active runs → revoke child tokens → audit event.
- **Files**: `src/lib/auth.ts`, `src/index.ts`, `src/do/session-do.ts`, new route(s)
- **Ref**: `03-api-keys/key-lifecycle-and-incident-response.md`

---

## Phase 2 — Environment Runtime Effect

Independent of Phase 1 — can run in parallel.

### 2.1 doSpawn reads environment_profile (MEDIUM — ~1 week)

- **What**: Thread `environment_profile_id` from session record → `doSpawn` reads the profile → sends `base_image`/`setup`/`repo_image_id` to Modal. Wire the `use` RBAC action.
- **Files**: `src/do/session-do.ts`, `src/index.ts`, `src/lib/modal.ts`
- **Ref**: `06-environments-and-docker/environment-profiles.md`, `environments-implementation-plan.md`

### 2.2 Warm repo-images table + cron (MEDIUM — ~1 week)

- **What**: Create `repo_images` table in `src/db/app-schema.ts`. Fix `src/cron/repo-image-build.ts` (reads wrong DB). Wire scheduled export in `index.ts`. Build-completion callback.
- **Files**: `src/db/app-schema.ts`, `src/cron/repo-image-build.ts`, `src/index.ts`, new migration
- **Ref**: `06-environments-and-docker/environment-profiles.md`, `environments-implementation-plan.md` WS0/WS1/WS3

### 2.3 Environment-scoped secrets (SMALL — ~3 hrs)

- **What**: Wire `environment_profile.id` as a scope_id in the existing `tenant_secret` scope tuple. The FK and column are documented in app-schema.ts:184; implement the resolution path.
- **Files**: `src/db/app-schema.ts`, `src/lib/secret-repo.ts`, `src/index.ts`
- **Ref**: conceptual-schema.md, app-schema.ts:184 comment

---

## Phase 3 — Public API + Webhook Surface

Depends on Phase 1.2 (safety gate exists).

### 3.1 Public API surface (MEDIUM — ~1-2 weeks)

- **What**: `POST /v1/agent-runs`, `GET /v1/agent-runs/:id`, `GET /v1/agent-runs/:id/events`, `POST /v1/agent-runs/:id/cancel`, `POST /v1/approvals/:id/approve|reject`, `GET /v1/repos`, `GET /v1/environments`, `GET /v1/model-routes`, `POST /v1/api-keys`, `GET /v1/api-keys`, `DELETE /v1/api-keys/:id`
- **Files**: `src/index.ts` (new routes), `src/lib/api-router.ts` (optional separation)
- **Ref**: `11-api-surface/public-api.md`, `03-api-keys/api-key-spawn-flow.md`

### 3.2 Webhook system (MEDIUM — ~1 week)

- **What**: Webhook CRUD (create/list/delete endpoints), delivery service (HTTP POST to URL), retry with backoff, HMAC signing, delivery logs, disable on repeated failure.
- **Files**: `src/lib/webhook-delivery.ts`, `src/db/pg/schema.ts` (webhook endpoints), new routes
- **Ref**: `11-api-surface/webhooks.md`

### 3.3 Run-scoped credential model (SMALL — ~1 day decision + ~3 days impl)

- **What**: Decide what replaces the LiteLLM virtual key for run-scoped credentials. Options: (a) keep virtual keys but wire pass-through, (b) define a first-class `run_credential` model in D1/PG that wraps multiple credential types, (c) signed run token with embedded credential refs. Then implement.
- **Files**: ADR + `src/do/session-do.ts`, `src/lib/litellm.ts`
- **Ref**: `04-secrets-byok-litellm/byok-and-litellm.md`, `current-work-status.json` (run-scope story in flux)

---

## Phase 4 — SandboxProvider Adapter

Depends on Phase 2 (env profiles) + ideally Phase 3.3 (contract design).

### 4.1 SandboxProvider interface (LARGE — ~2 weeks)

- **What**: Extract `create/sendCommand/stop/destroy/getStatus` interface. Modal adapter as first implementation. Refactor `doSpawn` to use the interface.
- **Files**: `src/lib/sandbox-provider/types.ts`, `src/lib/sandbox-provider/modal-adapter.ts`, `src/do/session-do.ts`
- **Ref**: `05-sandboxes-and-agent-controller/provider-adapters.md`, Slice 7

### 4.2 Signed AgentRunContract (MEDIUM — ~1 week)

- **What**: Copy the Zod schema from `agent-run-contract` skill into `src/lib/agent-run-contract.ts`. Build at spawn, sign with control plane secret, verify on bootstrap. Pass reference + token to sandbox.
- **Files**: `src/lib/agent-run-contract.ts`, `src/do/session-do.ts`, `packages/sandbox-runtime/src/bridge.py`
- **Ref**: `12-data-models/run-contracts.md`, `templates/agent-run-contract.example.json`

### 4.3 Full sandbox lifecycle + cleanup (MEDIUM — ~1 week)

- **What**: Add missing states (`queued`, `allocating`, `booting`, `awaiting_approval`, `cleanup_pending`, `destroyed`). Wire credential revocation on cleanup. Heartbeat monitoring.
- **Files**: `src/do/session-do.ts`, `src/lib/sandbox-provider/types.ts`
- **Ref**: `05-sandboxes-and-agent-controller/sandbox-lifecycle.md`

---

## Phase 5 — Observability & Governance

Parallel with Phases 3-4.

### 5.1 Per-key usage attribution (SMALL — ~2 hrs)

- **What**: Add `api_key_id` to `provider_usage` events. Currently keyed by org/session only.
- **Files**: `src/db/app-schema.ts`, `src/do/session-do.ts`
- **Ref**: `09-observability/billing-and-metering.md`

### 5.2 Billing rollup (MEDIUM — ~1 week)

- **What**: Aggregate usage per tenant/key/month. Rollup table in PG (or D1 if PG not yet). Query endpoint.
- **Files**: `src/db/pg/schema.ts`, new routes
- **Ref**: `09-observability/billing-and-metering.md`

### 5.3 Internal Agent API (MEDIUM — ~1 week)

- **What**: `/internal/runs/:id/bootstrap` endpoint authenticated by run token. Returns: run contract, model gateway URL, LiteLLM virtual key, GitHub token ref, environment profile, policies, event stream config.
- **Files**: `src/index.ts`
- **Ref**: `11-api-surface/internal-agent-api.md`

---

## Phase 6 — Advanced Governance

Depends on Phases 0-5. The capstone work.

### 6.1 Eval system (LARGE — ~2-3 weeks)
- eval_definitions, eval_runs, rubric/command/security evals, UI verdict cards, quality gates
- Ref: `08-evals/eval-system.md`, `08-evals/quality-gates.md`

### 6.2 Memory/policy/skill model (MEDIUM — ~1-2 weeks)
- Propose→approve→durable memory flow. Policy enforcement at spawn.
- Ref: `07-storage-memory-policies-skills/memory-policy-skill-model.md`

### 6.3 R2 artifact storage + retention (MEDIUM — ~1 week)
- Bind R2, store logs/diffs/patches, retention policy configuration
- Ref: `07-storage-memory-policies-skills/storage-architecture.md`, artifact-retention.md

### 6.4 OTel trace structure (MEDIUM — ~1 week)
- trace_id/span_id through event model, span hierarchy
- Ref: `09-observability/otel-and-events.md`

### 6.5 Autodiscovery agents (LARGE — ~2 weeks)
- Detective/Builder/Verifier for environment profiles
- Ref: `06-environments-and-docker/environment-autodiscovery.md`

### 6.6 Docker image strategy (MEDIUM — ~1 week)
- Digest-pinned base images, sidecar/workspace split
- Ref: `06-environments-and-docker/docker-image-strategy.md`

---

## Final Verification

Pass criteria for each phase:

### Phase 0
- [ ] Debug actions 404 in production even if `ALLOW_LOCAL_ORIGIN` mistakenly set
- [ ] 5 new audit event classes write `audit_log` rows with actor + org
- [ ] Repo entitlement hard-denies unentitled repos by default
- [ ] `AppContext.teamId` populated from session in production
- [ ] Secrets can be disabled/revoked without delete

### Phase 1
- [ ] Keys have restrictions + limits enforced at spawn
- [ ] Run-creation safety gate runs before `doSpawn` and fails closed
- [ ] Key revocation cascade blocks new runs, cancels active runs, writes audit

### Phase 2
- [ ] `doSpawn` reads environment_profile and threads base_image/repo_image_id to Modal
- [ ] Warm image builds work through cron + callback
- [ ] Environment-scoped secrets resolve through the scope tuple

### Phase 3
- [ ] `/v1/agent-runs` accepts API key auth, passes safety gate, spawns run
- [ ] Webhooks deliver on run status transitions with retry
- [ ] Run-scoped credential model decided and implemented

### Phase 4
- [ ] Second provider (even stub) compiles against `SandboxProvider` interface
- [ ] AgentRunContract signed at spawn, verifiable at bootstrap
- [ ] Full sandbox lifecycle states + credential cleanup

### Phase 5
- [ ] Usage events attributed to API key
- [ ] Billing rollup queryable per tenant
- [ ] Internal Agent API `/internal/runs/:id/bootstrap` works

### Phase 6
- [ ] Eval system produces verdicts with UI
- [ ] Memory/policy/skill propose→approve flow works
- [ ] R2 stores artifacts with retention
- [ ] OTel traces through event stream
- [ ] Autodiscovery can detect repo setup
- [ ] Docker images digest-pinned
