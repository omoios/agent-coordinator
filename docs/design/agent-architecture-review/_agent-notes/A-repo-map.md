# Agent notes: A-repo-map

## Evidence log (Agent A — Repository Cartographer)

### Frameworks / tech (verified)
- Root `package.json`: deps = better-auth ^1.3.10, @better-auth/api-key, drizzle-orm ^0.45.2, hono ^4.8.5, resend. devDeps = wrangler ^4.85, @cloudflare/vitest-pool-workers, drizzle-kit, vitest, typescript. No build step for the worker (wrangler bundles TS directly). `main: src/index.ts`.
- `wrangler.jsonc`: name agent-coordinator, compat 2025-04-27, `nodejs_compat`, D1 binding `DB` (agent-coordinator-db), DO binding `SESSION_DO`→class `SessionDO` (new_sqlite_classes), cron trigger `0 2 * * *`, vars (BETTER_AUTH_URL, GITHUB_CLIENT_ID, GITHUB_APP_ID, CONTROL_PLANE_URL, MODAL_API_URL=`https://omoios--open-inspect`, ALLOWED_ORIGINS).
- Python data plane: `packages/modal-infra` and `packages/sandbox-runtime` are uv-managed Python (pyproject.toml, uv.lock); no package.json. modal-infra uses `modal` + `fastapi_endpoint`.

### src/ module map (verified by `find src -type f`)
- `src/index.ts` (1175 lines) — single Hono app, `export default app`.
- `src/do/session-do.ts` (2180 lines) — SessionDO actor.
- `src/db/{schema.ts, app-schema.ts, auth-schema.ts}` — Drizzle.
- `src/env.ts` — DO Env type.
- `src/cron/repo-image-build.ts` — exports `handleRepoImageCron` (line 48).
- `src/lib/`: audit.ts, auth.ts, correlation.ts, crypto.ts, debug-action-gate.ts, github-token-resolver.ts, logger.ts, mcp-config.ts, modal.ts, permissions.ts, redact-snippet.ts, resolve-context.ts, secret-repo.ts, session-repo.ts.
- `src/openapi.ts`.

### API routes (src/index.ts, verified line numbers)
- `GET /` (97), `GET /health` (101)
- `ALL /api/auth/*` (105) → Better Auth handler
- `GET /api/me` (255), `POST /api/me/api-key` (269 — self-mint api key via Better Auth createApiKey)
- Session-scoped DO forwards via `resolveSessionAndDo` (331): `POST /api/sessions/:id/ws` (358), `GET .../messages` (365), `GET .../messages/:messageId` (374), `GET .../messages/:messageId/events` (384), `POST .../stop` (394), `POST .../start` (403), `POST .../smoke-test` (412), `POST .../messages` (421), `POST .../files` (434)
- `GET /api/sessions/:id/ws` (443) — separate inline-auth WS upgrade handler; sandbox path keyed off `X-Sandbox-ID` header (auth happens in DO).
- `GET /api/sessions` (586), `POST /api/sessions` (596 — also calls DO `POST /init` when repo_owner+repo_name present), `GET/PATCH/DELETE /api/sessions/:id` (687/698/725)
- `GET /api/audit` (753 — owner-only)
- `GET /api/secrets` (780), `PUT /api/secrets/:key` (818), `DELETE /api/secrets/:key` (891)
- `GET /accept-invitation/:id` (921 — server-rendered HTML)
- `POST /api/inject-test-session` (1118 — gated by `ALLOW_LOCAL_ORIGIN`, returns 404 in prod)

### DO ID format = tenant isolation (verified)
`resolveSessionAndDo` index.ts:351-353 → `${sessionRow.organizationId}:${sessionId}` for real sessions, `sandbox:${sessionId}` otherwise. WS sandbox path index.ts:456 also `${org}:${id}`.

### Auth (src/lib/auth.ts verified)
Better Auth plugins: `admin` (adminRoles ["admin"]), `organization` (with invitation email via Resend), `apiKey`. socialProviders.github, trustedProviders ["github"]. requireAuth precedence in index.ts:119: x-api-key (verifyApiKey, membership re-check) → Bearer (direct session.token lookup) → cookie (auth.api.getSession), all funneling to `resolveContext`.

### resolve-context.ts (verified, single org resolver)
memberships query ordered by createdAt asc; 0 memberships → auto-create "Personal Workspace" org + owner member (lines 23-45); activeOrganizationId must be valid else throw (fail-closed, 48-56); else earliest membership.

### D1 schema (app-schema.ts verified)
Tables YOU own: `session_index` (id, organization_id FK, created_by_user_id FK, title, status, timestamps; index on org), `audit_log` (org/user/action/target_type/target_id/metadata; index org+created), `tenant_secret` (org_id, key, encrypted_value, key_version, key_id, iv, tag, repo_owner, repo_name, excluded_repos, two partial unique indexes org/repo-scoped), `provider_usage` (org_id, session_id, sandbox_id, provider, model, amount REAL, message_id, created_at; cost/token accounting). auth-schema.ts is generated. Migrations drizzle/0000..0008 (0007 repo_scoped_secrets, 0008 provider_usage).

### SessionDO (session-do.ts verified markers)
- initSchema() line 73 creates: session, participants, messages, events, artifacts, sandbox_state, ws_client_mapping (CREATE TABLE IF NOT EXISTS at 75,103,119,137,147,157,181).
- processSandboxEvent (456) switch handles: heartbeat, token, reasoning, tool_call, tool_result, step_finish (→ addSessionCost + recordProviderUsage line 511), artifact, snapshot_ready, execution_complete, ack, smoke_test.
- CRITICAL_EVENT_TYPES (309): execution_complete, error, snapshot_ready, push_complete, push_error → ackId + pendingAcks + re-send-until-acked.
- processMessageQueue (1014) — FIFO dispatcher.
- spawnSandbox (1369)→doSpawn (1385): resolves GitHub App installation token (resolveInstallationToken), fetchTenantSecrets (repo-scoped), builds systemVars {SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, PYTHONUNBUFFERED}, buildSandboxEnvVars filters RESERVED_SYSTEM_KEYS (1262/1269 — user secrets cannot shadow system keys), derives provider from `provider/model` split (1500), calls callModalCreateSandbox. auth_token_hash (sha256) stored before spawn.
- generateModalToken (1623) — HMAC `<ts>.<HMAC-SHA256(MODAL_API_SECRET,ts)>`.
- Shared Modal llm-secrets is fallback-only; DO warns on ANTHROPIC/OPENAI tenant-secret conflict (1469-1478).
- recordProviderUsage → INSERT into providerUsage (847).

### Modal data plane (packages/modal-infra/src/web_api.py verified)
fastapi_endpoints: api_create_sandbox (POST, 115/116), api_warm_sandbox (229/230), api_health (GET, 299/300), api_snapshot_sandbox (305-307), api_restore_sandbox (404-406, uses github_app_secrets+internal_api_secret+llm_secrets), api_build_repo_image (531/532), api_delete_provider_image (623/624). require_auth(authorization) HMAC. SessionConfig carries provider/model/mcp_servers. Image defs in images/base.py; sandbox/manager.py; scheduler/image_builder.py. deploy.py is the registration entrypoint.

### sandbox-runtime (packages/sandbox-runtime verified)
Module `agent_coordinator_sandbox_runtime`: entrypoint.py (supervisor; references mcp_config), bridge.py (WSS to DO at `/api/sessions/{session_id}/ws?type=sandbox` line 230), constants.py, types.py, auth/{github_app,internal}.py, tools/{spawn-task,cancel-task,get-task-status,_bridge-client}.js, plugins/{codex-auth,inspect}.js, skills/{agent-browser,upload-screenshot,visual-verification}/SKILL.md, ttyd_proxy/server.ts. bridge emits: ready, heartbeat, token, reasoning, tool_call, step_finish/step_start, execution_complete, snapshot_ready, push_complete, smoke_test, provider_auth_error, file_put_ack. ackId re-send (165-168). NOTE: skills here are sandbox-baked runtime capabilities, NOT the pack's tenant-scoped Skill store.

### Packages (8 total, verified)
- `@agent-coordinator/sdk` (packages/sdk): client.ts, sessions.ts, secrets.ts, auth.ts, files.ts, streaming-core/.node/.browser, types.ts, index(.browser).ts, public.ts. Resources: SessionsResource, FilesResource, SecretsResource, AuthResource, ApiKeysResource.
- `@agent-coordinator/chat` (packages/chat): Void+React (pages/index.tsx, pages/layout.tsx — single chat page only). assistant-ui based. lib/config.ts: ChatMode = "mock"|"real"|"demo", default "mock" (real requires VITE_CHAT_MODE=real + VITE_API_KEY). runtime.ts switches mock vs real-adapter. Extensive tool-card components + tests. THIS IS THE MOCKED RUNTIME.
- `@agent-coordinator/web` (packages/web): TanStack-router SPA. Routes: /settings, / (index/EmptyState), /new (NewSession), /sessions/$id (SessionView), /secrets. Thin session console.
- `agentctl` (packages/cli): Ink-based terminal chat (Chat.tsx, adapter.ts, api.ts, ToolCard.tsx).
- `@agent-coordinator/assistant-adapter`, `@agent-coordinator/tool-renderers`: single-file src/index.ts each (shared render helpers).
- modal-infra, sandbox-runtime: Python (above).

### DEAD / UNWIRED (verified)
- Cron: wrangler.jsonc declares `0 2 * * *`; index.ts:1175 is `export default app` (no `scheduled`). handleRepoImageCron never invoked. Confirmed.
- mcp-config.ts: grep for importers in src/packages(TS) → only self + Python (sandbox-runtime entrypoint.py + test_mcp.py). No TS wiring. So MCP validation lives in Python sandbox, NOT in the Worker as CLAUDE.md implies.

### ABSENT vs pack (grep returned EMPTY in src + sdk/cli)
SandboxProvider, EnvironmentProfile/environment_profile, PreferenceProfile/preference, PolicyFile/policies, eval_definition/EvalDefinition, memory_candidate, agent_files, RunContract/run_contract, DockerSandbox/DaytonaSandbox/KubernetesSandbox — NONE present. Modal is called directly from SessionDO; no provider interface. No signed AgentRunContract (the DO passes config inline to Modal; bootstrap is env-var injection at spawn, not a JIT `/bootstrap` fetch).

### Maturity read
Two of nine pack domains are production-grade (control plane multi-tenancy; Modal data plane + bridge). Secrets/BYOK partially (per-tenant AES-GCM exists; model-proxy does NOT — raw keys/shared llm-secrets injected). UI is demo-stage (mock). Evals/Environments/Policies/Preferences/Memory/Skills(tenant)/multi-provider: not started.
