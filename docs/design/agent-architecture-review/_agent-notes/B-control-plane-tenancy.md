# Agent notes: B-control-plane-tenancy

## Evidence log (file:line)

### Auth & tenancy primitives
- Better Auth config: `src/lib/auth.ts:34-63` — plugins = admin({defaultRole:"user", adminRoles:["admin"]}), organization({teams:{enabled:false}}), apiKey({enableMetadata:true, rateLimit:{enabled:false}}). emailAndPassword + github social. `databaseHooks.user.create.after` auto-creates a "Personal Workspace" org (`auth.ts:82-110`).
- Auth schema (generated): `src/db/auth-schema.ts` — tables user, session, account, verification, apikey, organization, member, invitation. `session.activeOrganizationId` at `auth-schema.ts:49`. `apikey.referenceId` (=userId) at `:109`, `apikey.permissions` text col `:127`, `apikey.metadata` `:128`, rate-limit cols `:116-121`.
- Single org resolver: `src/lib/resolve-context.ts:10-65`. Fail-closed on invalid activeOrganizationId (`:48-56`); fallback = earliest membership by createdAt (`:58-64`); auto-creates personal org+owner member if zero memberships (`:23-44`). NOTE this DUPLICATES the auth.ts user-create hook org creation — two code paths create personal orgs.
- requireAuth precedence: `src/index.ts:119-253`. (1) x-api-key → verifyApiKey → referenceId=userId, metadata.organizationId targets org, membership re-checked (`:158-173`); (2) Bearer → direct session.token lookup (`:184-204`); (3) cookie via auth.api.getSession (`:219-235`). resolveContext is the single decision point (`:195, :238`).

### DO routing / isolation by construction
- DO ID format: `src/index.ts:351-354` real session = `${org}:${sessionId}`, sandbox = `sandbox:${sessionId}`. Same in `src/lib/session-repo.ts:9-17` docstring.
- resolveSessionAndDo defense-in-depth org check: `src/index.ts:344-348` (404 "Session not found" if userOrgId !== sessionRow.organizationId).
- WS upgrade inline auth: `src/index.ts:443-584`; sandbox path keyed on X-Sandbox-ID header forwards raw request to DO (`:448-464`); client path resolves api-key/Bearer/cookie inline then routes to `${org}:${sessionId}` (`:581-583`). Browser key accepted as `?key=` query param (`:484`).

### App-schema tables (the only tenant-scoped app tables)
- `src/db/app-schema.ts`: sessionIndex (`:5-26`, org FK + createdByUserId FK, org index), auditLog (`:28-49`, org+user FK), tenantSecret (`:51-92`, org FK, per-key & per-repo-key unique indexes, repoOwner/repoName/excludedRepos scoping), providerUsage (`:94-115`, org FK, sessionId/sandboxId/provider/model/amount/messageId).
- ALL four reference organization.id and cascade on delete. No team/repository/installation/environment/policy/preference/skill/eval/run tables exist (confirmed: `grep sqliteTable src/db/*` returns only these 8 auth + 4 app tables).

### Secrets / BYOK (strong)
- `src/lib/crypto.ts:99-120` deriveTenantKey = HKDF over organization_id; per-tenant AES-GCM. PROVIDER_API_KEYS set `:67-79` (ANTHROPIC/OPENAI/etc.) — decrypt failure on these halts spawn; non-provider keys skipped.
- secret-repo org-scoped queries everywhere: `src/lib/secret-repo.ts` get(`:156-176`), list(`:182-213`), getAllDecrypted(`:250-288`), getEffectiveForRepo(`:344-425` org-minus-exclusions + repo override). All `eq(tenantSecret.organizationId, ctx.organizationId)`.
- Routes: `src/index.ts:780-919` GET/PUT/DELETE /api/secrets — all behind requireAuth, ctx from c.get("organizationId").

### Spawn / reserved-key override / shared-secret fallback
- RESERVED_SYSTEM_KEYS: `src/do/session-do.ts:26`. buildSandboxEnvVars filters user secrets, then overlays systemVars LAST (`:1262-1288`) so system wins. systemVars built `:1448-1455` (SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, PYTHONUNBUFFERED).
- Shared Modal llm-secrets fallback noted only as a WARN log (`:1469-1479`) — "Tenant ANTHROPIC/OPENAI may be overridden by shared Modal llm-secrets". No model-proxy; raw provider keys injected as env (contrary to pack §"Prefer a model proxy").

### GitHub (NOT tenant-scoped to an installation)
- `src/lib/github-token-resolver.ts:166-281` resolveInstallationToken keyed on (owner, repo) only; if no installationId, looks up installation BY REPO (`:229`) then mints token with contents:write/pull_requests:write (`:260-266`). Cache key = `${owner}/${repo}` (`:147-149`) — process-global, NOT org-scoped.
- spawnSandbox calls it with only session.repo_owner/repo_name (`:1428-1433`), no org→installation binding. There is NO github_installations table and no check that the session's org "owns" the repo/installation. RISK: any org that can create a session naming `owner/repo` gets a clone+push token if the single GitHub App is installed there.

### Agent run / events / streaming
- "Run" ≈ SessionDO. Runs "created" implicitly: POST /api/sessions creates session_index row + DO /init seed (`src/index.ts:596-685`); spawn triggered by POST /api/sessions/:id/start → DO handleStart fire-and-forget spawnSandbox (`session-do.ts:2126-2151`).
- Message queue (the closest thing to a run unit): `messages` table `session-do.ts:118-134`, FIFO dispatcher processMessageQueue (`:1014-1044`), single in-flight (status processing). createMessage `:915-964`.
- Events: private DO SQLite `events` table `session-do.ts:137-144` — columns id/type/data/message_id/created_at. NO tenant_id, NO sequence number, NO run_id (pack §"Every event should include tenant/run/sequence metadata"). persistEvent `:575-587`. broadcastToClients sends to all "client"-tagged sockets in the DO (`:1171-1181`) — within-session only, tenant-safe because DO is org-scoped, but no per-user filtering inside a session.
- CRITICAL_EVENT_TYPES with ackId re-send: `session-do.ts:309-315` (execution_complete, error, snapshot_ready, push_complete, push_error).
- Sandbox auth handshake: token-hash compare `session-do.ts:265-280`; auth_token_hash set in doSpawn before create (`:1405-1415`). No signed/JWT run contract — just an opaque random token + sha256.

### Debug/escalation surface
- `src/lib/debug-action-gate.ts:20-25` isProductionBlockedDebugAction: true iff action starts with "__" AND !env.ALLOW_LOCAL_ORIGIN. Gate applied at `session-do.ts:699-701`.
- `__init` (handleInit `session-do.ts:1929-1974`) rewrites session.organization_id + auth_token_hash and RETURNS raw_token — cross-tenant escalation if reachable. Reachable because /ws forwards raw query string (`index.ts:458/463/583`); other DO routes rebuild URL and strip query.
- `__trigger_alarm`, `__set_processing_time` also gated (`session-do.ts:727-750`).
- POST /api/inject-test-session (`index.ts:1118-1173`) creates user+org+member+session via raw SQL; gated by `if(!c.env.ALLOW_LOCAL_ORIGIN) return 404` (`:1119`). Prior memory note (multi-tenant-branch-not-merge-ready) flagged this as previously unauthenticated; it is now env-gated.
- Both escalation surfaces share ONE control: ALLOW_LOCAL_ORIGIN must be absent in prod wrangler.jsonc. No code-level prod assertion; purely config discipline.

### API key gaps vs pack §API keys
- No scopes (agents:runs:create etc.), no allowed-repos/allowed-environments/IP-allowlist/expiration-enforcement wiring. `apikey.permissions` column exists but requireAuth never reads it. rateLimit explicitly disabled (`auth.ts:61`). createApiKey self-mint at `index.ts:269-317` stamps metadata.organizationId only.

### Roles
- Roles exist but thin: Better Auth admin plugin role on user (`auth-schema.ts:25` user.role; adminRoles:["admin"]). org member.role default "member" (`auth-schema.ts:160`); only enforcement found = GET /api/audit requires member.role === "owner" (`index.ts:761-769`). No RBAC on sessions/secrets beyond org membership.

### Cron / mcp-config (dead/unwired — corroborates orientation)
- `export default app` only (`index.ts:1175`) — no `scheduled` handler; handleRepoImageCron exists (`src/cron/repo-image-build.ts:48`) but never wired. Dead per wrangler trigger.
- mcp-config.ts has ZERO importers in src (`grep -rln mcp-config src` empty) — validated-but-unwired.

### Teams
- organization plugin teams explicitly disabled: `auth.ts:40` `teams:{enabled:false}`. No team/team_membership tables. Pack lists teams as post-v1.
