# Operational Guide — Multi-Tenant Credential Management

**Date:** 2026-05-31
**Applies to:** Agent Coordinator platform (Worker + Modal + Sandbox Runtime)

---

## 1. Managing Secrets

### 1.1 Store an Org-Level Secret

```bash
curl -X PUT https://your-worker.com/api/secrets/FIREWORKS_API_KEY \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"value": "fw_3aBcDeFgHiJkLmNoPqRsTuVwXyZ"}'
```

- Secret is encrypted at rest (AES-256-GCM with HKDF-derived key).
- UNIQUE(organization_id, key) constraint prevents duplicate keys per org.
- The organization is derived from the API key's authentication context.
- The key name MUST match the env var name expected by the sandbox (e.g., `FIREWORKS_API_KEY`, `GROQ_API_KEY`).

### 1.2 Store a Repo-Scoped Secret

```bash
curl -X PUT "https://your-worker.com/api/secrets/DEPLOY_TOKEN?repo=acme/web-app" \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"value": "tok_abc123def456"}'
```

- Repo-scoped secrets override org-level secrets with the same key name.
- The repo format is `owner/name` (lowercase, no trailing slash).
- `?repo=` is a query parameter appended to the URL.

### 1.3 List Secrets

```bash
# List org-level secrets
curl -X GET "https://your-worker.com/api/secrets" \
  -H "Authorization: Bearer $AC_API_KEY"

# List repo-scoped secrets for a specific repo
curl -X GET "https://your-worker.com/api/secrets?scope=repo&repo=acme/web-app" \
  -H "Authorization: Bearer $AC_API_KEY"

# List effective secrets for a repo (org + repo-scoped merged)
curl -X GET "https://your-worker.com/api/secrets?repo=acme/web-app" \
  -H "Authorization: Bearer $AC_API_KEY"
```

When listing without `?scope=`, the default is org-level only. Use `?repo=owner/name` (without `?scope=`) to get the effective merge for a repo.

### 1.4 Exclude a Repo from an Org-Level Secret

```bash
curl -X PUT "https://your-worker.com/api/secrets/FIREWORKS_API_KEY" \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "value": "fw_3aBcDeFgHiJkLmNoPqRsTuVwXyZ",
    "excluded_repos": ["acme/internal-tool"]
  }'
```

- `excluded_repos` is a JSON array of repo slugs (each `owner/name`).
- Repos in the exclusion list will NOT receive this secret during sandbox spawn.
- `excluded_repos` is only valid for org-level secrets. It is rejected if combined with `?repo=`.
- Duplicate entries and malformed slugs are rejected with 400.

### 1.5 Rotate a Key

```bash
# PUT the new value — same endpoint, no special rotation flag
curl -X PUT "https://your-worker.com/api/secrets/ANTHROPIC_API_KEY" \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"value": "sk-ant-new-key-value"}'
```

- The new value is stored in D1 immediately.
- **Next sandbox spawn** picks up the new value automatically.
- **Running sandboxes** retain the old key in their env vars and auth.json until they die.
- If the encryption key is also being rotated, the system uses `ENCRYPTION_KEY_PREVIOUS` as a fallback during the transition period. See section 1.6.

### 1.6 Encrypt a Key After Encryption Key Rotation

If the platform's `ENCRYPTION_KEY` has been rotated:

```bash
# 1. Set ENCRYPTION_KEY_PREVIOUS to the old key
# (in wrangler.jsonc or Cloudflare dashboard env vars)
# 2. PUT the secret value normally — it will be re-encrypted with the new key
curl -X PUT "https://your-worker.com/api/secrets/GROQ_API_KEY" \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"value": "gsk_new_value"}'
```

The system's `decryptWithFallback()`:
1. Tries `ENCRYPTION_KEY` first.
2. On failure, retries with `ENCRYPTION_KEY_PREVIOUS`.
3. Logs `secrets.key_rotation_fallback` when the previous key succeeds.
4. Only throws an error if BOTH keys fail.

Set `ENCRYPTION_KEY_PREVIOUS` as an environment variable in the Worker and Modal function configuration. After all secrets have been re-saved with the new key, remove `ENCRYPTION_KEY_PREVIOUS`.

### 1.7 Revoke a Key

```bash
curl -X DELETE "https://your-worker.com/api/secrets/COMPROMISED_API_KEY" \
  -H "Authorization: Bearer $AC_API_KEY"

# Revoke a repo-scoped key
curl -X DELETE "https://your-worker.com/api/secrets/DEPLOY_TOKEN?repo=acme/internal-tool" \
  -H "Authorization: Bearer $AC_API_KEY"
```

- The secret is removed from D1 immediately.
- **Running sandboxes** keep the old key in their environment until they die.
- **Next sandbox spawn** will not have the key (smoke test will report it as missing).
- There is no revocation signal sent to running sandboxes — they must be restarted for the change to take effect.

---

## 2. Provider Credential Mapping

Each provider maps to a specific env var name in the sandbox. These are the provider prefixes and their expected env var names:

| Provider Prefix | Env Var Name | Notes |
|----------------|--------------|-------|
| `anthropic` | `ANTHROPIC_API_KEY` | Platform has shared fallback key |
| `openai` | `OPENAI_API_KEY` | Platform has shared fallback key; also used for Codex |
| `fireworks-ai` | `FIREWORKS_API_KEY` | Path-based model IDs (`/accounts/{org}/routers/{name}`) |
| `gemini` | `GEMINI_API_KEY` | |
| `groq` | `GROQ_API_KEY` | |
| `openrouter` | `OPENROUTER_API_KEY` | |
| `deepseek` | `DEEPSEEK_API_KEY` | |
| `together` | `TOGETHER_API_KEY` | |
| `zai` | `ZAI_API_KEY` | |
| `ollama` | `OLLAMA_API_KEY` | Likely local only |

When a user configures a model like `groq/llama-3`, the system:
1. Splits on `/` to get provider=`groq`, model=`llama-3`
2. Looks up tenant secrets for `GROQ_API_KEY`
3. If found: injects it as `user_env_vars` (wins over shared fallback)
4. If not found: smoke test endpoint returns 422 with `provider: "groq"` and `expected_secret: "GROQ_API_KEY"`

The provider key map is defined in two places:
- **Worker side:** `handleSmokeTest()` in `session-do.ts` (for smoke test validation)
- **Bridge side:** `_PROVIDER_SECRET_MAP` in `bridge.py` (for 401/403 detection and remediation)

---

## 3. Smoke Testing

### 3.1 Via API

```bash
# Smoke test a specific model
curl -X POST "https://your-worker.com/api/sessions/:id/smoke-test" \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "groq/llama-3"}'

# Use the session's default model
curl -X POST "https://your-worker.com/api/sessions/:id/smoke-test" \
  -H "Authorization: Bearer $AC_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### 3.2 Response Codes

| Status | Meaning | Body |
|--------|---------|------|
| 200 | Provider key is valid and model responds | `{ "success": true, "provider": "groq", "model": "llama-3", "latency_ms": 1234, "response_snippet": "..." }` |
| 400 | No model specified and session has no default | `{ "success": false, "error_class": "no_model" }` |
| 401 | Provider rejected the key (auth failure) | `{ "success": false, "provider": "groq", "status": 401, "error_class": "provider_auth_failure", "remediation": "Check that: 1) ... 2) ... 3) ..." }` |
| 409 | No sandbox connected to this session | `{ "success": false, "error_class": "sandbox_not_connected" }` |
| 422 | Tenant has no key for this provider | `{ "success": false, "provider": "groq", "expected_secret": "GROQ_API_KEY", "error_class": "missing_provider_key" }` |

### 3.3 Via write-auth (Inside Sandbox)

```bash
# Inside the sandbox container, test a specific model
write-auth --smoke fireworks-ai/accounts/fireworks/models/llama-v3p1-8b

# Expected output:
# Smoke test PASS: fireworks-ai/accounts/fireworks/models/llama-v3p1-8b (452ms)
```

---

## 4. Incident Debugging Guide

### 4.1 "All providers failing" — Shared key rate-limited

**Symptoms:** All sandboxes report auth failures across all tenants.

**Debug:**
1. Check sandbox env vars: Are `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` present?
2. Check if the failing provider is using the platform's shared fallback key.
3. Check Modal dashboard for `llm-secrets` secret — verify it has valid keys.
4. Check D1 for tenant-specific keys — if present, the key should be visible in `tenant_secret` table.

**Fix:**
- Rotate the shared key at the platform provider dashboard.
- Encourage tenants to bring their own keys (store via `PUT /api/secrets`).

### 4.2 "This specific tenant's prompts fail" — Missing or wrong key

**Symptoms:** One org consistently fails, others work fine.

**Debug:**
1. Smoke test the tenant's model:
   ```bash
   curl -X POST "https://your-worker.com/api/sessions/:id/smoke-test" \
     -H "Authorization: Bearer $TENANT_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"model": "fireworks-ai/accounts/fireworks/models/llama-v3p1-8b"}'
   ```
2. If 422: tenant hasn't stored a key for this provider. Tell them to `PUT /api/secrets`.
3. If 401: key is wrong or revoked. Ask tenant to rotate their key.
4. If 200: the key is fine — check the model string for correctness.

### 4.3 "Provider 401/403" — Auth failure detected

The system detects provider auth failures via 9 error patterns (Python bridge.py). When detected:

1. The bridge returns `provider_auth_failure` with the provider name and expected env var name.
2. The SessionDO translates this to a 401 HTTP response with remediation text.
3. The remediation text includes three checks:
   - Is the API key correctly configured for the org?
   - Has the key been revoked by the provider?
   - Is the model string correct?

**Manual debugging:**
```bash
# 1. Check tenant secrets
curl -X GET "https://your-worker.com/api/secrets" \
  -H "Authorization: Bearer $TENANT_API_KEY"

# 2. If the key exists, smoke-test it
curl -X POST "https://your-worker.com/api/sessions/:id/smoke-test" \
  -H "Authorization: Bearer $TENANT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "groq/llama-3"}'

# 3. If smoke test passes but prompts still fail, check:
#    - Sandbox logs for the actual provider error response
#    - Whether the provider's API status page shows an outage
```

### 4.4 "Secret decryption failure" — Sandbox spawn halts

**Symptoms:** Sandbox spawn fails with "sandbox state: failed". No sandbox logs show credential injection.

**Debug:**
1. Check Worker logs for `secrets.decrypt_failed` event — includes the key name.
2. Verify `ENCRYPTION_KEY` in Worker environment variables.
3. If you recently rotated the encryption key, verify `ENCRYPTION_KEY_PREVIOUS` is set.
4. Re-save all provider keys to re-encrypt with the new key (see section 1.6).

**Recovery:**
```bash
# 1. Set ENCRYPTION_KEY_PREVIOUS to old encryption key (in wrangler.jsonc or dashboard)
# 2. Re-save each provider key
# 3. Try spawning a new sandbox
```

### 4.5 "Cross-org access" — Verifying isolation

If you suspect a tenant can access another org's secrets:

```bash
# As org A, try to access org B's session
curl -X POST "https://your-worker.com/api/sessions/ORG_B_SESSION_ID/smoke-test" \
  -H "Authorization: Bearer ORG_A_API_KEY"

# Expected: 404 (cross-org) or 409 (session not initialized)
```

The system enforces cross-org isolation at two levels:
- **Route level:** `resolveSessionAndDo()` checks `userOrgId !== sessionRow.organizationId`
- **Data level:** `secret-repo.ts` filters all queries by `organizationId`
- **Namespace level:** DO IDs use `sandbox:{org}:{session}` structure

### 4.6 "Stale creds after rotation" — Old key persists

**Symptoms:** After rotating a key, some sandboxes still fail with old-key errors.

**Expected behavior:** Running sandboxes keep the old key until they die. The new key is picked up on the next spawn. This is by design — containers are not notified of credential changes.

**If you need immediate propagation:**
1. Delete the old secret (if compromised):
   ```bash
   curl -X DELETE "https://your-worker.com/api/secrets/COMPROMISED_KEY"
   ```
2. Store the new secret:
   ```bash
   curl -X PUT "https://your-worker.com/api/secrets/COMPROMISED_KEY" \
     -H "Authorization: Bearer $AC_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"value": "new_key_value"}'
   ```
3. Restart the sandbox (old sandbox dies, new spawn gets the fresh key).

---

## 5. Sandbox Secret Injection Architecture

### Data Flow

```
PUT /api/secrets/:key          → D1 tenant_secret table (encrypted)
                                  ↓
Session spawn (doSpawn())      
  fetchTenantSecrets(org, repo)→ D1 SELECT (decrypt)
                                  ↓
buildSandboxEnvVars()          → user_env_vars (org + repo-scoped merged)
                                  ↓
_inject_fallback_secrets()     → only if key NOT in user_env_vars
                                  ↓
Modal Sandbox.create()         → container starts with env vars
                                  ↓
entrypoint.py: start_opencode()
  → write-auth --cleanup       → reads env vars → writes auth.json
  → _setup_openai_oauth()      → only if model starts with "openai/"
  → OpenCode starts             → reads auth.json for credentials
```

### Key Design Rules

1. **Tenant-owned keys always win over shared platform defaults.**
2. Shared Modal secrets are read via `os.environ` in the calling function, NOT injected via Modal's `secrets` parameter.
3. `write-auth --cleanup` always runs (all boot modes) to remove stale credentials from images/snapshots.
4. Provider key decryption failures halt spawn. Non-provider key failures are silently skipped.
5. Snapshot restores use the same injection path as fresh spawns.

---

## 6. Monitoring & Alerting

### Key Structured Events

| Event | When | What It Logs |
|-------|------|-------------|
| `secrets.injected` | On sandbox spawn | Key names (not values), count, scope (org/repo), repo_owner, repo_name |
| `secrets.fallback_used` | On fallback injection | Which key used the shared fallback |
| `secrets.decrypt_failed` | On decryption failure | Key name (not value) |
| `secrets.key_rotation_fallback` | On rotation fallback | Key name, used_key="previous" |
| `model.provider_selected` | On model resolution | Model name, derived provider |
| `smoke_test.run` | On smoke test | Provider, model, organization_id, latency_ms |
| `cost.provider_recorded` | On per-prompt cost | Provider, model, amount |
| `provider_auth_error` | On 401/403 detection | Provider, error_class |

### Audit Logging

The `secrets.*` events form the audit trail for credential operations. All structured events carry `organization_id` and either `session_id` or `sandbox_id` for tenant-scoped filtering.

---

## 7. CI/CD

### Running Tests

```bash
# TypeScript tests (Worker/D1)
npx vitest run
npx vitest run test/route.test.ts -t "Secrets"
npx vitest run test/route.test.ts -t "smoke"
npx vitest run test/session-do.test.ts
npx vitest run test/observability-redaction.test.ts
npx vitest run test/tracing.test.ts

# Sandbox runtime tests
cd packages/sandbox-runtime
uv run pytest tests/ --ignore=tests/test_codex_auth_plugin_setup.py

# Modal infra tests
cd packages/modal-infra
uv run pytest tests/

# Evidence audit
./scripts/audit-evidence.sh --value-only
```

### CI Workflow

6 jobs in `.github/workflows/ci.yml`:
1. `typescript-tests` — Vitest + redaction grep
2. `sandbox-runtime-tests` — Pytest (310 tests)
3. `sandbox-runtime-lint` — Ruff check
4. `modal-infra-tests` — Pytest (121 tests)
5. `modal-infra-lint` — Ruff check
6. `live-smoke` — SDK smoke test (requires AC_API_KEY secret)

Concurrency group: `ci-${{ github.ref }}` with cancel-in-progress.
