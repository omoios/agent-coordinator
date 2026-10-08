# Surface Mapping — Secret Management Write Path

## Layer 1: Schema

### `tenant_secret` Table (`src/db/app-schema.ts:51-92`)

**Current columns**: id, organization_id (FK cascade), key, encrypted_value, key_version(=1), key_id, iv, tag, repo_owner(nullable), repo_name(nullable), excluded_repos(nullable JSON), created_by_user_id, created_at, updated_at

**Phase 4 additions**: scope_type (enum: org/team/repo/environment/user/run), scope_id (nullable, FK polymorphic), team_id (nullable FK team), environment_profile_id (nullable FK env_profile), status (nullable), scope-aware unique indexes

**Current unique indexes**:
- `(org,key) WHERE repo_owner IS NULL` (org-level)
- `(org,repo_owner,repo_name,key) WHERE repo_owner IS NOT NULL` (repo-level)

### `secret_versions` Table (Phase 4)

**Columns**: id, tenant_secret_id, version, encrypted_value, iv, tag, key_id, created_by_user_id, created_at

### `secret_access_policies` Table (Phase 4)

**Columns**: id, tenant_secret_id, principal_type (user/role/team), principal_id, capability, created_at

## Layer 2: Secret CRUD

### `set()` — Current (`src/lib/secret-repo.ts`)

**Only supports**: `org` and `repo` scopes
- `scope='org'` → upsert WHERE organization_id + key
- `scope='repo'` → upsert WHERE organization_id + repo_owner + repo_name + key
- **Missing**: `team`, `environment`, `user`, `run` scope types

### `getEffectiveSecrets()` — Phase 4

**Scope precedence**: org → team → repo → environment → user → run
- Later scopes override earlier (repo value > team value > org value)
- `excluded_repos` only applies at org level (org-wide secrets minus specific repos)
- Access policy allowlist narrows by principal capabilities

### `get()`, `list()`, `delete()` — Current

All support scope filtering: `?repo=` or `?scope=org|repo`
**Missing**: `?scope=team|environment|user` with corresponding scope_id

## Layer 3: Runtime Delivery

### `fetchTenantSecrets()` (`src/do/session-do.ts:~L1542`)

**Current flow**:
```
getSession(doId) → { team_id, environment_profile_id }
  → if repo-bound: getEffectiveSecrets({ organizationId, repo, teamId, environmentProfileId })
  → else: getEffectiveSecrets({ organizationId, teamId, environmentProfileId })
  → returns { key: decrypted_value, ... }
```

**Now supports**: Team/environment scope RESOLUTION (Phase 4 #3)
**Still missing**: Write path to CREATE team/env-scoped secrets → `set()` doesn't accept scope_type=team

## Layer 4: REST Surface

### `PUT /api/secrets/:key` 
- Supports: `?repo=` for repo scope, `?scope=org|repo`
- **Missing**: `?scope=team&teamId=xxx` or `?scope=environment&environmentProfileId=xxx`

### `GET /api/secrets`
- Supports: `?repo=` / `?scope=org|repo`
- **Missing**: Team/environment/user scope filters

### `DELETE /api/secrets/:key`
- Same scope limitation

## Layer 5: MCP Config

### `src/lib/mcp-config.ts`

**Current protection**: Rejects shell metachars, path traversal, absolute paths
**Missing protection**: `env`/`headers` maps can carry secret-shaped values that are neither encrypted nor redacted

## Layer 6: PROVIDER_API_KEYS

### `src/lib/crypto.ts`

**Current**: Hardcoded 10-entry set that gates fail-closed behavior
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `FIREWORKS_API_KEY`, `ZAI_API_KEY`, `GOOGLE_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, `TOGETHER_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY`
- Keys not in this set fail decryption silently → skipped
