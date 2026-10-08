# Ideal Infrastructure & Gap Analysis — Agent Coordinator

> Generated: 2026-06-02 | BYOK excluded per directive | All references to `docs/design/background-agent-platform/` unless noted

## Purpose

This document defines the **complete target infrastructure** (what "done" looks like when every design doc is implemented), then maps every architecture file to its build status. From this foundation, it derives a **priority-ordered implementation plan**.

---

## Part 1: Ideal Infrastructure (Without BYOK)

The completed system has **six fully-operational subsystems**, each independently demoable.

### 1. Identity & Multi-Tenant Auth

**Target state:** Every request arrives as a fully-resolved `(userId, organizationId, teamId, role)` tuple, enforced at the framework level.

- Better Auth with orgs, teams, members, invitations — **DONE**
- `resolveContext` threads `activeTeamId` from session — **DONE** (2026-06-02): wired at the two `requireAuth` call sites (`index.ts:302` Bearer fast-path, `:349` full session); both `c.set("teamId", ctx.teamId ?? null)`. The 3rd site (`:894`) is a session-ownership helper using locals — no team needed. **Fail-closed (intended):** a stale `session.activeTeamId` (team deleted / membership revoked) now 403s all authed requests for that user until they switch/clear the active team.
- RBAC `requireCapability` enforced on ALL routes (session, run, secret, environment, key, audit) — **PARTIAL** (only secret + environment routes gated)
- Team membership auto-provisioning on org join — **NOT DONE**
- No divergent personal-workspace creation paths — **NOT DONE** (race condition between auth.ts hook and resolveContext)

**Design refs:** `01-product/actor-map.md`, `10-security/permission-model.md`, `12-data-models/conceptual-schema.md`

### 2. API Key System (Least-Privilege)

**Target state:** Every key carries scopes, restrictions, limits, and an enforced lifecycle. Keys are least-privilege by default. An ordered safety gate runs before every spawn.

- 12 scopes enforced (`sessions:*`, `runs:*`, `secrets:*`, `audit:read`, `environments:*`, `keys:mint`) — **DONE**
- Self-mint endpoint with default scopes (no secrets/audit/keys) — **DONE**
- Mandatory expiry (90-day default) — **DONE**
- Missing: `restrictions_json` (repo allowlist, env restriction, agent-mode, model-route) — **NOT DONE**
- Missing: `limits_json` (per-run budget, concurrency cap) — **NOT DONE**
- Missing: Ordered run-creation safety gate (scope → repo → environment → budget → secrets → contract → credentials) — **NOT DONE**
- Missing: Key lifecycle states (active/suspended/expired/revoked) — **NOT DONE**
- Missing: Key templates (read-only, draft PR, CI repair, eval runner) — **NOT DONE**
- Missing: Key revocation cascade (→ cancel runs → revoke tokens → audit) — **NOT DONE**
- Missing: GitHub-action scopes (`repos:*`, `approve`, `evals:*`) — **NOT DONE**

**Design refs:** `03-api-keys/api-key-system-design.md`, `03-api-keys/key-scopes-and-restrictions.md`, `03-api-keys/api-key-spawn-flow.md`, `03-api-keys/key-lifecycle-and-incident-response.md`

### 3. Secret Management (Scoped + Governed)

**Target state:** Secrets have a 6-level scope hierarchy, value versioning, access policies, lifecycle status, and minimal runtime injection. Ciphertext lives in an external vault; D1 holds metadata only.

- Per-tenant AES-GCM encryption — **DONE**
- Scope tuple `(scope_type, scope_id, exclusions)` — **DONE** (Phase 4)
- Scope-precedence resolver `getEffectiveSecrets` (org→team→repo→environment→user→run) — **DONE** (Phase 4)
- Secret value versioning + rollback — **DONE** (Phase 4)
- Access-policy allowlist enforcement — **DONE** (Phase 4 follow-up #1): per-capability allowlist narrowing at the runtime-injection path; spawn threads `[user, role, team]` principals into `getEffectiveSecrets`.
- Team/environment scope **resolution + spawn threading** — **DONE** (Phase 4 follow-up #3): `session.team_id`/`environment_profile_id` persisted + carried `POST /api/sessions → /init → getSession → fetchTenantSecrets`, so team/env-scoped rows resolve into a run.
- Write path for non-org/repo scopes — **DONE** (2026-06-02): `set()` takes `scope:{type,id}` and upserts on the full scope tuple (also fixes a latent org/team same-key collision bug); `PUT /api/secrets/:key?scope=team|environment|user&scope_id=<id>` validates the id belongs to the org (run-scope rejected, `?repo=`+`?scope=` rejected). team/environment/user secrets are now creatable AND resolvable end-to-end.
- Missing: External vault split (ciphertext still in D1) — **NOT DONE**
- Missing: Lifecycle status column (active/disabled/revoked) — **NOT DONE** (but small)
- Missing: MCP `env`/`headers` secret-shaped value protection — **NOT DONE**
- Missing: Broader redaction (DB URLs, `.env` lines, reverse-lookup) — **NOT DONE**
- Missing: `PROVIDER_API_KEYS` dynamic (currently hardcoded 10-entry set) — **NOT DONE**
- Missing: Run-scoped credential model (LiteLLM key being dropped, needs replacement plan) — **NOT DONE**

**Design refs:** `04-secrets-byok-litellm/secrets-management.md`, `12-data-models/conceptual-schema.md`

### 4. Environment Profiles (Full Lifecycle)

**Target state:** Repos have validated environment profiles that actually affect how runs execute. Warm images are pre-built. Autodiscovery detects setup. Validation drives `_issue` writing.

- `environment_profile` / `_version` / `_issue` tables + CRUD + API + SDK + page — **DONE**
- Org/team filtering — **DONE**
- Missing: `doSpawn` reads the profile and threads `base_image`/`setup` to Modal — **NOT DONE** (THE CORE GAP)
- Missing: Warm `repo_images` table + build-completion callback — **NOT DONE**
- Missing: Autodiscovery agents (Detective/Builder/Verifier) — **NOT DONE**
- Missing: Validation runs writing `_issue` + flipping `validationStatus` — **NOT DONE**
- Environment-scoped secrets (binding to `environment_profile.id`) — **DONE** (2026-06-02): create via `PUT /api/secrets/:key?scope=environment&scope_id=<profileId>` (profile existence/ownership validated); the run carries `environment_profile_id` and `getEffectiveSecrets` resolves the `environment` scope, so they inject at spawn.
- Missing: Docker image strategy (digest-pinned bases, sidecar/workspace split) — **NOT DONE**

**Design refs:** `06-environments-and-docker/environment-profiles.md`, `06-environments-and-docker/environment-autodiscovery.md`, `06-environments-and-docker/docker-image-strategy.md`

### 5. Sandbox Provider Abstraction

**Target state:** The control plane talks to sandboxes through a `SandboxProvider` interface. Modal is the first adapter. The spawn path has zero Modal-specific code outside the adapter.

- Missing: `SandboxProvider` interface (`create/sendCommand/stop/destroy/getStatus`) — **NOT DONE** (Slice 7)
- Missing: Modal adapter extracted from `session-do.ts` — **NOT DONE**
- Missing: Agent Controller service (heartbeat, orphan cleanup, lifecycle transitions) — **NOT DONE**
- Missing: Signed `AgentRunContract` (Zod schema in skill, not in `src/lib`, not built/signed/verified) — **NOT DONE**
- Missing: Full sandbox lifecycle states (`queued`→`allocating`→`booting`→`running`→`awaiting_approval`→`cleanup_pending`→`destroyed`) — **NOT DONE**
- Missing: Command channel approval commands (`approve`/`reject`/`run_command`) — **NOT DONE**
- Missing: Warm/snapshot/restore wired (endpoints exist in Modal, unwired from control plane) — **NOT DONE**

**Design refs:** `05-sandboxes-and-agent-controller/provider-adapters.md`, `05-sandboxes-and-agent-controller/agent-controller.md`, `05-sandboxes-and-agent-controller/sandbox-lifecycle.md`, `05-sandboxes-and-agent-controller/command-channel.md`, `12-data-models/run-contracts.md`

### 6. Governance & Observability

**Target state:** Every action is audited, every cost is attributed, runs are evaluated, and the system is observable end-to-end.

- Durable run records + events in Postgres — **DONE** (Slice 4)
- Run History page with costs — **DONE** (Slice 5)
- Missing: Full audit coverage (all 11+ event classes wired) — **NOT DONE** (only 4 of 11)
- Missing: Positive debug-action gate — **NOT DONE** (currently negative check)
- Missing: Per-key usage attribution — **NOT DONE**
- Missing: Public API surface (`/v1/agent-runs`, etc.) — **NOT DONE**
- Missing: Webhook system — **NOT DONE**
- Missing: Internal agent API (`/internal/runs/:id/bootstrap`) — **NOT DONE**
- Missing: Eval system (rubric/command/security evals, quality gates) — **NOT DONE** (Phase 10)
- Missing: Memory/policy/skill model (propose→approve write flow) — **NOT DONE**
- Missing: R2 artifact storage (logs, diffs, patches, screenshots) — **NOT DONE**
- Missing: OTel trace structure + event spans — **NOT DONE**
- Missing: Billing rollup + metering — **NOT DONE**

**Design refs:** `09-observability/audit-and-compliance.md`, `09-observability/billing-and-metering.md`, `09-observability/otel-and-events.md`, `08-evals/eval-system.md`, `08-evals/quality-gates.md`, `07-storage-memory-policies-skills/*`, `11-api-surface/*`

---

## Part 2: Complete File-by-File Gap Map

Every file in the design pack, mapped to build status. This is the exhaustive reference.

| # | Design File | Status | What's Built | Gap |
|---|---|---|---|---|
| **00-overview/** | | | | |
| 1 | `executive-summary.md` | REFERENCE | — | — |
| 2 | `glossary.md` | REFERENCE | — | — |
| 3 | `system-context.md` | REFERENCE | — | — |
| **01-product/** | | | | |
| 4 | `actor-map.md` | REFERENCE | — | — |
| 5 | `demo-wow-moments.md` | REFERENCE | — | — |
| 6 | `product-thesis.md` | REFERENCE | — | — |
| 7 | `user-pain-before-after.md` | REFERENCE | — | — |
| 8 | `page-flows/*` (6 files) | REFERENCE | Chat workspace exists, other pages routed | Run Detail diff viewer is placeholder |
| **02-architecture/** | | | | |
| 9 | `reference-architecture.md` | PARTIAL | Stack exists (CF Workers, BA, D1, PG, LiteLLM, Modal) | No SandboxProvider adapter, no Agent Controller |
| 10 | `backend-control-plane.md` | PARTIAL | Auth, tenant, secrets, runs, events, audit (partial) | No budgets, no provider adapters, no webhooks |
| 11 | `cloudflare-stack.md` | PARTIAL | Workers, D1, DOs, PG (Hyperdrive) in use | No R2, no Queues |
| 12 | `frontend-vite-react.md` | DONE | Vite/React, event-driven UI, 5 pages routed | — |
| 13 | `postgres-and-d1-data-boundary.md` | PARTIAL | PG owned: agent_runs/events/approvals | Secret metadata, installs, envs still in D1 |
| **03-api-keys/** | | | | |
| 14 | `api-key-system-design.md` | PARTIAL | Better Auth apikey plugin, 12 scopes, self-mint | No restrictions_json/limits_json, no key templates |
| 15 | `key-scopes-and-restrictions.md` | PARTIAL | 12 scopes exist, `requireScope` enforced | No repos:*, approve, evals:* scopes |
| 16 | `api-key-spawn-flow.md` | PARTIAL | Steps 1-3 (verify key, resolve tenant, check status) | Steps 4-13 (scopes, restrictions, budgets, contract, tokens) |
| 17 | `key-lifecycle-and-incident-response.md` | NOT BUILT | Expiry exists | No suspension, revocation cascade, leak response |
| **04-secrets-byok-litellm/** | | | | |
| 18 | `secrets-management.md` | DONE (Phase 4) | Scope tuple, versions, policies, precedence, encryption | External vault split, run-need-inject, broader redaction |
| 19 | `byok-and-litellm.md` | PARTIAL | Gateway exists, virtual-key mint+revoke | Raw BYOK still injected by default (v1 choice) |
| 20 | `model-routing-policy.md` | NOT BUILT | — | No routing policies, no role→model mapping |
| **05-sandboxes-and-agent-controller/** | | | | |
| 21 | `provider-adapters.md` | NOT BUILT | — | Modal hardwired, no SandboxProvider interface (Slice 7) |
| 22 | `agent-controller.md` | NOT BUILT | — | No heartbeat monitor, orphan cleanup, lifecycle mgmt |
| 23 | `sandbox-lifecycle.md` | PARTIAL | States: running, completed, failed, timed_out | Missing queued, allocating, booting, awaiting_approval, cleanup_pending |
| 24 | `command-channel.md` | PARTIAL | start, cancel, ack flow exists | Missing approve, reject, run_command commands |
| **06-environments-and-docker/** | | | | |
| 25 | `environment-profiles.md` | PARTIAL | Tables + CRUD + API + SDK + page | **Zero runtime effect** (doSpawn never reads profile) |
| 26 | `environment-autodiscovery.md` | NOT BUILT | — | No Detective/Builder/Verifier agents |
| 27 | `docker-image-strategy.md` | NOT BUILT | — | No digest-pinning, no sidecar model |
| **07-storage-memory-policies-skills/** | | | | |
| 28 | `storage-architecture.md` | NOT BUILT | — | No R2, no virtual filesystem |
| 29 | `memory-policy-skill-model.md` | NOT BUILT | — | No propose→approve memory flow |
| 30 | `artifact-retention.md` | NOT BUILT | — | No retention policy, no artifact storage |
| **08-evals/** | | | | |
| 31 | `eval-system.md` | NOT BUILT | — | No eval_definitions, eval_runs, verdicts (Phase 10) |
| 32 | `quality-gates.md` | NOT BUILT | Repo entitlement check runs pre-spawn | No pre-run, during-run, pre-PR, post-run quality gates |
| **09-observability/** | | | | |
| 33 | `audit-and-compliance.md` | PARTIAL | Audit table exists, 4 of 11 events wired | 7 event classes unaudited; no trace_id in audit |
| 34 | `billing-and-metering.md` | NOT BUILT | provider_usage tracked per session | No per-key attribution, no billing rollup |
| 35 | `otel-and-events.md` | NOT BUILT | — | No OTel trace structure, no span model |
| **10-security/** | | | | |
| 36 | `permission-model.md` | PARTIAL | 3 of 9 layers (identity, tenant, scope+RBAC partial) | 6 layers unbuilt (policy, env, mode, command, approval) |
| 37 | `security-threat-model.md` | REFERENCE | — | — |
| 38 | `edge-cases-and-failure-modes.md` | REFERENCE | — | — |
| **11-api-surface/** | | | | |
| 39 | `public-api.md` | NOT BUILT | — | No /v1/ endpoints, no public API surface |
| 40 | `internal-agent-api.md` | NOT BUILT | — | No /internal/runs/:id/bootstrap/events/commands |
| 41 | `webhooks.md` | NOT BUILT | — | No webhook delivery system |
| **12-data-models/** | | | | |
| 42 | `conceptual-schema.md` | PARTIAL | agent_runs, events, approvals, tenant_secret (+versions/policies), env_profiles, teams | Missing: api_key_usage, model_usage, eval_* tables |
| 43 | `run-contracts.md` | NOT BUILT | Schema in agent-run-contract skill only | Not in src/lib, not built/signed/verified |

---

## Part 3: Priority Implementation Plan

### Ranking Principles

1. **Security must-fixes first** (stop active bleeding)
2. **Foundational seams** (unblock everything downstream)
3. **Product surfaces** (make the governance value visible)
4. **Advanced governance** (evals, memory, webhooks, billing)

Items **excluded per directive**: BYOK-specific work (raw key stripping from sandbox, BYOK UI). The gateway infra itself is built and stays.

### Phase 0: Small Security Wins (Hours)
*Parallel safe — no file conflicts.*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 0.1 | **Positive debug-action gate** — flip `debug-action-gate.ts` to `ENVIRONMENT==='production'` or explicit `DEBUG_ACTIONS_ENABLED` | Tiny | `gaps-and-risks.md` item 2 | Current gate is config-fragile (safety depends on var staying absent) |
| 0.2 | **Audit 5 more event classes** — `SECRET_CREATED` (first write), `RUN_CREATED`, `SANDBOX_STARTED`, `KEY_CREATED`, `APPROVAL_GRANTED` | Small | `09-observability/audit-and-compliance.md` | `AuditActions` constants defined, only 4 of 11 wired |
| 0.3 | **Repo entitlement default→enforce** — flip `ENTITLEMENT_ENFORCE=enforce` (was shadow) | Tiny | Slice 1 | The check exists; just toggling the default. Shadow mode loses audit value |
| 0.4 | ~~**Team-context threading**~~ — **DONE 2026-06-02** (`index.ts:302`,`:349` pass `activeTeamId` + `c.set("teamId")`; fail-closed on stale team) | Small | `CURRENT-STATE` recommended step 1 | ✅ team-scoped secrets resolve end-to-end |
| 0.5 | **Secret lifecycle column** — add `status` (active/disabled/revoked), increment `key_version` on update | Small | `CURRENT-STATE` recommended step 4 | Disable/revoke without delete; smallest slice of versions design |

**Total Phase 0:** ~2-3 hours of work across 5 parallel-safe items.

### Phase 1: API Key Hardening (Medium)
*Depends on Phase 0.3 (entitlement enforced as precondition).*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 1.1 | **`restrictions_json` + `limits_json` on API keys** — wire to Better Auth apikey metadata or sidecar D1 table | Medium | `03-api-keys/key-scopes-and-restrictions.md` | The largest unbuilt piece of the key system; enables per-key repo/env/budget/concurrency controls |
| 1.2 | **Ordered run-creation safety gate** — implement `checklists/run-creation-safety-checklist.md` as a function invoked before `doSpawn` | Medium | `checklists/run-creation-safety-checklist.md` | Steps: scopes → repo → environment → budget → secret allowlist. Fail-closed. |
| 1.3 | **Key lifecycle states** — add suspended/revoked support + revocation cascade (→ cancel runs → revoke tokens → audit) | Medium | `03-api-keys/key-lifecycle-and-incident-response.md` | Incident response depends on this; audit trail for key state transitions |

**Total Phase 1:** ~1-2 weeks of work.

### Phase 2: Environment Runtime Effect (Medium)
*Independent of Phase 1 — can run in parallel.*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 2.1 | **`doSpawn` reads environment_profile** — thread `base_image`/`setup`/`repo_image_id` to Modal | Medium | `06-environments-and-docker/environment-profiles.md` | The core gap: profiles exist but do nothing |
| 2.2 | **Warm repo-images table + build-completion callback** — create `repo_images` table, wire cron, fix `repo-image-build.ts` (reads wrong DB) | Medium | `06-environments-and-docker/environment-profiles.md`, `environments-implementation-plan.md` WS0/WS1/WS3 | Enables warm sandbox starts |
| 2.3 | **Environment-scoped secrets** — resolution + spawn threading **DONE 2026-06-02** (session carries `environment_profile_id`; `getEffectiveSecrets` resolves the `environment` scope). REMAINING: a **write path** to create env/team/user-scoped secrets (`set()` is org/repo only) + profile-id validation | Small | conceptual-schema, app-schema.ts:184 comment | Resolution wired; creation path is the open piece |

**Total Phase 2:** ~1-2 weeks of work (parallel with Phase 1).

### Phase 3: Public API + Webhook Surface (Medium)
*Depends on Phase 1.2 (safety gate exists as precondition for public API).*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 3.1 | **Public API surface** — `POST /v1/agent-runs`, `GET /v1/agent-runs/:id`, `POST /v1/agent-runs/:id/cancel`, etc. | Medium | `11-api-surface/public-api.md`, `03-api-keys/api-key-spawn-flow.md` | The core product thesis: spawn agents with an API call |
| 3.2 | **Webhook system** — webhook CRUD + delivery + retry + signing | Medium | `11-api-surface/webhooks.md` | Customer servers need event notifications; drives the embed use case |
| 3.3 | **Run-scoped credential model** — define what replaces the LiteLLM virtual key for run-scoped credentials | Small | `04-secrets-byok-litellm/byok-and-litellm.md` | The run-scope story is in flux; needs a decision + implementation |

**Total Phase 3:** ~2-3 weeks.

### Phase 4: SandboxProvider Adapter (Large)
*Depends on Phase 2 (env profiles affect how sandboxes start) and ideally Phase 3.3 (contract design).*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 4.1 | **SandboxProvider interface** — `create/sendCommand/stop/destroy/getStatus` | Large | `05-sandboxes-and-agent-controller/provider-adapters.md` (Slice 7) | Unblocks Docker/Daytona/Kubernetes; Modal is the first adapter |
| 4.2 | **Signed AgentRunContract** — copy Zod schema into `src/lib`, build/sign/verify at spawn | Medium | `12-data-models/run-contracts.md` | The contract is the seam between control plane and any provider |
| 4.3 | **Full sandbox lifecycle** — add missing states + credential revocation on cleanup | Medium | `05-sandboxes-and-agent-controller/sandbox-lifecycle.md` | Needed for proper cleanup and incident response |

**Total Phase 4:** ~3-4 weeks.

### Phase 5: Observability & Governance (Medium)
*Depends on Phase 0.2 (audit foundation). Parallel with 3-4.*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 5.1 | **Per-key usage attribution** — add `api_key_id` to `provider_usage` events | Small | `09-observability/billing-and-metering.md` | Without this, cost attribution is impossible |
| 5.2 | **Billing rollup** — aggregate usage per tenant/key/month | Medium | `09-observability/billing-and-metering.md` | Needed for the platform/agency/API-first use case |
| 5.3 | **Internal Agent API** — `/internal/runs/:id/bootstrap` returns contract + credentials + env profile | Medium | `11-api-surface/internal-agent-api.md` | Sandbox bootstrap endpoint needed for provider-agnostic runs |

**Total Phase 5:** ~1-2 weeks.

### Phase 6: Advanced Governance (Large)
*Depends on Phases 0-5. The capstone work.*

| # | Item | Effort | Ref | Why Now |
|---|---|---|---|---|
| 6.1 | **Eval system** — eval_definitions, eval_runs, rubric/command/security evals, UI | Large | `08-evals/eval-system.md`, `08-evals/quality-gates.md` (Phase 10) | Differentiator: quality gates before PR |
| 6.2 | **Memory/policy/skill model** — propose→approve→durable memory flow | Medium | `07-storage-memory-policies-skills/memory-policy-skill-model.md` | Agents that improve over time |
| 6.3 | **R2 artifact storage + retention** — store logs, diffs, patches with retention policy | Medium | `07-storage-memory-policies-skills/storage-architecture.md`, `07-storage-memory-policies-skills/artifact-retention.md` | Compliance requirement for enterprise |
| 6.4 | **OTel trace structure** — trace_id/span_id through event model | Medium | `09-observability/otel-and-events.md` | End-to-end observability |
| 6.5 | **Autodiscovery agents** — Detective/Builder/Verifier for environment profiles | Large | `06-environments-and-docker/environment-autodiscovery.md` | Reduces friction; makes profiles useful |
| 6.6 | **Docker image strategy** — digest-pinned bases, sidecar/workspace split | Medium | `06-environments-and-docker/docker-image-strategy.md` | Sandbox security + performance |

**Total Phase 6:** ~4-6 weeks.

---

## Part 4: Execution Map

### Dependency Graph

```
Phase 0 (Security Wins)
  ├── 0.1 Debug gate ─────────────── (independent)
  ├── 0.2 Audit events ───────────── (independent)
  ├── 0.3 Enforce entitlement ──────→ blocks 1.1
  ├── 0.4 Team context ───────────── (independent)
  └── 0.5 Secret lifecycle ───────── (independent)

Phase 1 (Key Hardening) ← blocked by 0.3
  ├── 1.1 Restrictions + limits
  ├── 1.2 Safety gate
  └── 1.3 Key lifecycle

Phase 2 (Env Runtime) ─── (parallel with Phase 1)
  ├── 2.1 doSpawn reads profile
  ├── 2.2 Warm images + cron
  └── 2.3 Env-scoped secrets

Phase 3 (Public API) ← blocked by 1.2
  ├── 3.1 /v1/ API surface
  ├── 3.2 Webhooks
  └── 3.3 Run-scoped credential model

Phase 4 (Provider Adapter) ← blocked by 2 + 3.3
  ├── 4.1 SandboxProvider interface
  ├── 4.2 Signed AgentRunContract
  └── 4.3 Full lifecycle states

Phase 5 (Observability) ─ (parallel with 3-4)
  ├── 5.1 Per-key attribution
  ├── 5.2 Billing rollup
  └── 5.3 Internal agent API

Phase 6 (Advanced Governance) ← blocked by 0-5
  ├── 6.1 Eval system
  ├── 6.2 Memory/policy/skill model
  ├── 6.3 R2 + artifact retention
  ├── 6.4 OTel traces
  ├── 6.5 Autodiscovery
  └── 6.6 Docker strategy
```

### Parallel Execution Groups

| Group | Phases | Can Run Together? |
|---|---|---|
| **Group A** | Phase 0 (all 5 items) | YES — all independent, no file conflicts |
| **Group B** | Phase 1 + Phase 2 | YES — no file overlap (keys repo vs env repo) |
| **Group C** | Phase 3 + Phase 5 | YES — public API vs observability |
| **Group D** | Phase 4 | Sequential within (adapter → contract → lifecycle) |
| **Group E** | Phase 6 | Sequential within (dependencies: eval→memory→R2→OTel→autodiscovery→docker) |

### File Contention Map

| File | Phases That Touch It | Coordination |
|---|---|---|
| `src/index.ts` | 0.4, 1.2, 2.1, 3.1, 5.3 | Highest contention. Use feature flags / phased routes. |
| `src/do/session-do.ts` | 2.1, 4.1, 4.2 | doSpawn touches all. Adapter extraction is the final shape. |
| `src/lib/secret-repo.ts` | 0.5, 2.3 | Low (scope addition + FK). |
| `src/lib/auth.ts` | 1.1, 1.3 | Key restrictions + lifecycle. |
| `src/lib/permissions.ts` | 1.1, 1.2 | New scopes + restrictions. |
| `src/db/app-schema.ts` | 0.5, 2.2, 2.3 | Schema additions, no destructive changes. |

---

## Architecture File Reference Index

Every design file and where to find it:

| Subsystem | File | Path |
|---|---|---|
| **Product** | Executive Summary | `docs/design/background-agent-platform/00-overview/executive-summary.md` |
| | Glossary | `docs/design/background-agent-platform/00-overview/glossary.md` |
| | System Context | `docs/design/background-agent-platform/00-overview/system-context.md` |
| | Actor Map | `docs/design/background-agent-platform/01-product/actor-map.md` |
| | Product Thesis | `docs/design/background-agent-platform/01-product/product-thesis.md` |
| | Page Flows | `docs/design/background-agent-platform/01-product/page-flows/README.md` |
| | Demo Moments | `docs/design/background-agent-platform/01-product/demo-wow-moments.md` |
| **Architecture** | Reference Architecture | `docs/design/background-agent-platform/02-architecture/reference-architecture.md` |
| | Control Plane | `docs/design/background-agent-platform/02-architecture/backend-control-plane.md` |
| | Cloudflare Stack | `docs/design/background-agent-platform/02-architecture/cloudflare-stack.md` |
| | Frontend (Vite+React) | `docs/design/background-agent-platform/02-architecture/frontend-vite-react.md` |
| | PG/D1 Data Boundary | `docs/design/background-agent-platform/02-architecture/postgres-and-d1-data-boundary.md` |
| **API Keys** | System Design | `docs/design/background-agent-platform/03-api-keys/api-key-system-design.md` |
| | Scopes & Restrictions | `docs/design/background-agent-platform/03-api-keys/key-scopes-and-restrictions.md` |
| | Spawn Flow | `docs/design/background-agent-platform/03-api-keys/api-key-spawn-flow.md` |
| | Lifecycle & Incident | `docs/design/background-agent-platform/03-api-keys/key-lifecycle-and-incident-response.md` |
| **Secrets + LiteLLM** | Secrets Management | `docs/design/background-agent-platform/04-secrets-byok-litellm/secrets-management.md` |
| | BYOK + LiteLLM | `docs/design/background-agent-platform/04-secrets-byok-litellm/byok-and-litellm.md` |
| | Model Routing | `docs/design/background-agent-platform/04-secrets-byok-litellm/model-routing-policy.md` |
| **Sandboxes** | Provider Adapters | `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/provider-adapters.md` |
| | Agent Controller | `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/agent-controller.md` |
| | Sandbox Lifecycle | `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/sandbox-lifecycle.md` |
| | Command Channel | `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/command-channel.md` |
| **Environments** | Environment Profiles | `docs/design/background-agent-platform/06-environments-and-docker/environment-profiles.md` |
| | Autodiscovery | `docs/design/background-agent-platform/06-environments-and-docker/environment-autodiscovery.md` |
| | Docker Strategy | `docs/design/background-agent-platform/06-environments-and-docker/docker-image-strategy.md` |
| **Storage/Memory** | Storage Architecture | `docs/design/background-agent-platform/07-storage-memory-policies-skills/storage-architecture.md` |
| | Memory/Policy/Skill | `docs/design/background-agent-platform/07-storage-memory-policies-skills/memory-policy-skill-model.md` |
| | Artifact Retention | `docs/design/background-agent-platform/07-storage-memory-policies-skills/artifact-retention.md` |
| **Evals** | Eval System | `docs/design/background-agent-platform/08-evals/eval-system.md` |
| | Quality Gates | `docs/design/background-agent-platform/08-evals/quality-gates.md` |
| **Observability** | Audit & Compliance | `docs/design/background-agent-platform/09-observability/audit-and-compliance.md` |
| | Billing & Metering | `docs/design/background-agent-platform/09-observability/billing-and-metering.md` |
| | OTel & Events | `docs/design/background-agent-platform/09-observability/otel-and-events.md` |
| **Security** | Permission Model | `docs/design/background-agent-platform/10-security/permission-model.md` |
| | Threat Model | `docs/design/background-agent-platform/10-security/security-threat-model.md` |
| | Edge Cases & Failures | `docs/design/background-agent-platform/10-security/edge-cases-and-failure-modes.md` |
| **API Surface** | Public API | `docs/design/background-agent-platform/11-api-surface/public-api.md` |
| | Internal Agent API | `docs/design/background-agent-platform/11-api-surface/internal-agent-api.md` |
| | Webhooks | `docs/design/background-agent-platform/11-api-surface/webhooks.md` |
| **Data Models** | Conceptual Schema | `docs/design/background-agent-platform/12-data-models/conceptual-schema.md` |
| | Run Contracts | `docs/design/background-agent-platform/12-data-models/run-contracts.md` |
| **Checklists** | Run Creation Safety | `docs/design/background-agent-platform/checklists/run-creation-safety-checklist.md` |
| | Agent Run Completion | `docs/design/background-agent-platform/checklists/agent-run-completion-checklist.md` |
| | Pre-Launch Architecture | `docs/design/background-agent-platform/checklists/pre-launch-architecture-checklist.md` |
| **Roadmap** | Iterative Roadmap | `docs/design/background-agent-platform/14-iteration-plan/iterative-complete-app-roadmap.md` |
| | Slice Template | `docs/design/background-agent-platform/14-iteration-plan/complete-app-slice-template.md` |
| | Babysitter Checklist | `docs/design/background-agent-platform/14-iteration-plan/babysitter-style-completion-checklist.md` |
| **Active Explorations** | Decision Log Template | `docs/design/background-agent-platform/13-active-explorations/decision-log-template.md` |
| | Questions to Resolve | `docs/design/background-agent-platform/13-active-explorations/questions-to-resolve.md` |
| | Unknowns & Risks | `docs/design/background-agent-platform/13-active-explorations/unknowns-and-risks.md` |
| **As-Built** | Current State Audit | `docs/design/background-agent-platform/CURRENT-STATE-secrets-scopes-environments.md` |
| | Architecture Review | `docs/design/agent-architecture-review/final-report.md` |
| | Current Architecture (Review) | `docs/design/agent-architecture-review/current-architecture.md` |
| | Review Manifest | `docs/design/agent-architecture-review/manifest.md` |
| | Gaps & Risks | `docs/design/agent-architecture-review/gaps-and-risks.md` |
| | Recommended Slices | `docs/design/agent-architecture-review/recommended-next-slices.md` |
| | Subsystem Map | `docs/design/agent-architecture-review/subsystem-map.md` |
| | Agent Notes (Frontend) | `docs/design/agent-architecture-review/_agent-notes/1-frontend.md` |
| | Agent Notes (Backend) | `docs/design/agent-architecture-review/_agent-notes/2-backend.md` |
| | Agent Notes (Data) | `docs/design/agent-architecture-review/_agent-notes/3-data.md` |
| | Agent Notes (Security) | `docs/design/agent-architecture-review/_agent-notes/4-security.md` |
| | Agent Notes (Runtime) | `docs/design/agent-architecture-review/_agent-notes/5-agent-runtime.md` |
| | Agent Notes (Product) | `docs/design/agent-architecture-review/_agent-notes/6-product.md` |
| | Coordinator Verification | `docs/design/agent-architecture-review/coordinator-verification.md` |
| **Prompts** | Architecture Review | `docs/design/background-agent-platform/prompts/codebase-architecture-review-prompt.md` |
| | Design Agent | `docs/design/background-agent-platform/prompts/design-agent-prompt.md` |
| | Implementation Agent | `docs/design/background-agent-platform/prompts/implementation-agent-slice-prompt.md` |
| | Security Review | `docs/design/background-agent-platform/prompts/security-review-prompt.md` |
| | Fanout Agent Plan | `docs/design/background-agent-platform/prompts/fanout-agent-review-plan.md` |
| | Demo Planning | `docs/design/background-agent-platform/prompts/demo-planning-prompt.md` |
| **Templates** | ADR Template | `docs/design/background-agent-platform/templates/adr-template.md` |
| | Final Report Template | `docs/design/background-agent-platform/templates/final-report-template.md` |
| | AgentRunContract Example | `docs/design/background-agent-platform/templates/agent-run-contract.example.json` |
