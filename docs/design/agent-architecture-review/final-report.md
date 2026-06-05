# Final Architecture Report

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

> **Refreshed 2026-06-02.** Re-verified against the current code via a 5-way subsystem fan-out (data layer · model access · auth/keys/security · sandbox/runtime/env · product/evals/obs). The original audit (committed on branch `docs/architecture-review-complete-pack`, ~15h earlier) is **superseded**: between it and this refresh the codebase added PostgreSQL + a durable run store, the model gateway + run-scoped virtual keys, API-key scopes + rate limiting, the GitHub org→repo entitlement gate, environment profiles, teams/RBAC, and 4 of the 5 product pages. This document is the authoritative current state; the prior version is in git history. Every status below carries `file:line` evidence re-checked on 2026-06-02.

## Summary

`agent-coordinator` is a governed multi-tenant **control plane for background coding agents**: a single Cloudflare Worker (Hono, `src/index.ts`) that authenticates via Better Auth, resolves every request to `(userId, organizationId)` through one fail-closed resolver, and routes each session to a per-session Durable Object (`SessionDO`, `src/do/session-do.ts`) whose ID `${organizationId}:${sessionId}` gives tenant isolation by construction. The DO owns a private SQLite, a FIFO queue, a hibernation-safe WS hub, and watchdogs; it spawns sandboxes on a **Modal-only** data plane and streams events back over an ackable bridge.

The original audit's headline — "built the polished chat surface, deferred the governed control plane" — **no longer holds.** The foundational seams the audit called missing are now substantially built: PostgreSQL is the authoritative run store, the model gateway mints run-scoped virtual keys, API keys carry enforced scopes with rate limiting on, repo access is entitlement-gated, and all five product pages are routed. What remains genuinely unbuilt is the second half of the roadmap: the signed AgentRunContract, the SandboxProvider abstraction (Modal is still hardwired), environment profiles consumed *in a run*, evals/quality-gates, and memory/policy/skills. Two items are **deliberate**, not unfinished: raw-BYOK-into-sandbox is on by default (a conscious v1 choice now that the gateway exists as the opt-in alternative), and Modal-only is an accepted deferral of the provider adapter.

## Roadmap position (Phases 0-10)

| Phase | Status | Note |
|---|---|---|
| 0 Static shell · 1 Mock runtime · 2 Auth+tenant | **Done** | chat shell, schema-driven events, fail-closed tenant resolver |
| 3 API keys | **Done** | scopes enforced, rate limit on, mandatory expiry; per-key usage attribution still partial |
| 4 LiteLLM gateway | **Mostly done** | gateway + run-scoped virtual keys + revoke wired; "no raw key in sandbox" unmet **by choice** |
| 5 Local Docker sandbox | **N/A / deferred** | platform runs Modal; no local-Docker provider (ties to Phase 9) |
| 6 GitHub App | **Done** | installation-scoped tokens + org→repo entitlement (shadow-mode default) |
| 7 Draft PR run | **Partial** | approvals + Run/RunDetail pages exist; real branch/PR + literal diff viewer are placeholders |
| 8 Environment profiles | **Partial** | editor + CRUD + schema done; **not consumed in a run**; no validation run; no autodiscovery |
| 9 Managed provider adapter | **Not started** | Modal hardwired; no `SandboxProvider` interface |
| 10 Evals + memory | **Not started** | no eval/quality-gate/memory/skill code |

## Intended architecture alignment

| Pack pillar | Status (2026-06-02) | Evidence |
|---|---|---|
| Multi-tenant control plane; tenant resolved by control plane | matches | `resolve-context.ts:10` |
| Tenant isolation by construction | matches | DO ID `orgId:sessionId` |
| Customer platform key never enters the sandbox | matches | spawn injects only run-scoped creds |
| Per-tenant secret encryption | matches | `crypto.ts`, `secret-repo.ts` (HKDF per org) |
| PostgreSQL authoritative metadata; durable run store | **matches now** | `src/db/pg/schema.ts` (agent_runs / agent_run_events / agent_run_approvals); flush `session-do.ts:1037` |
| Credential chain: long-lived → short-lived run/model/git creds | **mostly** | GitHub install token short-lived; run-scoped LiteLLM virtual key minted+revoked; no first-class signed run token |
| LiteLLM gateway + virtual keys + model routes | **mostly** | `litellm.ts`, `model-gateway/`, `session-do.ts:1764`; routes in `infra/litellm/*` |
| API-key scopes / restrictions / rate limit | **done (scopes+limits)** | `require-scope.ts:23`, `auth.ts:80`; repo/env/budget *restrictions* not yet enforced |
| GitHub org→repo entitlement | **done (shadow default)** | `repo-entitlement.ts`, `index.ts:1108`, re-check `session-do.ts:1691` |
| Teams / RBAC | **done (bonus)** | `permissions.ts`, `drizzle/0010,0012` |
| 5 product pages | **5 of 5 routed** | `packages/web/src/router.tsx` |
| Signed AgentRunContract | **missing** | schema in skill only; not in `src/lib`; config still pushed as env |
| SandboxProvider adapter + Agent Controller | **missing** | Modal hardwired `session-do.ts:1980`, `modal.ts` |
| Environment profiles used in a run | **missing** | stored but no `profileId` on session-create `index.ts:1063` |
| Evals + quality gates | **missing** | no code |
| Memory / policy / skill + approvals | **partial** | approvals done (`agent_run_approvals` + `POST /api/runs/:id/approval`); memory/policy/skill model absent |
| OTel observability; broad audit; billing/metering | **partial** | correlation headers + structured logs (no OTel export); audit improved (see below); usage per-session not per-key |

## What flipped to built since the original audit

1. **PostgreSQL + durable run store (was the #1 gap).** `src/db/pg/{schema,client}.ts` + Hyperdrive binding (`wrangler.jsonc:23`); `SessionDO.flushRunToPostgres` (`session-do.ts:1037`, called via `waitUntil` at `:597,:827,:1365`) upserts `agent_runs` and replaces `agent_run_events` on terminal transitions; queryable at `GET /api/runs` (`index.ts:933`) and `GET /api/runs/:id` (`:960`), tenant-scoped. Run history now survives DO reclamation.
2. **Model gateway + run-scoped virtual keys.** `selectModelGateway` (neutral `ModelGateway` with LiteLLM + Bifrost adapters) mints a per-run key and injects `OPENAI_BASE_URL`+`OPENAI_API_KEY` (`session-do.ts:1764-1784`); revoked on stop/delete (`revokeModelKey` `:2267`, called `:830,:2254`).
3. **API-key least-privilege.** 12 enforced scopes (`require-scope.ts:23`) on 20+ routes; rate limit **enabled** (`auth.ts:80`); 90-day default / 365-max mandatory expiry (`index.ts:442`).
4. **GitHub org→repo entitlement.** `isRepoEntitled` at session-create and re-checked at spawn; cache key now installation-scoped (`github-token-resolver.ts:151`); schema `drizzle/0009`. Defaults to **shadow mode** (logs, allows) unless `ENTITLEMENT_ENFORCE=enforce`.
5. **Teams / RBAC** (`permissions.ts`, `resolve-context.ts`, `drizzle/0010,0012`).
6. **All 5 product pages routed** + the SDK `runs` resource + run approvals.

## Major gaps that remain

1. **No signed AgentRunContract.** The Zod schema lives in the `agent-run-contract` skill but is not copied to `src/lib`, not built/signed/stored, and the sandbox does not verify it — config is still pushed as env (`session-do.ts` createConfig).
2. **No SandboxProvider abstraction.** Modal endpoints are called by name (`session-do.ts:1980`); `pg/schema.ts:58` literally notes "hardwired to modal until Slice 7."
3. **Environment profiles are stored, not used.** Full CRUD + schema (`environment-repo.ts`, `index.ts:1516`, `drizzle/0011`) but `doSpawn` never consumes a profile; no setup-validation run; no autodiscovery.
4. **Run-creation safety gate is partial.** Only repo entitlement runs pre-spawn; the ordered scope→env→budget→secret-allowlist gate is absent.
5. **Evals / quality gates and memory / policy / skills** are unbuilt (roadmap Phase 10).

## Security posture

- **Raw BYOK keys in the sandbox (deliberate v1).** Stripping is behind `LITELLM_STRIP_BYOK` (off by default), so raw provider keys are still injected unless the flag is set (`session-do.ts:1777`). This is now a conscious choice for BYOK pass-through (the gateway exists as the opt-in alternative), not an oversight — but it remains the largest standing credential exposure. The cross-tenant *leak* boundary is independently pinned by `test/secret-isolation.test.ts`.
- **Cross-tenant GitHub write-token path — closed.** Entitlement gate + installation-scoped cache key resolve the original high-sev finding; note the default is shadow (audit-only) until `ENTITLEMENT_ENFORCE=enforce`.
- **Config-fragile prod gate (still open, medium).** `debug-action-gate.ts:14` remains a *negative* check — safety depends on `ALLOW_LOCAL_ORIGIN` staying absent in prod. Should be a positive `ENVIRONMENT==='production'` gate.
- **Audit coverage (improved, not complete).** Secret UPDATE (`index.ts:1445`) and DELETE (`:1498`) and session create/delete are now audited; secret CREATE (first write) and most run/sandbox lifecycle events are still unaudited; entitlement denials are logged.
- **Rate limiting — now enabled** (`auth.ts:80`), reversing the original finding.

Strong by contrast: per-tenant AES-GCM, DO-ID isolation, single fail-closed resolver, HMAC to Modal, run-scoped model-key revocation, customer key never entering the sandbox.

## Data boundary

The original "no Postgres / inverted boundary" finding is **invalid as of 2026-06-02.** PostgreSQL (Hyperdrive→Neon in prod, pg0 in dev) is now the authoritative store for run metadata + the append-only event log (`agent_runs`, `agent_run_events`) and approvals. D1 retains org-scoped operational metadata (session pointer, audit log, encrypted secrets, provider usage, GitHub installations, environment profiles) plus the Better Auth tables; per-DO SQLite remains the live session/message/event working set, flushed to Postgres on terminal transitions. The run/event authoritative layer now matches the pack; secrets/installation/environment metadata still live in D1 rather than Postgres (a conscious split worth recording in an ADR).

## API keys

Keys now carry enforced scopes (`require-scope.ts`), have mandatory expiry, and are rate-limited — the original least-privilege gaps are closed for *scopes and limits*. Still missing: repo/environment **restrictions** on the key itself and a per-run budget/concurrency cap, and the ordered run-creation gate that would enforce them before any credential is minted. The credential chain realizes the GitHub-token and run-scoped-virtual-key short-lived layers; there is still no first-class signed run token. The customer platform key correctly never enters the sandbox.

## Sandbox / runtime

Modal is still hardwired (`session-do.ts:1980`, `modal.ts`); there is no `SandboxProvider` interface and no Agent Controller. There is still **no signed AgentRunContract** — config lacks `tenant_id`/`run_id`/`policy`/`observability`/`callbacks`, so the sandbox cannot verify tenant/policy authenticity. Lifecycle states remain operational-only (`session-do.ts:49`: pending/spawning/connecting/ready/running/stale/stopped/failed); `awaiting_approval`/`cleanup_pending`/`destroyed` are absent, and warm/snapshot/restore endpoints exist Modal-side but the control plane still does not restore-to-resume. The event-stream/ack-resend subsystem remains the most pack-aligned part. The model-key now *is* revoked on teardown, an improvement over the prior opaque-token-only credential.

## Product / page-flows

All five pack pages are routed (`packages/web/src/router.tsx`): Initialization/Start (`EmptyState.tsx`), Chat Workspace (`NewSession.tsx` + `SessionView.tsx`), Run History (`Runs.tsx`, Slice 5 **done**), Diff/PR Review + approval (`RunDetail.tsx` — note the literal diff viewer is a placeholder pending GitHub-diff integration), and Agent Rules/Environments (`Environments.tsx`). The SDK exposes 6 resources (sessions, secrets, auth, runs, environments, files); still missing eval/webhook/PR-diff/model-route/billing types. The original "1 of 5 pages, thesis inverted" finding no longer holds.

## Recommended next slices

See `recommended-next-slices.md` (refreshed). The original Slices 1, 3, 4, 5 are now done or mostly done. The live frontier is: finish the **run-creation safety gate** (Slice 3 remainder), close the two cheap **security loose ends** (positive prod gate + secret-CREATE audit), then the two foundational seams the pack is still organized around — the **signed AgentRunContract** (Slice 6 remainder) and the **SandboxProvider adapter** (Slice 7) — followed by environment-profiles-in-a-run, evals, and memory.

## Questions for Kevin — now answered

1. **Postgres or not?** Answered: **Postgres is in** (Hyperdrive/Neon) as the authoritative run store. Open follow-up: record an ADR for the split (secrets/installations/env still in D1).
2. **LiteLLM gateway — committed?** Answered: **built**, but raw-BYOK-into-sandbox is **on by default** as the v1 pass-through path; the gateway is the opt-in (`LITELLM_STRIP_BYOK`). Decision recorded with the user.
3. **Provider strategy.** Open: Modal is the only provider; the `SandboxProvider` adapter (Slice 7) is **deferred**, not designed yet.
4. **GitHub entitlement.** Answered: gate **built**, but defaults to **shadow mode** — confirm whether to flip `ENTITLEMENT_ENFORCE=enforce` for production.
5. **Product priority.** Pages are built; the open product work is making them *do* the governed thing (real diff viewer, profiles-in-run, approvals enforced).
6. **Two UIs.** Still split (`packages/chat` polished/mock vs `packages/web` live); convergence decision still open.

## Appendix: Files inspected (2026-06-02 refresh adds)

New since the original audit, re-verified now:
- Data: `src/db/pg/{schema.ts,client.ts}`, `drizzle-pg/0000-0003`, `src/index.ts` (`/api/runs*`), `src/do/session-do.ts` (`flushRunToPostgres`, `buildRunRecord`), `test/run-flush.test.ts`, `test/runs-api.test.ts`.
- Model access: `src/lib/litellm.ts`, `src/lib/model-gateway/{index,types,litellm-gateway,bifrost-gateway}.ts`, `infra/litellm/*`, `infra/litellm-railway/*`, `infra/bifrost/*`, `.claude/skills/agent-run-contract/agent-run-contract.schema.ts`, `test/{model-gateway,litellm-virtual-key}.test.ts`.
- Auth/security: `src/lib/{require-scope,repo-entitlement,permissions,resolve-context,github-token-resolver,audit,debug-action-gate}.ts`, `src/lib/auth.ts`, `drizzle/0009-0012`, `test/{require-scope,api-key-scopes,repo-entitlement,entitlement-enforcement,teams-rbac,secret-isolation}.test.ts`.
- Sandbox/env: `src/lib/environment-repo.ts`, `src/cron/repo-image-build.ts`, `src/db/pg/schema.ts` (sandboxProvider), `test/environments.test.ts`, `drizzle/0011`.
- Product/obs: `packages/web/src/router.tsx` + `routes/{EmptyState,NewSession,SessionView,Runs,RunDetail,Environments,Secrets,Settings}.tsx`, `packages/sdk/src/{client,public,runs,types}.ts`, `src/lib/{correlation,logger}.ts`, `src/openapi.ts`, `test/tracing.test.ts`.

Original-audit appendix (control plane, DO, secrets/crypto/GitHub/Modal, in-sandbox runtime, prior UI/SDK, pack docs) remains valid and is preserved in git history on branch `docs/architecture-review-complete-pack`.
