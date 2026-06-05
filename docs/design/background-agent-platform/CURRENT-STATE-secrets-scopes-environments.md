# Current State — Secrets, Scopes, Environments, Identity

> **Status:** Current-state snapshot — verify against the working tree; it may have drifted.

> ⚠️ **The `.sisyphus` tracker is STALE — do not trust its checkboxes.** `.sisyphus/plans/secrets-and-environments-scoping-plan.md` still shows 0/41 and the design `README.md` still says "teams disabled", but those were written **before** PR **#20 `secrets-env/teams-rbac` (9 commits) merged to `main`** (handoff: `docs/handoff/secrets-env-teams-rbac-handoff.md`). Reality on main: **Phases 1, 2(partial), 3, 6 are DONE** — Teams enabled + RBAC wired + `environment_profile` entity/CRUD/SDK/page. **Still open: Phase 4 (generalized secret scope model — the keystone), team-context threading, and Phase 5 (BYOK, deferred).** This doc's *body* below is a fresh 2026-06-02 audit verified against the merged code — trust it over the plan/README.

> **BYOK model gateway is DEFERRED** (built but parked, 2026-06-02) — see memory `byok-gateway-deferred`. Note: the gateway layer (`src/lib/model-gateway/`, LiteLLM+Bifrost) was actually *built* since the plan was written, so it runs ahead of the plan's deferred Phase 5. **Current focus: secret manager + scope system, scoped by teams / repos / orgs.**

Source: 4 read-only audits (secrets, scopes, environments, Better-Auth identity), 2026-06-02. All cited paths verified to exist.

## Status at a glance

| Area | Status | One-line state |
|------|--------|----------------|
| **Secrets** | partial | Single D1 `tenant_secret` table holds metadata + ciphertext; per-org AES-GCM (HKDF) encryption; org + repo scopes only; full CRUD behind scope+RBAC gates. No versions/policies/lifecycle, no team/env/run/user scope, no vault split. |
| **Scopes** | partial | `(userId, organizationId[, teamId])` via one fail-closed `resolveContext`; DO-ID tenant isolation; API-key scopes enforced (api-key principals only); RBAC `requireCapability` wired only on secret+environment routes; repo entitlement defaults to **shadow** (allow+log). |
| **Environments** | partial | `environment_profile`/`_version`/`_issue` tables + CRUD + REST + SDK + web page + tests — but profiles have **zero runtime effect** (`doSpawn` never reads them). Warm-image half unbuilt; no autodiscovery. |
| **Better-Auth orgs/teams/users** | partial | Org/member/team/team_member live in D1; org is the tenant boundary, enforced by construction. Teams enabled+migrated but **dormant** at request layer (no call site passes `activeTeamId`). |

---

## Secrets

**BUILT**
- `tenant_secret` table — `src/db/app-schema.ts`, `drizzle/0002_slippery_lockheed.sql`, `drizzle/0007_repo_scoped_secrets.sql`. Columns: `id, organization_id (FK cascade), key, encrypted_value, key_version(=1), key_id, iv, tag, repo_owner(nullable), repo_name(nullable), excluded_repos(nullable JSON), created_by_user_id, created_at, updated_at`. Two partial UNIQUE indexes: `(org,key) WHERE repo_owner IS NULL` (org-level) and `(org,repo_owner,repo_name,key) WHERE repo_owner IS NOT NULL` (repo-level). Ciphertext lives in D1 directly — **not** a separate vault.
- Per-tenant AES-GCM + HKDF — `src/lib/crypto.ts`. `deriveTenantKey()` signs `tenant-secret-key:{organizationId}` with the master `ENCRYPTION_KEY` (HMAC-SHA256) to get a per-org AES-GCM key. 96-bit random IV, GCM tag, hex storage. `decryptWithFallback()` supports `ENCRYPTION_KEY_PREVIOUS` rotation. `SecretError`/`SecretErrorCode` taxonomy; `PROVIDER_API_KEYS` (10 keys) gates fail-closed behavior.
- Secret repository CRUD — `src/lib/secret-repo.ts`. `createSecretRepo()`: `set` (upsert, org or repo-scoped, `excluded_repos` for org-level only), `get`, `list` (names only), `delete`, `getAllDecrypted`, `getRepoScoped`, `getEffectiveForRepo` (org-minus-exclusions + repo overrides; repo wins on collision). `parseRepoSlug`/`parseExcludedRepos` validators.
- REST surface — `src/index.ts`. `GET /api/secrets` (`?repo=`/`?scope=org|repo`), `PUT /api/secrets/:key`, `DELETE /api/secrets/:key`. Each gated by `requireAuth` + `requireScope('secrets:read'|'secrets:write')` + `requireCapability(c,'secret',action)`. Mutations write non-blocking `audit_log` (key name + scope only, never value). `GET /api/environments/:id/secret-status` reconciles `required_secrets` vs stored keys (names only).
- RBAC capability map — `src/lib/permissions.ts`. `secret` actions per role: owner/admin → read_metadata, use_runtime, create, update, delete; member → minus use_runtime; viewer → read_metadata only.
- Spawn-time delivery — `src/do/session-do.ts`. `fetchTenantSecrets()` (~L1542) uses synthetic ctx `{userId:'system', organizationId}`; repo-bound session → `getEffectiveForRepo`, else `getAllDecrypted`. Provider-key decrypt failure halts spawn; other errors fall back to `{}`. `buildSandboxEnvVars()` (~L1504) merges user secrets **under** `systemVars` (`RESERVED_SYSTEM_KEYS` win). Injection logged by key NAME only.
- Run-scoped model gateway key (DEFERRED) — `src/do/session-do.ts`, `src/lib/litellm.ts`, `src/lib/model-gateway/`. `mintRunKey({runId,tenantId,traceId})` at spawn, revoke ref in `sandbox_state.litellm_virtual_key`; `stripProviderSecrets()` only when `LITELLM_STRIP_BYOK='1'`. Derived credential, not a `tenant_secret` row.
- Redaction — `src/lib/redact-snippet.ts`. Masks `sk-*`, `key-*`, Bearer tokens, and `api_key/token/secret/password/credential` assignments in the bridge response snippet (prior `$&` leak fixed).
- MCP config validation (adjacent) — `src/lib/mcp-config.ts`. Rejects shell metachars/path traversal/absolute paths; `env`/`headers` maps can carry secret-shaped values that are **neither encrypted nor redacted**.
- Tests — `test/secret-crypto-isolation.test.ts` (round-trip, cross-org decrypt fails, distinct ciphertext, fresh IV, GCM tamper, rotation fallback), `test/secret-isolation.test.ts` (org-scoping, provider-key fail-closed), `test/litellm-virtual-key.test.ts`.

**DESIGN-ONLY** (refs under `docs/design/background-agent-platform/04-secrets-byok-litellm/secrets-management.md` and `.../12-data-models/conceptual-schema.md`)
- `secret_metadata` as a metadata-only table with an external vault as source of truth (ciphertext currently lives in D1).
- `secret_versions` table (version history) — conceptual-schema L23.
- `secret_access_policies` table (who/what may read) — conceptual-schema L24.
- Six scope levels org/team/repo/environment/run/user (secrets-management L32-41).
- `status` (active/disabled/revoked) + real incrementing `version` lifecycle.
- Runtime delivery of only run-needed secrets / prefer short-lived derived creds.
- Broader redaction (DB URLs, `.env` lines, reverse-lookup of known stored values).

**GAPS**
- No `secret_versions` / `secret_access_policies`; rows are overwritten in place (`key_version` hardcoded to 1, never incremented).
- Only 2 of 6 scope levels exist (org, repo). team/environment/run/user unbuilt. `environment_profile.id` is *documented* (app-schema.ts:184) as a future env scope_id but no column/FK references it.
- No status/lifecycle column — can't disable/revoke without delete; no per-secret rotation.
- Ciphertext in D1, not an external vault; no Postgres-metadata-only split.
- Runtime delivery over-injects: `getAllDecrypted`/`getEffectiveForRepo` push the FULL org/repo secret set into sandbox env.
- Redaction is narrow (bridge snippet only; misses DB URLs / `.env` lines / reverse-lookup).
- MCP `env`/`headers` secret-shaped values unencrypted + unredacted.
- `PROVIDER_API_KEYS` fail-closed list is a hardcoded 10-entry set; non-listed provider keys that fail decryption are silently skipped.
- The only "run-scoped" credential (LiteLLM key) is being dropped — run-scope story in flux.

---

## Scopes

**BUILT**
- `resolveContext` single resolver — `src/lib/resolve-context.ts`. Fail-closed org resolution from `member` rows (earliest membership default; supplied `activeOrganizationId` must be valid or throws; zero memberships → auto-create Personal Workspace). `withTeam()` validates `activeTeamId` is a `teamMember` row AND a team in that org. Returns `{userId, organizationId, teamId?}`.
- `requireAuth` precedence + principal/scope vars — `src/index.ts` (~L204-362). x-api-key (re-checks membership every call) → Bearer (`session.token` lookup) → cookie. API-key sets `principalKind='apiKey'`, `scopes=key.permissions` (null=grandfathered); humans always `scopes=null` (full).
- API-key scope taxonomy + AND-subset — `src/lib/require-scope.ts`, `src/index.ts`. `KNOWN_SCOPES`: `sessions:{read,write,stop,connect}, runs:{read,write}, secrets:{read,write}, audit:read, environments:{read,write}, keys:mint`. `requireScope(...)` 403s unless `principalKind==='user'` (humans bypass). Wired on session/run/secret/environment/keys routes — only for api-key principals on real-D1 sessions.
- Self-mint endpoint — `src/index.ts` (~L406-490). `POST /api/me/api-key`; `DEFAULT_SCOPES` = sessions+runs (not secrets/audit/keys); requested scopes validated subset of `KNOWN_SCOPES`; api-key principals can't escalate past their own grant; 90-day default expiry.
- RBAC capability gate — `src/index.ts` (~L374-390), `src/lib/permissions.ts`. `requireCapability(c,resource,action)` reads `member.role` against `ROLE_STATEMENTS`. **WIRED ONLY on secret + environment routes** (index.ts:1325,1367,1462,1521,1544,1591,1607,1649,1676). Not on session/run routes.
- Repo entitlement gate — `src/lib/repo-entitlement.ts`, `src/index.ts`, `src/do/session-do.ts`, `src/db/app-schema.ts`. `isRepoEntitled(db,orgId,owner,name)` against org-bound `github_installation`/`installation_repository`. Checked at session create (index.ts:1107-1142) and re-checked at spawn (session-do.ts:1690-1714). `ENTITLEMENT_ENFORCE='enforce'` hard-denies; **default is shadow** (audit + allow).
- DO-ID tenant isolation — `resolveSessionAndDo` (index.ts:637-669) asserts caller org === session row org (404 else). DO ID `${organizationId}:${sessionId}`; org recovered from prefix in session-do.ts:1929-1938.
- Environment-profile org/team scoping — `src/lib/environment-repo.ts`, `src/db/app-schema.ts`. Org-filtered; optional `teamId` validated in-org via `assertTeamInOrg`.
- Run/user attribution — `src/lib/litellm.ts`, `src/do/session-do.ts`. `mintRunKey` at session-do.ts:1764-1793; `litellm.ts` *supports* team_id/user_id/model allow-list but the callsite passes only `{runId, tenantId, traceId}` (org+run only). `apiKeyId` threaded into the run record.

**DESIGN-ONLY** (`docs/design/background-agent-platform/03-api-keys/*`, `.../10-security/permission-model.md`)
- GitHub-action scopes: `repos:read/write_branch/open_pr`, `agents:runs:approve`, `evals:*`, `artifacts:read`, `logs:read`.
- Per-key `restrictions_json` (repo allow-list, env restriction, agent-mode, model-route, production-secrets, approval-bypass, IP allowlist) and `limits_json` (per-run budget, concurrency).
- 9-layer authorization stack with structured policy decision `{allowed, reason, matched_rules, required_approval, redactions}`.
- API-key `environment` binding + dangerous-permission warnings.
- Team/user model-spend rollup (supported in `litellm.ts`, not passed at callsite).
- Environment-scoped secrets (`environment_profiles.id` as secret scope_id).

**GAPS**
- Scope taxonomy is narrower and differently named than design (no `repos:*`, no `approve`).
- No `restrictions_json`/`limits_json` enforcement at all — Better Auth `apikey` row has no such columns wired.
- `requireCapability` not on session/run routes — a `member` can create/stop sessions+runs with no role check.
- Repo entitlement defaults to shadow (observability-only) until `ENTITLEMENT_ENFORCE='enforce'`.
- No layered policy engine / structured decisions.
- LiteLLM key is org+run scoped only; team/user attribution un-passed.
- No environment-scoped secrets; no api-key `environment` binding.

---

## Environments

**BUILT**
- `environment_profile` / `_version` / `_issue` tables — `src/db/app-schema.ts`, `drizzle/0011_environments.sql`. Org-scoped (FK cascade), optional `team_id`; fields match design (base_image, package_manager, install/setup/test/lint/build/start commands, services_json, required_secrets_json, generated_files_json, network_policy_json, validation_status, last_verified_commit/at). `_version` = immutable JSON snapshots; `_issue` has kind/detail/status. **Nothing writes `_issue`**; versions only written by create/update.
- `EnvironmentRepo` — `src/lib/environment-repo.ts`. Tenant-scoped CRUD (list/get/create[409 on dup]/update/remove), command lists + required_secrets JSON-serialized, every query filters `ctx.organizationId`, auto-versioning on create+update.
- REST routes — `src/index.ts`. `GET/POST /api/environments`, `GET/PUT/DELETE /api/environments/:id`, `GET /api/environments/:id/secret-status`. Gated by `requireAuth` + `requireScope('environments:read'|'write')` + `requireCapability(c,'environment',action)`. Audit-logged.
- API-key scopes + RBAC — `src/lib/require-scope.ts` (`environments:read/write`), `src/lib/permissions.ts` (`environment` resource, actions read/use/create/update/delete).
- SDK + web — `packages/sdk/src/environments.ts`, `packages/sdk/src/types.ts`, `packages/web/src/routes/Environments.tsx`.
- Tests — `test/environments.test.ts` (346 lines: CRUD, tenant isolation, version growth, conflict), `test/schema-sql.ts` (includes the three tables).

**DESIGN-ONLY** (`docs/design/.../06-environments-and-docker/*`, `docs/design/environments-implementation-plan.md`)
- Autodiscovery agents (Detective/Builder/Verifier) + detect→infer→run-setup→repair→verify→save — `environment-autodiscovery.md`.
- Profile actually affecting a run: `doSpawn` reading the profile and threading base_image/setup/`repo_image_id`/`snapshot_id` to Modal (Modal's `api_create_sandbox` already accepts `repo_image_id`/`repo_image_sha`). — plan WS2 (the "stop point").
- Warm `repo_images` table + build-completion callback + producer-ownership cleanup — plan WS0/WS1/WS3. Table does NOT exist in `src/db`/drizzle; `src/cron/repo-image-build.ts` references it via raw SQL against the wrong DB and is unwired (no scheduled export in index.ts).
- Validation run flipping `validationStatus`/`lastVerifiedCommit` + writing `environment_issue` — plan WS5.
- Environment-scoped secrets binding to `environment_profile.id` — conceptual-schema + app-schema.ts:184 comment.
- Docker image strategy (digest-pinned bases, sidecar/workspace split, profile-baked images) — `docker-image-strategy.md` / plan WS4 (deferred).

**GAPS**
- **Core gap: profiles are CRUD-only metadata with zero runtime effect.** `doSpawn` `createConfig` (~L1846) never reads a profile, never sends base_image/setup/repo_image_id to Modal. The `use` RBAC action is consumed nowhere.
- Warm-image half unbuilt (table absent, cron reads wrong DB, unwired).
- `environment_issue` is dead; `environment_profile_version` only from CRUD; `validationStatus` changes only via manual PUT.
- No autodiscovery (no Detective/Builder/Verifier, no repo file inspection, no approval gates).
- No environment-scoped secrets.
- `repoOwner`/`repoName` are unvalidated free strings, not joined to `installation_repository` entitlement.

---

## Better-Auth orgs / teams / users

**BUILT**
- Better Auth core (user/session/account/verification) — `src/db/auth-schema.ts:10-101`, `drizzle/0000_needy_roughhouse.sql`. `user` has admin-plugin cols; `session` has `activeOrganizationId` + `activeTeamId`. Email/password (no verification required), GitHub social (`repo` scope), OAuth tokens encrypted at rest.
- Organization plugin — `src/lib/auth.ts:52-73`, `src/db/auth-schema.ts:138-168`. `organization`/`member`/`invitation` live; org is the tenant boundary. Personal-workspace auto-create on signup via `databaseHooks.user.create.after` (auth.ts:126-155).
- Member RBAC (owner/admin/member) + Access Control — `src/lib/permissions.ts`, `src/lib/auth.ts:52-55`, `src/index.ts:368-390`. `createAccessControl` statement + `ROLE_STATEMENTS` mirror; `requireCapability()` enforces **only on secret + environment routes**.
- API-key plugin + scopes — `src/lib/auth.ts:74-85`, `src/db/auth-schema.ts:103-136`, `src/lib/require-scope.ts`, `src/index.ts:406-438`. `referenceId=userId`, `metadata.organizationId`; scope taxonomy on `key.permissions`; no-escalation self-mint.
- `resolveContext` — `src/lib/resolve-context.ts`, used at `src/index.ts:297,344,889`. (Second personal-workspace path, distinct from the signup hook.)
- Teams plugin — `src/lib/auth.ts:55`, `src/db/auth-schema.ts:197-300`, `drizzle/0010_teams.sql`, `drizzle/0012_fix_teams_session.sql`, `test/teams-rbac.test.ts:188-258`. `teams.enabled:true`; `team`/`team_member` migrated; team CRUD works ONLY via Better Auth's `/api/auth/organization/create-team`/`set-active-team` (no custom route).

**DESIGN-ONLY** (`docs/design/background-agent-platform/12-data-models/conceptual-schema.md`, `.../01-product/actor-map.md`)
- Postgres `tenants/users/tenant_memberships/teams/team_memberships` conceptual model (live impl is Better Auth in D1/SQLite — different datastore + naming).
- Enterprise Admin / org-wide governance actor.

**GAPS**
- Teams enabled+migrated but **dormant**: all three `resolveContext` call sites (index.ts:297,344,889) omit `activeTeamId`, so `AppContext.teamId` is never populated in production. Only consumer of `teamId` is `environment_profile`.
- Two divergent personal-workspace auto-create paths (auth.ts signup hook vs resolveContext fallback) — can race.
- `requireCapability` covers only secret+environment; session/project/member/invitation/team/billing capabilities declared but unenforced.
- CLI stub drift: root `auth.ts` declares `teams.enabled:false` and omits `ac/roles`, vs live `src/lib/auth.ts` (`teams.enabled:true` + ac+roles). Regeneration could drop team columns.
- No team-membership auto-provisioning (test manually inserts `team_member`).

---

## How scoping works today

Authorization is a 3-stage AND on a `(userId, organizationId[, teamId])` tuple:

1. **Identity + tenant** — `requireAuth` (x-api-key → Bearer → cookie) → `resolveContext` (single fail-closed resolver). org comes only from a re-verified `member` row.
2. **Tenant isolation by construction** — DO ID `${organizationId}:${sessionId}`; `resolveSessionAndDo` asserts caller org === session org.
3. **Least privilege** — (3a) API-key `requireScope` AND-subset for api-key principals only (humans full-scope, null=grandfathered); (3b) RBAC `requireCapability` on secret+environment routes only.

Which of the six designed scope levels are **real**:

| Scope | Real today? | How |
|-------|-------------|-----|
| **org** | YES (primary) | Every table FKs `organization_id` (cascade); per-org AES-GCM key; DO-ID isolation; `resolveContext`. |
| **repo** | YES (secrets only) | `tenant_secret.repo_owner/repo_name` + partial unique index; `getEffectiveForRepo` (org-minus-exclusions + repo override). Repo entitlement gate is **shadow by default**. |
| **team** | PARTIAL / dormant | Schema + `resolveContext.withTeam()` validation exist, but no call site passes `activeTeamId`. Only `environment_profile.team_id` consumes it. |
| **environment** | NO (as a data scope) | `environment_profile` rows are org/team scoped, but profiles don't gate secrets and have no runtime effect; no `environment_id` on `tenant_secret`. |
| **run** | PARTIAL (deferred) | Only the LiteLLM virtual key (org+run), which is being dropped. `apiKeyId` on the run record. |
| **user** | NO | No per-user owner column on secrets; `created_by_user_id` is attribution only. |

---

## Recommended focus for the secret manager

Smallest next steps to a properly scoped secret system, building on what exists. Order reflects dependency + leverage.

1. **Activate team scoping end-to-end (cheapest, unblocks team-scoped secrets).** The validation already exists in `src/lib/resolve-context.ts` (`withTeam`); the only missing wiring is the 4th arg at the three `resolveContext` call sites (`src/index.ts:297,344,889`) reading `session.activeTeamId`. Once `AppContext.teamId` is populated, team scoping becomes real everywhere.

2. **Add a `scope` + scope-id model to `tenant_secret` (the central change).** Today scope is implicit (`repo_owner IS NULL` vs not). Extend `src/db/app-schema.ts` (new migration after `0011`) with an explicit `scope` enum (`org|team|repo|environment`) plus nullable `team_id` (FK team) and `environment_profile_id` (FK environment_profile) columns; replace the two partial unique indexes with scope-aware uniqueness. Keep `repo_owner/repo_name` for repo scope. This generalizes the existing `getEffectiveForRepo` precedence into a scope-precedence chain (env > repo > team > org).

3. **Extend `secret-repo.ts` to a scope-precedence resolver.** Generalize `getEffectiveForRepo` in `src/lib/secret-repo.ts` into `getEffectiveFor({repo?, teamId?, environmentProfileId?})` that layers org → team → repo → environment with later scopes overriding earlier. Add `set`/`list`/`delete` scope params alongside the existing `?repo=`/`?scope=` query handling in `src/index.ts`. RBAC (`permissions.ts` `secret` actions) and scope gates (`secrets:read/write`) already cover the routes — no new auth plumbing.

4. **Add a lifecycle column (`status`: active/disabled/revoked) before doing versions.** A single nullable `status` column on `tenant_secret` + a filter in `secret-repo.ts` reads (default `active`) gives disable/revoke without delete — the smallest slice of the design's `status` field. Defer the full `secret_versions` table until status proves needed; `key_version` can start incrementing on update in the same change.

5. **Tighten runtime delivery to least-privilege (security win, no schema change).** `fetchTenantSecrets()` in `src/do/session-do.ts` (~L1542) currently injects the FULL org/repo set. Once environment scoping (step 2) lands and a session/run can name an `environment_profile_id`, pass it to the new scope resolver so only that environment's effective secrets are injected — moving toward the design's "only inject run-needed secrets."

6. **Optional, parallel: turn repo entitlement from shadow to a real precondition for repo-scoped secrets.** Repo-scoped secrets currently reference free-string `repo_owner/repo_name` (also true of `environment_profile`). Reuse `isRepoEntitled` (`src/lib/repo-entitlement.ts`) in `secret-repo.set` for repo scope so a repo-scoped secret can't be created for a repo the org has no installation for. Independent of flipping `ENTITLEMENT_ENFORCE`.

**Deliberately NOT now:** external vault / Postgres-metadata-only split, `secret_access_policies`, the 9-layer policy engine, `restrictions_json`/`limits_json`, GitHub-action scopes, autodiscovery — all design-only and larger than the scoped-secret goal. The LiteLLM run-scope path stays parked.
