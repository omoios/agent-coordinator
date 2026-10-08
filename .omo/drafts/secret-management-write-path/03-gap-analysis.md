# Gap Analysis — Secret Management Write Path

## Gap 1: No Write Path for Non-Org/Repo Scopes (Small-Medium — ~3 days)

**Severity**: High — team/environment/user-scoped secrets can be RESOLVED at runtime but cannot be CREATED via the API.

**Root cause**: `secretRepo.set()` only handles `scope: 'org'` and `scope: 'repo'`. The scope tuple and phase 4 additions support all 6 scope levels, but the write path never calls `set` with non-org/repo scope types.

**Current evidence**:
- `src/lib/secret-repo.ts:set()` — `scope` parameter only accepts `'org' | 'repo'` (or defaults)
- `src/index.ts` — PUT/DELETE handlers parse `?scope=org|repo` only
- Phase 4 added `scope_type`/`scope_id` columns to the schema but the write path doesn't use them

**Fix direction**:
1. Extend `set()` to accept `scope: 'team' | 'environment' | 'user'` with corresponding `scopeId`
2. Extend REST endpoint to accept `?scope=team&teamId=xxx` or `?scope=environment&environmentProfileId=xxx`
3. Add RBAC validation: `team` scope requires capability to use that team's secrets
4. Add FK validation for scope IDs (verify `teamId` exists in org, `environmentProfileId` exists in org)

## Gap 2: No Secret Lifecycle Status Column (Small — ~2 hours)

**Severity**: Medium — can't disable or revoke individual secrets without deleting them.

**Root cause**: No `status` column on `tenant_secret`. Status was omitted from Phase 4.

**Current evidence**:
- `src/db/app-schema.ts:51-92` — no status column
- `src/lib/secret-repo.ts` — no status filter
- Deleting a secret is the only way to "disable" it

**Fix direction**:
- Add nullable `status` column (enum: `active`, `disabled`, `revoked`)
- Filter in `secret-repo.ts` reads: default to returning only `active`
- Increment `key_version` on status change for audit trail

## Gap 3: MCP env/headers Unprotected (Small — ~1 day)

**Severity**: Medium — MCP server configs can carry secret-shaped values in `env`/`headers` that bypass encryption and redaction.

**Current evidence**:
- `src/lib/mcp-config.ts` — validates shell metachars, path traversal, absolute paths
- No check for secret-like values in `env` or `headers` maps
- These values reach the sandbox unencrypted and leak in bridge response snippets

**Fix direction**:
- Scan `env`/`headers` values for patterns matching stored secret keys
- Warn (or reject) if a value looks like a credential (`sk-*`, `key-*`, etc.)
- Apply redaction to MCP config in bridge snippets

## Gap 4: Dynamic PROVIDER_API_KEYS (Small — ~1 day)

**Severity**: Low-Medium — hardcoded 10-entry set means any provider not in the list gets silently skipped on decrypt failure.

**Current evidence**:
- `src/lib/crypto.ts` — `PROVIDER_API_KEYS` is a hardcoded array of 10 keys
- Keys not in this set: fail decryption → logged but silently skipped
- Adding a new provider key type requires code change

**Fix direction**:
- Derive provider key list from the schema or a config
- OR: treat ALL keys as provider-critical by default (fail-closed)
- OR: make the list dynamic based on known provider prefixes
