# Design & Roadmap — Secret Management Write Path

## Design Decisions

1. **Extend set() signature, don't create a new function** — `set()` already accepts scope params. Add support for scope types beyond org/repo. Minimal API surface change.
2. **Validate scope_id FK at write time** — When writing a team-scoped secret, verify the team ID exists in the org. Same for environment_profile. Fail early, not at runtime.
3. **Secret lifecycle = nullable status column** — Add to `tenant_secret`, default `'active'`. Filter in `getEffectiveSecrets`. Most impactful change for least schema effort.
4. **MCP protection = scan + warn** — Scan `env`/`headers` values for credential-looking patterns on profile create/update. Don't block (it's just config), but warn the operator.

## Work Plan

### Wave 1: Write Path for Team/Environment Scopes (Small-Medium — ~3 days)

**Depends on**: Nothing (Phase 4 schema already supports scope_type/scope_id).

```
1. Extend secretRepo.set() to accept scope: 'team' | 'environment' | 'user'
2. Validate FK: scope_id must reference a real team/environment_profile in the org
3. Extend REST handlers:
   - PUT /api/secrets/:key?scope=team&teamId=xxx
   - PUT /api/secrets/:key?scope=environment&environmentProfileId=xxx
   - GET /api/secrets?scope=team&teamId=xxx
4. Add write-path tests:
   - Create team-scoped secret → read back with correct scope
   - Create env-scoped secret → read back with correct scope
   - Attempt to create with invalid teamId → 400
   - Verify excluded_repos works for team/env scope
```

### Wave 2: Secret Lifecycle Status Column (Small — ~2 hours)

**Depends on**: Nothing (schema change only, no dependency on Wave 1).

```
1. Add `status` column to tenant_secret (nullable, default 'active')
2. Add filter in secret-repo.ts: reads return only 'active' by default
3. Increment key_version on status change
4. Add migration
5. Add tests: disable secret → not returned in getEffectiveSecrets, revoke secret → blocked
```

### Wave 3: MCP env/headers Protection (Small — ~1 day)

**Depends on**: Nothing.

```
1. Add scan in mcp-config.ts for credential-looking patterns in env/headers values
2. Apply redaction to MCP config entries in bridge snippets
3. Add tests: secret-shaped value in MCP config → warning logged, value redacted in snippet
```

### Wave 4: Dynamic PROVIDER_API_KEYS (Small — ~1 day)

**Depends on**: Nothing.

```
1. Derive provider key list from the secret-repo query or a configuration source
2. OR: change the fail-closed behavior to catch ALL decrypt failures, not just listed keys
3. Add test: new provider key added without code change → handled correctly
```

## Effort Summary

| Wave | Effort | Parallel With |
|------|--------|---------------|
| Wave 1: Write path for team/env scopes | ~3 days | Identity Wave 1 |
| Wave 2: Lifecycle status | ~2 hours | Anything |
| Wave 3: MCP protection | ~1 day | Anything |
| Wave 4: Dynamic provider keys | ~1 day | After Wave 1 |
| **Total** | **~1 week** | |
