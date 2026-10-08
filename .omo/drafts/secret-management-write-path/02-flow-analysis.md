# Flow Analysis — Secret Management Write Path

## Flow 1: Create Org-Level Secret (Current, Works)

```
PUT /api/secrets/MY_API_KEY { value: "sk-..." }
  → requireAuth, resolveContext
  → requireScope('secrets:write'), requireCapability('create')
  → secretRepo.set({ key: "MY_API_KEY", value: "sk-...", scope: 'org' })
  → Upsert WHERE organization_id + key AND repo_owner IS NULL
  → Encrypt with per-org AES-GCM key
  → Write to tenant_secret (scope_type='org', scope_id=null)
  → Audit: SECRET_CREATED (name only, never value)
```

## Flow 2: Create Repo-Level Secret (Current, Works)

```
PUT /api/secrets/MY_API_KEY?repo=owner/name { value: "sk-..." }
  → secretRepo.set({ key: "...", value: "...", scope: 'repo', repoOwner: owner, repoName: name })
  → Upsert WHERE org + repo_owner + repo_name + key
  → scope_type='repo', scope_id=null, repo_owner/name set
```

## Flow 3: Create Team-Level Secret (BROKEN — missing write path)

```
PUT /api/secrets/MY_API_KEY?scope=team&teamId=xxx { value: "sk-..." }
  → `set()` doesn't accept scope=team or teamId param
  → Falls through to default org scope
  → ❌ Secret is written as org-level, not team-level
```

## Flow 4: Resolve Effective Secrets (Phase 4, Working)

```
fetchTenantSecrets({ organizationId, repo?, teamId?, environmentProfileId? })
  → getEffectiveSecrets({ org, repo, teamId, envProfId })
  → Start with org-level secrets
  → Overlay team-level secrets (if teamId provided)
  → Overlay repo-level secrets (if repo provided, wins over team)
  → Overlay environment secrets (if envProfId provided, wins over repo)
  → Apply access policies (narrow by user's capabilities)
  → Return Map<key, decrypted_value>
```

## Flow 5: Runtime Injection

```
doSpawn → buildSandboxEnvVars()
  → fetchTenantSecrets(org, repo?, teamId?, envProfileId?)
  → Merge user secrets UNDER systemVars (RESERVED_SYSTEM_KEYS win)
  → Provider-key decrypt failure → halt spawn
  → Other errors → fallback to {}
  → Log injection by key NAME only
  → Attach to user_env_vars for Modal
```

## Flow 6: Version Creation (Phase 4, Working)

```
set() with existing key
  → Increment key_version
  → Create secret_versions row with previous encrypted_value
  → Encrypt new value with fresh key/IV/tag
  → Update tenant_secret row
  → Rollback: revert to previous version's encrypted_value
```

## Flow 7: MCP Config Secret Leak (Broken — unprotected)

```
Environment profile has MCP server with env vars
  → src/lib/mcp-config.ts validates shell metachars, path traversal
  → BUT: env/headers maps pass through with secret-shaped values
  → Values reach sandbox UNENCRYPTED and UNREDACTED
  → If logged or exposed in bridge snippet → plaintext leak
```
