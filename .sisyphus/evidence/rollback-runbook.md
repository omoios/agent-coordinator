# Rollback Runbook — Multi-Tenant Model Provider

**Date:** 2026-05-31
**Scope:** D1 schema migration, Worker code, Modal infra, Sandbox runtime

---

## Principles

- **Rollback order:** Data first (schema), then infra (Modal), then compute (Worker), then runtime (sandbox). Each rollback reverts one layer at a time so you can verify stability before proceeding.
- **Verify between steps:** After each layer, run `npx vitest run test/route.test.ts -t "smoke"` to confirm the smoke test endpoint still responds.
- **Acceptable downtime:** Schema rollback is fast (< 1s). Worker rollback uses `wrangler rollback`. Modal/container rollback requires deployment.

---

## Step 1: D1 Schema Rollback

If the `tenant_secret` migration (0007) causes issues, revert to the pre-migration schema.

### Option A: Rollback via drizzle-kit (if migration was the most recent)

```bash
# Generate a rollback migration
npx drizzle-kit generate --name rollback_repo_scoped_secrets

# Manually write reverse SQL (drizzle-kit cannot auto-generate rollbacks for
# partial unique index changes). Write a file drizzle/0008_rollback.sql:
#
# -- Reverse of 0007_repo_scoped_secrets.sql
# DROP INDEX IF EXISTS tenant_secret_repo_scope_idx;
# DROP INDEX IF EXISTS tenant_secret_repo_key_idx;
# DROP INDEX IF EXISTS tenant_secret_org_key_idx;
# CREATE UNIQUE INDEX tenant_secret_org_key_idx ON tenant_secret (organization_id, key);
# ALTER TABLE tenant_secret DROP COLUMN excluded_repos;
# ALTER TABLE tenant_secret DROP COLUMN repo_name;
# ALTER TABLE tenant_secret DROP COLUMN repo_owner;
```

### Option B: Direct SQL rollback in production

```bash
# Exec via wrangler d1 execute
npx wrangler d1 execute <DB_NAME> --command "
  DROP INDEX IF EXISTS tenant_secret_repo_scope_idx;
  DROP INDEX IF EXISTS tenant_secret_repo_key_idx;
  DROP INDEX IF EXISTS tenant_secret_org_key_idx;
  CREATE UNIQUE INDEX tenant_secret_org_key_idx ON tenant_secret (organization_id, key);
  ALTER TABLE tenant_secret DROP COLUMN excluded_repos;
  ALTER TABLE tenant_secret DROP COLUMN repo_name;
  ALTER TABLE tenant_secret DROP COLUMN repo_owner;
"
```

**Replace `<DB_NAME>`** with your D1 database binding name (e.g., `DB` or `AGENT_COORDINATOR_DB`).

### Option C: Point-in-time restore

If the data in `tenant_secret` is corrupted and you have a backup:

```bash
npx wrangler d1 backup list <DB_NAME>
# Pick the backup ID from before the migration
npx wrangler d1 backup restore <DB_NAME> <BACKUP_ID>
```

### Verify after rollback

```bash
npx wrangler d1 execute <DB_NAME> --command "
  SELECT organization_id, key FROM tenant_secret LIMIT 5;
"
# Confirm no repo_owner/repo_name/excluded_repos columns exist
# Test that secrets endpoints still work
curl -X GET https://your-worker.com/api/secrets \
  -H "Authorization: Bearer $TOKEN"
```

---

## Step 2: Worker Code Rollback

Revert the deployed Worker to the previous stable version.

```bash
# List recent deployments to find the version before multi-tenant changes
npx wrangler deployments list

# Rollback to the version before the multi-tenant changes
# (replace <DEPLOYMENT_ID> with the target version)
npx wrangler rollback --deployment-id <DEPLOYMENT_ID>

# Alternatively, deploy a specific tag
npx wrangler deploy --tag pre-multi-tenant
```

**Key files to watch during rollback:**
- `src/do/session-do.ts` — `fetchTenantSecrets()` reverts to `getAllDecrypted()` only
- `src/lib/secret-repo.ts` — `getEffectiveForRepo()`, `getRepoScoped()` become unused but harmless
- `src/lib/crypto.ts` — `SecretError` and `decryptWithFallback()` become unused but harmless
- `src/index.ts` — `?repo=`, `?scope=`, `excluded_repos` parameters become unsupported (API returns 400)

### Verify after rollback

```bash
npx vitest run test/route.test.ts -t "Secrets"
# Expect: fewer tests pass (new tests for repo-scoped features will fail — that's expected)
```

---

## Step 3: Modal Infra Rollback

If the Modal deployment (`packages/modal-infra`) has issues:

```bash
cd packages/modal-infra

# Revert manager.py to previous version
git checkout HEAD~1 -- src/sandbox/manager.py
git checkout HEAD~1 -- src/web_api.py

# Deploy the reverted version
modal deploy src/app.py
```

**Key changes to revert in `manager.py`:**
- `secrets=[]` → `secrets=[llm_secrets]` in `create_sandbox()` and `restore_from_snapshot()`
- Remove `_inject_fallback_secrets()` method
- Remove `PROVIDER_FALLBACK_KEYS` constant

**Changes to revert in `web_api.py`:**
- Remove `llm_secrets` from `api_create_sandbox` and `api_restore_sandbox` decorator secrets

### Verify after rollback

```bash
cd packages/modal-infra && uv run pytest tests/ -x
# Expect: 121 passed (all tests revert to pre-multi-tenant state)
```

---

## Step 4: Sandbox Runtime Rollback

If the sandbox runtime deployment has issues:

```bash
cd packages/sandbox-runtime

# Revert entrypoint.py and bridge.py
git checkout HEAD~1 -- src/agent_coordinator_sandbox_runtime/entrypoint.py
git checkout HEAD~1 -- src/agent_coordinator_sandbox_runtime/bridge.py

# Build and deploy
modal deploy src/agent_coordinator_sandbox_runtime/entrypoint.py
```

**Key changes to revert in `entrypoint.py`:**
- Remove `--cleanup` from `write-auth` args
- OAuth gate stays (it was pre-existing, harmless)
- Bare model handling stays (pre-existing, harmless)

**Changes to revert in `bridge.py`:**
- `_detect_provider_auth_error()` becomes unused but harmless
- `_PROVIDER_AUTH_PATTERNS` and `_PROVIDER_SECRET_MAP` become dead code but harmless
- Bare model → "unknown" handling stays (pre-existing)

### Verify after rollback

```bash
cd packages/sandbox-runtime && uv run pytest tests/ -x --ignore=tests/test_codex_auth_plugin_setup.py
# Expect: 310 passed
```

---

## Rollback Verification Checklist

After all rollback steps, verify:

- [ ] `GET /api/secrets` returns org-level secrets (no repo params)
- [ ] `PUT /api/secrets/:key` creates org-level secrets
- [ ] `POST /api/sessions/:id/smoke-test` returns 404 or fails cleanly (endpoint may not exist in reverted Worker)
- [ ] Sandbox spawns with shared `llm-secrets` (tenant secrets no longer injected)
- [ ] `npx vitest run test/route.test.ts -t "Secrets"` passes with pre-multi-tenant test count
- [ ] CI workflow runs clean (some new test suites will fail — that's expected and acceptable)

---

## Partial Rollback Strategies

### Roll back schema only, keep code
If the schema migration caused an issue but the code is fine:
1. Run Step 1 (schema rollback)
2. Old code handles missing columns gracefully (they're nullable + default NULL)
3. Smoke test: verify secrets endpoint works

### Roll back code only, keep schema
If the Worker deployment has a bug but you want to preserve the new schema:
1. Run Step 2 (Worker rollback)
2. Old code ignores new columns (they're nullable, `SELECT *` includes them but code doesn't reference)
3. When deploying the fix, the existing data is ready

### Roll back Modal only, keep Worker + schema
If the Modal deploy has a key-injection bug:
1. Run Step 3 (Modal rollback)
2. Worker continues serving with shared key fallback (pre-multi-tenant behavior)
3. Tenant-specific keys are not injected but the platform shared key works

---

## Emergency Commands (One-Shot Rollback)

If you need to roll back everything at once (e.g., production outage):

```bash
# 1. Schema
npx wrangler d1 execute <DB_NAME> --file=drizzle/0008_rollback.sql

# 2. Worker
npx wrangler rollback --deployment-id <PRE_MULTI_TENANT_DEPLOYMENT>

# 3. Modal infra
cd packages/modal-infra && git checkout HEAD~1 -- src/sandbox/manager.py src/web_api.py && modal deploy src/app.py

# 4. Sandbox runtime
cd packages/sandbox-runtime && git checkout HEAD~1 -- src/agent_coordinator_sandbox_runtime/entrypoint.py src/agent_coordinator_sandbox_runtime/bridge.py && modal deploy src/agent_coordinator_sandbox_runtime/entrypoint.py
```
