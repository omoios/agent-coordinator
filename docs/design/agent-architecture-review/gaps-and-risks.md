# Gaps and Risks vs the Intended Design Pack

> **Status:** Point-in-time architecture review (as-built vs. target design pack). The **living,
> authoritative** list of open gaps is [`docs/gaps-and-issues/`](../../gaps-and-issues/) — when the
> two disagree, the catalog wins.

Grouped by category. Each item uses the required shape. Citations are file:line in the current codebase or `docs/design/background-agent-platform/...` for the intent.

> **⟦Refreshed 2026-06-02⟧** Re-verified against current code. The per-item prose below is the **original audit** (retained for its evidence/rationale); where this table conflicts with an item's `Status:` line, **this table is authoritative.** Citations in the table are re-checked as of 2026-06-02.
>
> | Original item | Status now | Current evidence / note |
> |---|---|---|
> | No PostgreSQL authoritative store | **Resolved (runs)** | `src/db/pg/schema.ts` (agent_runs/agent_run_events/agent_run_approvals); flush `session-do.ts:1037`; `GET /api/runs` `index.ts:933`; Hyperdrive `wrangler.jsonc:23` |
> | D1/Postgres boundary inverted | **Partially resolved** | run/event layer now in Postgres; secrets/installations/env metadata still in D1 (record an ADR) |
> | Keys: no scopes/limits; rate limit disabled | **Mostly resolved** | 12 enforced scopes `require-scope.ts:23`; rate limit **on** `auth.ts:80`; 90d expiry `index.ts:442`. Repo/env *restrictions* + per-run budget still pending |
> | Credential chain missing 2 of 4 layers | **Partial (improved)** | run-scoped virtual key minted+revoked (`session-do.ts:1764`,`:2267`); first-class **signed run token still missing** |
> | Spawn skips safety-checklist steps | **Partial** | repo-entitlement check now pre-spawn; ordered scope→env→budget→secret-allowlist gate still absent |
> | Raw BYOK keys injected into sandbox | **Deliberate v1** | gateway available; raw injection on by default behind `LITELLM_STRIP_BYOK` (`session-do.ts:1777`). Cross-tenant leak boundary pinned by `test/secret-isolation.test.ts` |
> | Secret model lacks versions/policies | Unchanged (divergent) | crypto sound; no versions/access-policy tables |
> | No SandboxProvider adapter | Unchanged (missing) | Modal hardwired `session-do.ts:1980`; `pg/schema.ts:58` notes "hardwired until Slice 7" |
> | No Agent Controller | Unchanged (missing) | only `bridge.py` in sandbox runtime |
> | No signed AgentRunContract | Unchanged | Zod schema in `agent-run-contract` skill only; not in `src/lib`, not built/signed/verified |
> | Warm/snapshot/restore unwired; lifecycle operational-only | Partial (small improvement) | states unchanged (`session-do.ts:49`); model-key now revoked on teardown |
> | Command channel lacks approval commands | **Partially resolved** | approvals modeled + `POST /api/runs/:id/approval` + RunDetail card; command-channel approve/reject still absent |
> | GitHub token: no org entitlement, global cache | **Resolved (shadow default)** | `repo-entitlement.ts`, `index.ts:1108`, re-check `session-do.ts:1691`; cache key installation-scoped `github-token-resolver.ts:151`. Flip `ENTITLEMENT_ENFORCE=enforce` for hard-deny |
> | No R2 / artifacts store URL only | Not re-verified in this refresh | treat original finding as still-open until checked |
> | No memory/policy/skill model and no approvals | **Partially resolved** | approvals built; memory/policy/skill model still absent |
> | No evals / quality gates | Unchanged (missing) | roadmap Phase 10 |
> | Audit coverage ~2 of 11 | **Improved, incomplete** | secret UPDATE (`index.ts:1445`) + DELETE (`:1498`) + entitlement-denied now audited; secret CREATE + most run/sandbox lifecycle still unaudited |
> | No per-key usage attribution | Unchanged (partial) | `provider_usage` keyed by org/session, not key |
> | 4 of 5 product pages absent | **Resolved** | 5 of 5 routed (`packages/web/src/router.tsx`); RunDetail diff viewer is a placeholder |
> | Secrets UI invites raw provider keys | Unchanged | gateway now exists as the alternative path |

## Data boundary / Postgres

Item: No PostgreSQL authoritative metadata store.
Status: divergent
Impact: The pack's entire authoritative relational layer (tenants, api_keys, repositories, github_installations, environment_profiles, secret_metadata/versions/access_policies, model_provider_keys/routes/usage_events, agent_runs/events/artifacts/approvals, eval_definitions/runs, billing_usage, policy_records) has no home. There is no cross-tenant query, no durable run history, no joins for audit/billing. Authoritative run data lives in per-session DO SQLite and disappears when the DO is reclaimed.
Evidence: `grep -rniE 'postgres|neon|hyperdrive' src/` empty; `src/db/schema.ts` wires `drizzle-orm/d1` only; `src/db/app-schema.ts` defines exactly 4 tables (sessionIndex L5, auditLog L28, tenantSecret L51, providerUsage L94); authoritative `session`/`events` live in `src/do/session-do.ts:75,137`; pack `02-architecture/postgres-and-d1-data-boundary.md`.
Suggested direction: Make an explicit, recorded decision: either (a) introduce Postgres (Hyperdrive/Neon) as the authoritative metadata store with D1 reduced to chat-only as the pack specifies, or (b) consciously stay D1+DO-SQLite and document the consequences (no cross-tenant analytics, run history bounded by DO lifetime). Whichever, add a durable run-event sink so events survive DO reclamation.

Item: D1/Postgres boundary is inverted/conflated.
Status: divergent
Impact: D1 is doing the "authoritative metadata" job (session_index, tenant_secret) while chat/run content lives in DO SQLite; none of the pack's D1 chat tables (chat_sessions/chat_messages/message_chunks/session_access/session_summaries/event_cursors) exist. The clean reference-by-Postgres-ID model can't apply.
Evidence: `src/db/app-schema.ts:5-115`; `src/do/session-do.ts:119-154`; pack boundary doc lines 23-32.
Suggested direction: Tie to the data-boundary decision above; if staying D1-only, rename/document the boundary so future contributors don't assume a Postgres exists.

## API keys & credential chain

Item: API keys carry no scopes, restrictions, limits, or environment; rate limiting disabled.
Status: partial
Impact: Any valid key has full org-wide power (create runs, manage secrets, spawn sandboxes) with no repo allowlist, no per-run budget, no concurrency cap, and no rate limit. Self-minted keys never expire by default. This is the opposite of the pack's least-privilege key model.
Evidence: `src/lib/auth.ts:61` (`rateLimit:{enabled:false}`); `src/index.ts:269-317` (`expiresIn: null` default, only `metadata.organizationId`); `apikey` table in `src/db/auth-schema.ts` has no scopes/restrictions/limits columns; pack `03-api-keys/key-scopes-and-restrictions.md`.
Suggested direction: Add a key restrictions model (scopes, allowed_repos, allowed_environments, agent_mode, per-run budget, concurrency, mandatory expiration) enforced in the spawn flow before any token is minted.

Item: Credential chain is missing two of four short-lived layers.
Status: partial
Impact: The pack's chain is platform key → run token → LiteLLM virtual key → GitHub installation token. Only the GitHub token layer is short-lived; there is no first-class scoped run token (the per-spawn token is opaque and session-lifetime with no TTL) and no virtual key, so the revocation-cascade and bootstrap-contract model can't be enforced.
Evidence: `src/do/session-do.ts:1395` (opaque token), `:1432` (GitHub token); no run_token/virtual key (`grep` empty); pack `03-api-keys/api-key-system-design.md`.
Suggested direction: Introduce a short-lived, revocable run token as a first-class object; build the LiteLLM virtual-key layer alongside the gateway (below).

Item: Spawn flow skips steps 4-6 / 8-11 of the run-creation safety checklist.
Status: partial
Impact: No scope check, no repo/environment restriction check, no budget/rate check, no environment-profile resolution, no per-key secret allowlist (ALL matching tenant secrets are injected). A key with any repo string can trigger a spawn.
Evidence: `src/index.ts:596-685`; `src/do/session-do.ts:1440-1496`; pack `03-api-keys/api-key-spawn-flow.md` and `checklists/run-creation-safety-checklist.md` ("Repo access is allowed", "Budget is available", "Run contract is generated", "Run token is short-lived", "Audit event is written").
Suggested direction: Implement the checklist as an ordered gate function that runs before `doSpawn` mints any credential; fail closed.

## Secrets & BYOK / LiteLLM

Item: Raw BYOK provider keys are injected directly into the untrusted sandbox env.
Status: divergent
Impact: A long-lived raw tenant provider key (ANTHROPIC/OPENAI/ZAI/…) lives in the sandbox env; any sandbox compromise or prompt-injection exfil leaks the customer's provider key. There is no metering/route-policy enforcement point. This is the exact pattern the pack forbids.
Evidence: `src/do/session-do.ts:1440-1496,1521` (`user_env_vars`); `packages/modal-infra/src/app.py` comment confirms provider keys arrive via `user_env_vars`; no gateway (`grep -rniE 'litellm|virtual.?key|OPENAI_BASE_URL'` empty); pack `04-secrets-byok-litellm/byok-and-litellm.md`.
Suggested direction: Stand up a LiteLLM gateway holding BYOK keys; issue short-lived run-scoped virtual keys + `OPENAI_BASE_URL` to the sandbox; never inject raw provider keys.

Item: Secret data model lacks versions and access policies.
Status: divergent
Impact: No rotation history beyond a crypto `key_version` column, no per-secret access-policy table, no vault abstraction. Rotation auditing and per-secret access enforcement the pack assumes are not modeled.
Evidence: `src/db/app-schema.ts:51-92`; pack `12-data-models/conceptual-schema.md` (secret_metadata/secret_versions/secret_access_policies).
Suggested direction: Split into secret_metadata + secret_versions + access_policies (or document the conscious simplification); the encryption itself (per-tenant AES-GCM) is sound and can stay.

## Sandbox / provider abstraction & run contract

Item: No SandboxProvider adapter interface; Modal is hardwired.
Status: missing
Impact: Provider switching (Docker/Daytona/Kubernetes) requires rewriting the DO spawn path; the DO is coupled to Modal's snake_case pydantic schema.
Evidence: `src/do/session-do.ts:1511-1524,1641-1677`; `src/lib/modal.ts`; pack `05-sandboxes-and-agent-controller/provider-adapters.md`.
Suggested direction: Extract a `SandboxProvider` interface (`create/sendCommand/stop/destroy/getStatus`) with a Modal adapter as the first implementation; route `doSpawn` through it.

Item: No Agent Controller service.
Status: missing
Impact: Controller responsibilities (choose provider, monitor heartbeat, orphan cleanup, central run-state) are spread across the DO and the Modal manager; no place to centrally manage run lifecycle across providers.
Evidence: `src/do/session-do.ts:1385,1652,1897`; pack `05-.../agent-controller.md`.
Suggested direction: Optional/later — once a provider interface exists, a thin controller can own orphan cleanup and lifecycle transitions.

Item: No signed AgentRunContract; config pushed as env.
Status: divergent
Impact: The sandbox cannot cryptographically verify tenant/policy authenticity; the internal DB shape leaks into the sandbox; no policy/observability/callbacks isolation; harder to audit and to swap providers.
Evidence: `src/do/session-do.ts:1511-1524` (createConfig has no tenant_id/workspace_id/run_id/policy/observability/callbacks); pack `12-data-models/run-contracts.md`, `templates/agent-run-contract.example.json`.
Suggested direction: Define and sign an AgentRunContract; pass the sandbox only a contract reference + short-lived run token; have the agent fetch the full contract from an internal endpoint.

Item: Warm/snapshot/restore endpoints exist but are unwired; lifecycle states are operational-only.
Status: partial
Impact: Snapshots are taken on inactivity but never used to resume; warm pools are dead from the control plane. No `awaiting_approval`/`cleanup_pending`/`destroyed` states, no credential revocation on cleanup.
Evidence: `packages/modal-infra/src/web_api.py:230,307,406` (endpoints) vs `src/do/session-do.ts:661-672` (snapshot via WS, never restored), `:43-51` (status enum), `:1886` (stop only marks status); pack `05-.../sandbox-lifecycle.md`.
Suggested direction: Wire restore-to-resume and add cleanup that revokes the run token (and future virtual key) when those exist.

## Agent runtime

Item: Command channel lacks approval/run_command commands; event stream uses dedup keys not sequence numbers.
Status: partial
Impact: No approve/reject/request_changes workflow and no generic run_command; `ackId` (`eventType:messageId`) is a dedup key, not a monotonic sequence. PR opening is folded into push, not an explicit `open_pr`.
Evidence: `packages/sandbox-runtime/src/.../bridge.py:548-616`; ack logic `src/do/session-do.ts:461-476`; pack `05-.../command-channel.md`.
Suggested direction: Add approval commands when the approval data model lands; otherwise the event stream is the most pack-aligned subsystem and needs no urgent change.

## GitHub access

Item: GitHub installation token minted per (owner,repo) with no org→repo entitlement check and a global cache key.
Status: divergent
Impact: Any tenant naming a repo the single GitHub App is installed on can obtain a write-capable (`contents:write`, `pull_requests:write`) installation token for it; a module-global cache keyed only by `owner/repo` can cross-serve a token across orgs in the same isolate. Isolation relies entirely on the App's install scope, not on platform metadata. This is a real cross-tenant write-token path.
Evidence: `src/lib/github-token-resolver.ts:45-49` (context has no org), `:147-149` (cache key `${owner}/${repo}`), `:229` (lookup by repo), `:261-265` (write perms); `src/do/session-do.ts:1428-1433`; `src/index.ts:602-625` (repo accepted with only a both-or-neither check); pack `checklists/run-creation-safety-checklist.md` ("Repo access is allowed").
Suggested direction: Add a control-plane org→repo entitlement check (a `repositories`/`github_installations` binding) before minting, and namespace the token cache by org. This is a security must-fix.

## Storage / memory / policies / skills

Item: No R2/object storage; artifacts store only a URL string.
Status: missing
Impact: Artifact retention, encryption-at-rest, redaction, and tenant export/delete (compliance) are unimplementable as designed; artifact URLs point to unmanaged locations.
Evidence: `src/do/session-do.ts:147-154,514-519`; no `r2_bucket` in `wrangler.jsonc` (grep empty); pack `07-storage-memory-policies-skills/storage-architecture.md`.
Suggested direction: Bind R2; store artifact bytes there with pointers+hashes in the metadata store; add a retention policy.

Item: No memory / policy / skill model and no approvals.
Status: missing
Impact: The propose→approve write flow, policy enforcement, and agent_run_approvals are unmodeled; the "governed" value prop has no persistence.
Evidence: no such tables (grep empty); pack `07-.../memory-policy-skill-model.md`.
Suggested direction: Defer until the metadata store and approval commands exist; then add the tables + propose→approve flow.

## Evals

Item: No eval_definitions/eval_runs or quality gates.
Status: missing
Impact: Demo #7 (eval catches bad PR) and quality-gate-blocks-PR cannot exist; no quality signal on runs.
Evidence: no eval tables/types (grep empty); pack `08-evals/{eval-system.md,quality-gates.md}`.
Suggested direction: Defer to a later slice (roadmap Phase 10); requires the metadata store and run-event log first.

## Observability / billing

Item: Audit coverage is ~2 of ~11 event classes; no trace_id in audit; OTel absent.
Status: partial
Impact: The highest-value audit targets (secret create/update/delete, provider-key changes, run/sandbox lifecycle, approvals, PR opened, credentials revoked) are unaudited in the durable log. `AuditActions.*` constants are defined but never written. Incident reconstruction from `audit_log` is impossible.
Evidence: `audit.log()` called only at `src/index.ts:668,739` (session.create/delete); `grep 'AuditActions\.' src/` outside `audit.ts` empty; secret PUT/DELETE (`src/index.ts:818-919`) write no audit; pack `09-observability/audit-and-compliance.md`.
Suggested direction: Wire the existing `AuditActions` constants at every mutation site (especially secret + spawn lifecycle); add a `trace_id` column.

Item: No per-key usage attribution or billing rollup.
Status: partial
Impact: Cost is captured per session (`provider_usage`) but cannot be attributed to the API key that initiated the run; no billing rollup or invoicing support.
Evidence: `src/db/app-schema.ts:94-115` (keyed by org/session, not key); pack `12-data-models/conceptual-schema.md` (api_key_usage_events, billing_usage).
Suggested direction: Add key_id to usage events and a billing rollup once the run/key model is first-class.

## UI / product

Item: 4 of 5 product pages absent; polished UI is mock-first.
Status: missing
Impact: Only the Chat Workspace exists (and incomplete — no top selector bar, no context panel, no policy-aware approval card). Initialization/Start, Diff/PR Review, Agent Rules/Environment, and Run History are not built. The polished chat defaults to mock; the live-wired SPA lacks the safety/cost surfaces. The thesis is inverted: the differentiated control-plane UX is deferred.
Evidence: `packages/chat/src/lib/config.ts:44-49` (mock default); `packages/web/src/router.tsx:63-71`; `packages/sdk/src/client.ts:65-67` (sessions/secrets/auth only); pack `01-product/page-flows/*`, `product-thesis.md`.
Suggested direction: Build the governance pages on the iterative-complete-app cadence (see recommended slices), beginning with Run History once a durable run record exists.

Item: Secrets UI invites raw provider keys into the sandbox.
Status: divergent
Impact: The web Secrets page presents write-only env vars with a placeholder `ANTHROPIC_API_KEY`, actively encouraging the anti-pattern the pack forbids.
Evidence: `packages/web/src/routes/Secrets.tsx:71-95`; pack `01-product/demo-wow-moments.md`.
Suggested direction: Once the gateway exists, replace the Secrets page's provider-key path with a model-provider-keys UI that stores keys behind the gateway.
