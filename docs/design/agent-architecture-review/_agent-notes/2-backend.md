# Agent notes: 2-backend — Backend control plane — API routes, auth, tenant resolution, API-key handling, DB boundaries (Agent 2)

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

## Route inventory (src/index.ts) vs intended Public/Internal/Admin surface

All routes (src/index.ts:97-1173):
- GET `/`, GET `/health` (meta, unauth)
- ALL `/api/auth/*` (src/index.ts:105) -> Better Auth handler (login, github oauth, org, api-key create via cookie dance)
- GET `/api/me` (255), POST `/api/me/api-key` (269)
- Session surface: POST `/api/sessions/:id/ws` (358), GET messages (365/374/384), POST stop (394), POST start (403), POST smoke-test (412), POST messages (421), POST files (434), GET `/api/sessions/:id/ws` (443), GET/POST `/api/sessions` (586/596), GET/PATCH/DELETE `/api/sessions/:id` (687/698/725)
- GET `/api/audit` (753, owner-only), GET/PUT/DELETE `/api/secrets[/:key]` (780/818/891)
- GET `/accept-invitation/:id` (921)
- POST `/api/inject-test-session` (1118, dev-gated on ALLOW_LOCAL_ORIGIN)

Mapping to pack `11-api-surface/public-api.md`: the pack's core public endpoints are `POST/GET /v1/agent-runs[/:id]`, `/events`, `/cancel`, `/approvals/:id/approve|reject`, `GET /v1/repos|environments|model-routes|evals`, `POST/GET/DELETE /v1/api-keys`. NONE of these exist. `grep -rn "v1/agent-runs|/internal/|webhook"` in src/ returns only an unrelated webhook placeholder comment (session-do.ts:863) and the openapi.ts string. The current session surface is the closest analog to "runs" but is chat-session-shaped, not run-contract-shaped, and lives under `/api/sessions/*` not `/v1/*`.

Internal Agent API (`11-api-surface/internal-agent-api.md`): pack wants `POST /internal/runs/:runId/bootstrap|events|artifacts|heartbeat|complete`, `GET .../commands`, all under `Authorization: Bearer <run_token>`, returning a run contract + model gateway URL + LiteLLM virtual key + GitHub token + policies. CURRENT: there is no HTTP internal API; the sandbox talks to its per-session DO over a WSS hub (session-do.ts:252 handleWebSocketUpgrade, type=sandbox). Auth is a bare token compared to a stored SHA-256 hash (session-do.ts:261-280: `tokenHash !== sandbox.auth_token_hash`). Events/heartbeat/complete/artifacts flow as WS frames, not REST. Bootstrap-equivalent config is pushed as env at spawn (session-do.ts:1448-1524), not fetched by the sandbox. So the function exists but in a different shape, and crucially WITHOUT a scoped run token, virtual key, or signed contract.

Admin/Worker API + LiteLLM Admin Integration (backend-control-plane.md:21-35): no separate admin tier; `/api/audit` (owners-only) is the only privileged route. No worker/controller API. No LiteLLM admin integration anywhere (grep litellm/virtual key = none in src/).

## Trusted-decision ownership (backend-control-plane.md:7-19 / reference-architecture.md:17-33)
Pack lists 11/14 control-plane responsibilities. Current status:
1. Authenticate users & API keys — MATCHES (requireAuth, src/index.ts:119-253: x-api-key -> Bearer -> cookie precedence).
2. Resolve tenant context — MATCHES, single resolver resolveContext (resolve-context.ts:10-65), fail-closed on invalid activeOrganizationId (line 48-56), auto-creates personal workspace when no memberships (23-45). requireAuth always routes org resolution through it.
3. Authorize actions — PARTIAL. Org-scoping by construction (DO ID `${orgId}:${sessionId}`, session-repo.ts:43-59, index.ts:351-353) + defense-in-depth org match (index.ts:346-348). But action-level authz is thin: only `/api/audit` checks role (index.ts:761-769 owner-only). permissions.ts defines an access-control statement (org/member/session/project/billing actions) but it is NOT referenced anywhere in index.ts or the DO — it's dead/aspirational scaffolding.
4. Create runs — PARTIAL/DIVERGENT (creates "sessions", not pack "agent_runs"; no run contract).
5. Mint short-lived credentials — PARTIAL: GitHub installation token yes (github-token-resolver.ts:166); per-spawn opaque sandbox token yes (session-do.ts:1395-1396); but NO LiteLLM virtual key and NO scoped "run token" object.
6. Start sandboxes through provider adapters — DIVERGENT: spawnSandbox calls Modal directly (session-do.ts:1369, callModalCreateSandbox:1641); no provider-adapter abstraction (Agent 4's area).
7. Receive & persist events — MATCHES in spirit (DO SQLite events table, WS ingestion).
8. Enforce budgets — MISSING (no budget/quota check; grep budget/metering = none).
9. Cancel runs — PARTIAL: POST `/api/sessions/:id/stop` (index.ts:394) + DO message cancel (session-do.ts:1107). No /v1 cancel, no run-token revocation cascade.
10. Audit logs — PARTIAL: auditLog table + createAuditLogger, written on session.create/delete only (index.ts:667, 738); non-blocking by design.
11. Notify UI & webhooks — PARTIAL: WS broadcast to clients yes; webhooks MISSING (no signing secret, no delivery, only a placeholder comment session-do.ts:863).

reference-architecture design rule "sandbox never decides tenant authorization; receives a contract" — PARTIAL: sandbox does receive config (env) and cannot self-authorize org, but it's pushed env vars, NOT a signed AgentRunContract (Agent 4 owns the contract gap).

## API key system (03-api-keys/*)
- Credential separation (api-key-system-design.md:9-24): pack = platform key (long-lived) / run token (short-lived) / LiteLLM virtual key / GitHub token / BYOK-in-vault. CURRENT: platform key = Better Auth apiKey (auth.ts:59-62); the long-lived->short-lived split is only realized for GitHub tokens. NO run token object, NO virtual key. BYOK keys are NOT held behind a gateway — they are decrypted from tenant_secret and injected straight into sandbox env (session-do.ts:1440-1496 fetchTenantSecrets -> buildSandboxEnvVars -> user_env_vars), violating "BYOK provider key not exposed to sandbox in preferred design" (api-key-system-design.md:23-24).
- IMPORTANT RULE "platform API key must not enter the sandbox" (api-key-spawn-flow.md:42) — MATCHES: the platform x-api-key is only used at the worker edge; the sandbox gets only SANDBOX_AUTH_TOKEN (opaque, per-spawn) + GitHub clone token. The customer key is never placed in createConfig/env. Good.
- API key object fields (api-key-system-design.md:27-46): pack wants tenant_id, scopes, restrictions_json, limits_json, environment, owner_type, expires_at, status, revoked_at. CURRENT apikey table (auth-schema.ts:102-134) has id, referenceId(=userId), prefix, key(hash), enabled, rateLimit*, requestCount, remaining, expiresAt, permissions, metadata. The org is stuffed into metadata.organizationId (index.ts:152-173, 303-305), not a first-class tenant_id column. No scopes/restrictions/limits/environment/status/owner_type columns; `permissions` column exists but is unused by the app.
- Default restrictions (api-key-system-design.md:49-56) — MISSING: no production-secret gate, no auto-merge gate, no per-run budget, no concurrency limit, no enforced expiration. POST /api/me/api-key (index.ts:269-317) mints with expiresIn default null (never) and no scopes/restrictions.
- Scopes & restrictions (key-scopes-and-restrictions.md): MISSING entirely. No scope strings (agents:runs:create etc.), no repo/environment/mode/model-route restrictions, no "dangerous permission" warnings. rateLimit is explicitly DISABLED in the plugin (auth.ts:61 `rateLimit: { enabled: false }`) despite the schema defaulting rate_limit_enabled=true — so per-key rate limiting is off platform-wide.
- Spawn flow (api-key-spawn-flow.md:24-39): of 14 steps, CURRENT does ~1,2,3,7(as session),12(GitHub),13. MISSING: 4 check scopes, 5 repo/env restrictions, 6 budgets/rate limits, 8 environment-profile resolution, 9 allowed secret references (it injects ALL matching tenant secrets, no per-key allowlist), 10 run token, 11 LiteLLM virtual key.
- Lifecycle & incident response (key-lifecycle-and-incident-response.md): states (active/suspended/expired/revoked) PARTIAL — Better Auth has enabled flag + expiresAt, but no suspended/revoked semantics, no revocation cascade (revoke child run tokens / virtual keys — neither exists), no leak-response tooling.

## Data boundary (02-architecture/postgres-and-d1-data-boundary.md)
DIVERGENT: pack mandates PostgreSQL as authoritative metadata store (tenants, api_keys, repositories, github_installations, environment_profiles, secret_metadata, model_routes, agent_runs, audit_logs, billing_usage, eval_definitions, policy_records). CURRENT has NO Postgres — D1 holds app tables (session_index, audit_log, tenant_secret, provider_usage per app-schema.ts) + generated Better Auth tables, and per-session run/event data lives in the DO's private SQLite, not a shared DB. So D1/DO SQLite is doing both the "Postgres" job and the "D1 chat/session" job. The pack's D1-references-Postgres-IDs model isn't applicable because there are no Postgres IDs. session_index referencing org is the only cross-reference and it points at Better Auth's D1 organization table.

## Other backend observations
- openapi.ts (src/openapi.ts) hand-authors a spec for the CURRENT surface but is NOT imported/wired into index.ts (`grep buildOpenApiDocument src/index.ts` = none); GET /openapi.json and /docs are not registered routes. So even the documented surface isn't served.
- WS upgrade auth is duplicated inline (index.ts:466-583) rather than reusing requireAuth — by design (WS upgrade conflicts), but it means the api-key org-membership recheck logic is copy-pasted (index.ts:485-531 mirrors 124-177); cross-file-sync risk.
- Bearer fast-path (index.ts:184-204) reads session.token directly from D1 and trusts activeOrganizationId via resolveContext — consistent with the single-resolver rule.
- GitHub token minting (github-token-resolver.ts:166, called session-do.ts:1432) has NO org-entitlement check: any session whose repo_owner/repo_name resolve to an installation gets a write-scoped contents/pull_requests token. There is no check that the caller's org is entitled to that repo (no repositories table). This is a cross-tenant repo-access risk and directly contradicts pack restrictions (repos: repo_123 only — key-scopes-and-restrictions.md:27). (Repo entitlement is partly Agent 4/secrets territory but surfaces here as a backend authz gap.)
