# Final Architecture Report

## Summary

`agent-coordinator` is a well-engineered **chat/session control plane**: a single Cloudflare Worker (Hono, `src/index.ts`) that authenticates via Better Auth, resolves every request to `(userId, organizationId)` through one fail-closed resolver, and routes each session to a per-session Durable Object (`SessionDO`) whose ID `${organizationId}:${sessionId}` gives tenant isolation by construction. The DO owns a private SQLite, a FIFO queue, a hibernation-safe WS hub, and watchdogs; it spawns sandboxes on a **Modal-only** data plane and streams events back over a robust ackable bridge.

Measured against the design pack, the project has built the part the pack explicitly says *not* to over-invest in (a polished chat surface) and deferred the differentiator (the governed multi-tenant control plane). The pack's authoritative-metadata layer (PostgreSQL), its model-access layer (LiteLLM gateway + short-lived virtual keys), its provider abstraction (SandboxProvider + Agent Controller), its signed AgentRunContract, and 4 of 5 product pages are **absent or divergent**. The auth/tenant-isolation/per-tenant-crypto core is genuinely strong; the credential-minimization and metadata core that the pack is organized around is largely unbuilt. I re-verified the most load-bearing claims directly against the code — all ten hold.

## What exists today

- **Control plane Worker** (`src/index.ts`): one `/api/*` surface (sessions, secrets, audit, me) behind one `requireAuth` helper; precedence `x-api-key` → Bearer → cookie.
- **Single fail-closed tenant resolver** `resolveContext` (`src/lib/resolve-context.ts:10`), used everywhere (`index.ts:195,238,559`).
- **Per-session DO** (`src/do/session-do.ts`): authoritative `session`/`messages`/`events`(append-only)/`artifacts`/`sandbox_state` in private SQLite; FIFO queue; ackable critical-event resend.
- **D1** with exactly 4 app tables (`session_index`, `audit_log`, `tenant_secret`, `provider_usage` — `src/db/app-schema.ts`) + generated Better Auth tables; migrations `drizzle/0000-0008`.
- **Per-tenant AES-GCM secrets** via HKDF(ENCRYPTION_KEY, org_id) (`src/lib/crypto.ts`, `secret-repo.ts`).
- **Modal data plane** (`packages/modal-infra/`) + **in-sandbox bridge** (`packages/sandbox-runtime/`).
- **Short-lived GitHub App installation tokens** (`src/lib/github-token-resolver.ts`).
- **Two UIs** (`packages/chat` mock-first, `packages/web` live) + **typed SDK** (`packages/sdk`, object model = sessions + secrets + auth).

## Intended architecture alignment

| Pack pillar | Status |
|---|---|
| Multi-tenant control plane, tenant resolved by control plane | matches |
| Tenant isolation by construction | matches (DO ID `orgId:sessionId`) |
| Customer platform key never enters the sandbox | matches |
| Per-tenant secret encryption | matches (crypto sound; storage model divergent) |
| Credential chain: long-lived → short-lived run/model/git tokens | partial (only GitHub layer short-lived) |
| LiteLLM gateway + virtual keys + model routes | missing |
| PostgreSQL authoritative metadata; D1 chat-only | divergent (no Postgres; boundary inverted) |
| SandboxProvider adapter + Agent Controller | missing (Modal hardwired) |
| Signed AgentRunContract | missing (config pushed as env) |
| Environment profiles + autodiscovery | missing |
| Evals + quality gates | missing |
| Memory/policy/skill + approvals | missing |
| OTel observability; broad audit; billing/metering | partial/thin |
| 5 product pages | 1 of 5 (incomplete) |

## Major gaps

1. **No PostgreSQL / no authoritative metadata layer.** The entire relational model (api_keys, repositories, github_installations, environment_profiles, secret versions/policies, model routes/usage, agent_runs/events/artifacts/approvals, evals, billing, policies) has no home; authoritative run data lives in per-DO SQLite and dies with the DO (`session-do.ts:75,137`).
2. **No model gateway.** Raw BYOK provider keys are injected directly into the untrusted sandbox env (`session-do.ts:1496,1521`).
3. **No provider abstraction, no Agent Controller, no signed run contract.** Modal is hardwired; the sandbox is configured by pushed env.
4. **Least-privilege keys absent.** No scopes/restrictions/limits; rate limiting disabled (`auth.ts:61`); self-mint never expires.
5. **4 of 5 product pages absent**; the polished chat is mock-first.

## Security concerns

- **Cross-tenant GitHub write-token path (high).** `resolveInstallationToken` keys a module-global cache by `owner/repo` (`github-token-resolver.ts:147-149`), looks up the installation by repo (`:229`), mints `contents:write`/`pull_requests:write` (`:261-265`), and is called with the caller-supplied `repo_owner`/`repo_name` with no org→repo entitlement check (`session-do.ts:1428-1433`, `index.ts:602-625`). Verified.
- **Raw BYOK keys in the sandbox env (high).** A long-lived provider secret in an untrusted runtime; any exfil leaks the customer key. Verified.
- **Config-fragile prod gate (medium).** The `__` debug-action gate is correct but depends on `ALLOW_LOCAL_ORIGIN` staying *absent* in prod (`debug-action-gate.ts:24`) — a silent-failure mode. `?action=state` is an ungated read.
- **Audit blind spots (medium).** Only session.create/delete are durably audited (`index.ts:668,739`); secret mutations and run/sandbox lifecycle are not; `AuditActions.*` is defined but never written. Verified.
- **Redaction (low-medium).** `redactSnippet` is called at exactly one site (the smoke-test snippet, `session-do.ts:1854`); streamed/stored output is unredacted.

Strong by contrast: per-tenant AES-GCM, DO-ID isolation, single fail-closed resolver, HMAC to Modal, RESERVED_SYSTEM_KEYS, customer key never entering the sandbox.

## Data boundary concerns

The pack mandates Postgres (authoritative metadata) + D1 (chat-only, referencing Postgres IDs). The build has **no Postgres** (`grep -rniE 'postgres|neon|hyperdrive' src/` empty; `src/db/schema.ts` is `drizzle-orm/d1` only) and inverts the boundary: D1 holds app metadata (`session_index`, `tenant_secret`) while chat/run content lives in per-DO SQLite. None of the pack's D1 chat tables exist. Run events are append-only *within* a DO (no `DELETE FROM events`) but are never flushed to a shared store, so run history, cross-tenant analytics, billing attribution, and audit reconstruction are not supported beyond the DO's lifetime. This is the single largest architectural divergence and the prerequisite for most downstream pack capabilities.

## API key concerns

Keys are authenticated and org-membership is re-checked per call, but they carry **no scopes, restrictions, limits, or environment** (`apikey` table has no such columns; org is stuffed in `metadata.organizationId`). Rate limiting is disabled (`auth.ts:61`). Self-minted keys default to never expiring (`index.ts:269-317`). The spawn flow skips checklist steps 4-6/8-11 (scope, repo/env restriction, budget, environment profile, secret allowlist, run token, virtual key). The credential chain realizes only the GitHub-token short-lived layer; there is no first-class scoped run token (the per-spawn token is opaque, session-lifetime, no TTL) and no LiteLLM virtual key. The customer platform key correctly never enters the sandbox.

## Sandbox/runtime concerns

Modal is hardwired; `doSpawn` builds a Modal-shaped `createConfig` and calls Modal endpoints by name (`session-do.ts:1511-1677`) with no `SandboxProvider` interface and no Agent Controller. There is **no signed AgentRunContract** — the config lacks `tenant_id`/`workspace_id`/`run_id`/`policy`/`observability`/`callbacks`, so the internal DB shape leaks to the sandbox and the sandbox cannot verify tenant/policy authenticity. The sandbox credential is opaque and session-lifetime (no TTL). The event-stream/ack-resend subsystem is the most pack-aligned part. Lifecycle states are operational-only (no `awaiting_approval`/`cleanup_pending`/`destroyed`); warm/snapshot/restore endpoints exist Modal-side but the control plane never calls them, so snapshots are taken but never used to resume. Positively, the in-sandbox runtime makes no authorization decisions and does not mint GitHub tokens in the hot path.

## Product/page-flow concerns

Of the pack's 5 pages, only the **Chat Workspace** exists, and incompletely — no top Repo/Branch/Env/Model/Mode/Status selector bar, no right-hand Context panel, and no policy-aware approval card (the `QuestionCard` is a generic prompt). **Initialization/Start, Diff/PR Review, Agent Rules/Environment, and Run History are not built.** The polished chat (`packages/chat`) defaults to mock (`config.ts:44-49`); the live SPA (`packages/web`) lacks safety/cost surfaces. The SDK has no run/eval/approval/PR/model-route/webhook/billing types (`client.ts:65-67`). The Secrets page even invites raw provider keys destined for the sandbox (`Secrets.tsx:71-95`). Of the four highest-priority actors the pack names (DevEx, API-first devtool, Agency, Security Engineer), only the API-first devtool is servable, at "spawn a session + stream tokens" depth. This is a thesis inversion: the differentiator is deferred.

## Recommended next complete-app slices

See `recommended-next-slices.md` for full detail. Ordered:
1. **GitHub org→repo entitlement gate** (security must-fix).
2. **Positive prod gate for `__` actions + audit on secret mutations** (security must-fix).
3. **API-key scopes/restrictions + fail-closed run-creation gate** (roadmap Phase 3).
4. **Durable run record + run-event sink** — the Postgres-vs-D1 decision (foundational keystone).
5. **Run History page** (first governance surface).
6. **LiteLLM gateway + run-scoped virtual keys + signed run contract** (roadmap Phase 4/5).
7. **SandboxProvider adapter interface** (roadmap Phase 9).

Each leaves the app fully working; cheap high-leverage security fixes precede the foundational seams, which precede the visible governance product.

## Questions for Kevin

1. **Postgres or not?** Is the absence of PostgreSQL a deliberate D1+DO-SQLite bet, or an unfinished migration? This decides Slice 4 and gates Run History, billing attribution, evals, and audit reconstruction.
2. **LiteLLM gateway — committed?** Direct BYOK injection is the most serious confirmed exposure. Is a gateway on the roadmap, or is direct injection an accepted trade-off for now?
3. **Provider strategy.** Is Modal the only intended provider, or is the SandboxProvider abstraction (Docker/Daytona/Kubernetes) a real future requirement worth designing the contract around now?
4. **GitHub entitlement.** Confirm whether the single GitHub App is installed broadly enough that the missing org→repo check is exploitable today; this sets the urgency of Slice 1.
5. **Product priority.** Should the next visible work be the governance pages (Run History/Diff-PR/Agent-Rules) the pack treats as the differentiator, or polishing the chat workspace?
6. **Two UIs.** Is the long-term plan to converge `packages/chat` (polished, mock) and `packages/web` (live, thin) into one surface, or keep them split?

## Appendix: Files inspected

Control plane & auth: `src/index.ts`, `src/lib/auth.ts`, `src/lib/resolve-context.ts`, `src/lib/session-repo.ts`, `src/lib/permissions.ts`, `src/lib/debug-action-gate.ts`, `src/env.ts`, `src/openapi.ts`.
Durable Object: `src/do/session-do.ts`.
Persistence: `src/db/schema.ts`, `src/db/app-schema.ts`, `src/db/auth-schema.ts`, `drizzle/0000`–`0008`, `wrangler.jsonc`, `vitest.config.ts`.
Secrets/crypto/GitHub/Modal: `src/lib/crypto.ts`, `src/lib/secret-repo.ts`, `src/lib/github-token-resolver.ts`, `src/lib/modal.ts`, `src/lib/redact-snippet.ts`, `src/lib/audit.ts`, `src/lib/correlation.ts`, `src/lib/logger.ts`, `src/lib/mcp-config.ts`.
Data plane / runtime: `packages/modal-infra/src/{app.py,web_api.py,sandbox/manager.py,images/base.py}`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/{entrypoint.py,bridge.py,auth/github_app.py}`.
UI/SDK: `packages/chat/src/{components/thread.tsx,components/FileEditCard.tsx,components/QuestionCard.tsx,components/assistant-ui/tool-registry.tsx,lib/config.ts,lib/real-adapter.ts,lib/demo-adapter.ts,store/chat-store.ts}`, `packages/chat/pages/index.tsx`, `packages/web/src/{router.tsx,components/Sidebar.tsx,components/ChatScreen.tsx,components/ToolCard.tsx,components/MessageRenderer.tsx,routes/NewSession.tsx,routes/Settings.tsx,routes/Secrets.tsx,routes/EmptyState.tsx,store.ts}`, `packages/sdk/src/{client.ts,sessions.ts,auth.ts,types.ts}`.
Tests: `test/debug-action-gate.test.ts`, `test/e2e/zai-smoke-local.sh`.
Pack docs: `docs/design/background-agent-platform/{00-overview,01-product/page-flows/*,02-architecture/{backend-control-plane,postgres-and-d1-data-boundary,frontend-vite-react},03-api-keys/*,04-secrets-byok-litellm/*,05-sandboxes-and-agent-controller/*,06-environments-and-docker/*,07-storage-memory-policies-skills/*,08-evals/*,09-observability/*,10-security/*,11-api-surface/*,12-data-models/*,14-iteration-plan/{iterative-complete-app-roadmap,complete-app-slice-template},checklists/run-creation-safety-checklist,templates/{final-report-template,agent-run-contract.example.json}}.md`.
