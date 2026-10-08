# Design & Implementation Roadmap

## Remaining Gaps (Verified Against Actual Code)

### GAP-01: No `write-auth` Script (Score Impact: Critical)

**What**: There is no script that reads `ANTHROPIC_API_KEY`, `FIREWORKS_API_KEY`,
etc. from environment variables and writes them to `~/.local/share/opencode/auth.json`.

**Current score**: Criterion 3.5 = 0/10

**Fix**: Create `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/write-auth.js`
— a Node.js CLI that:
1. Scans env vars for known provider keys
2. Reads existing auth.json (merges, doesn't overwrite unrelated entries)
3. Writes with 0o600 permissions
4. Supports `--dry-run` and `--help`

**Provider mapping**:
| Env Var | Provider Name | auth.json Entry |
|---------|---------------|-----------------|
| `ANTHROPIC_API_KEY` | `anthropic` | `{ "type": "api", "key": "$VAR" }` |
| `OPENAI_API_KEY` | `openai` | `{ "type": "api", "key": "$VAR" }` |
| `FIREWORKS_API_KEY` | `fireworks-ai` | `{ "type": "api", "key": "$VAR" }` |
| `GEMINI_API_KEY` | `google` | `{ "type": "api", "key": "$VAR" }` |
| `GROQ_API_KEY` | `groq` | `{ "type": "api", "key": "$VAR" }` |
| `OPENROUTER_API_KEY` | `openrouter` | `{ "type": "api", "key": "$VAR" }` |
| `DEEPSEEK_API_KEY` | `deepseek` | `{ "type": "api", "key": "$VAR" }` |
| `TOGETHER_API_KEY` | `together` | `{ "type": "api", "key": "$VAR" }` |
| `ZAI_API_KEY` | `zai-coding-plan` | `{ "type": "api", "key": "$VAR" }` |
| `OLLAMA_API_KEY` | `ollama-cloud` | `{ "type": "api", "key": "$VAR" }` |
| `OPENAI_OAUTH_REFRESH_TOKEN` | `openai` | `{ "type": "oauth", "refresh": "managed-by-cp", ... }` |

**Design decision**: Simple key-value mapping table. No dynamic discovery.
New providers require updating the mapping table. Acceptable trade-off.

---

### GAP-02: No `write-auth` Auto-Execution (Score Impact: High)

**What**: The `write-auth` script will be installed in `/usr/local/bin/` by
`_install_bin_scripts()` but never executed. Tenant secrets arrive as env vars
but OpenCode reads from auth.json, not env vars.

**Current score**: Criterion 3.5 = 0/10

**Fix**: In `entrypoint.py:start_opencode()`, after `_install_bin_scripts()`, add:

```python
import subprocess
try:
    result = subprocess.run(["write-auth"], capture_output=True, text=True, timeout=10)
    if result.returncode == 0:
        self.log.info("auth.rewritten", output=result.stdout.strip())
    else:
        self.log.warn("auth.rewrite_error", stderr=result.stderr.strip())
except Exception as e:
    self.log.warn("auth.rewrite_exception", exc=e)
```

**Timing**: Run AFTER `_setup_openai_oauth()` (if applicable) so the OAuth entry
is preserved and `write-auth` merges on top.

---

### GAP-03: No Smoke Test Mechanism (Score Impact: Critical)

**What**: No way to validate that a given API key + model combination works.

**Current score**: Criterion 7 = 0.6/10

**Fix**: Provide TWO mechanisms:

**Option A (Recommended)**: `POST /api/sessions/:id/smoke-test` endpoint

```json
Request:
{
  "model": "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
  "api_key": "fw_...",
  "prompt": "Reply with one word: hello"
}

Response:
{
  "success": true,
  "latency_ms": 1200,
  "tokens": { "input": 10, "output": 5 },
  "response": "Hello"
}
```

**Flow**:
1. Store API key as ephemeral secret for this session only
2. Rebuild auth.json via `write-auth`
3. Send test prompt to specified model
4. Return pass/fail + timing

**Option B**: `test-model` CLI inside sandbox

```bash
test-model fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo
→ ✓ Prompt succeeded (200ms, 142 tokens)
```

Uses OpenCode's HTTP API directly: `POST /session/{id}/prompt_async`.

**Recommendation**: Build Option A as the primary API endpoint. Option B as a
simple shell script for sandbox debugging.

---

### GAP-04: Modal `llm-secrets` Anthropic-Only (Score Impact: Medium)

**What**: `app.py:44-47` defines `llm_secrets` with only `ANTHROPIC_API_KEY` as
required. This single shared Modal secret is injected into every tenant's sandbox.

**Current score**: Criterion 2.7 = 2/10, Criterion 6.5 = 2/10

**Fix**: Two options:

**Option A (Recommended)**: Add more required keys to the existing Modal secret:
```python
llm_secrets = modal.Secret.from_name(
    "llm-api-keys",
    required_keys=[
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
    ],
)
```
The `llm-api-keys` Modal secret can already hold arbitrary keys. Adding them to
`required_keys` just makes Modal enforce their presence at deploy time.

**Option B (Better isolation)**: Remove `llm_secrets` from sandbox creation and
rely entirely on per-tenant `user_env_vars`. This eliminates the shared-secret
problem but means sandboxes without tenant secrets have no LLM access.

**Recommendation**: Option A first (low effort, immediate improvement). Evaluate
Option B when per-tenant isolation requirements tighten.

---

### GAP-05: Entrypoint Anthropic Fallback for Bare Models (Score Impact: Low)

**What**: `entrypoint.py:664`: `prefix = session_provider or "anthropic"` — if
a model string arrives without a `/`, it's qualified with `"anthropic"`.

**Current score**: Criterion 2.5 = 7/10

**Fix**: Change the fallback to either:
1. Reject bare models: skip setting model in `opencode_config`
2. Use `"unknown"` as provider (matching the bridge's behavior)

**Recommendation**: Reject bare models with a log warning. The entrypoint is the
last line of defense — if a bare model reaches it, something upstream is broken.

---

### GAP-06: Env Var Blocklist Too Narrow (Score Impact: Low)

**What**: `session-do.ts:22-29`: `RESERVED_SYSTEM_KEYS` has only 6 entries.
Dangerous vars like `PATH`, `HOME`, `LD_PRELOAD`, `NODE_OPTIONS`, `PYTHONPATH`
are not blocked.

**Current score**: Criterion 3.7 = 5/10, Criterion 6.2 = 5/10

**Fix**: Two options:

**Option A (Recommended)**: Prefix all tenant secrets with `TENANT_`:
```
Tenant stores: FIREWORKS_API_KEY = "fw_..."
Env becomes:   TENANT_FIREWORKS_API_KEY = "fw_..."
write-auth reads: TENANT_* → strips prefix → writes auth.json
```

This provides namespace isolation. No env var collision possible.

**Option B**: Expand the reserved set to include known-dangerous vars:

```typescript
const RESERVED_SYSTEM_KEYS = new Set([
  "SANDBOX_ID", "CONTROL_PLANE_URL", "SANDBOX_AUTH_TOKEN",
  "REPO_OWNER", "REPO_NAME", "PYTHONUNBUFFERED",
  "PATH", "HOME", "LD_PRELOAD", "LD_LIBRARY_PATH",
  "NODE_OPTIONS", "PYTHONPATH", "PYTHONHOME",
  "BUN_ENV", "DENO_DIR", "npm_config_*",
]);
```

**Recommendation**: Do both — prefix tenant vars AND expand the blocklist.
Defense in depth.

---

### GAP-07: No Audit Logging for Secret Injection (Score Impact: Low)

**What**: When `fetchTenantSecrets()` succeeds, no log records which keys were
injected. Only errors are logged.

**Fix**: Add structured logging in `doSpawn()`:
```typescript
this.log.info("secrets.injected", {
  count: Object.keys(tenantSecrets).length,
  keys: Object.keys(tenantSecrets),  // key names only, not values
  sandbox_id: sbxId,
  organization_id: session.organization_id,
});
```

**Risk**: Key names could leak which providers a tenant uses. Acceptable.

---

## Implementation Waves

### Wave 1: `write-auth` Script + Auto-Execute (GAP-01 + GAP-02)

| File | Change | Risk |
|------|--------|------|
| `.../bin/write-auth.js` | NEW — CLI script scanning env vars → auth.json | Low |
| `.../entrypoint.py` | Add `subprocess.run(["write-auth"])` after `_install_bin_scripts()` | Low |
| `.../entrypoint.py` | Add timing: run AFTER `_setup_openai_oauth()` | Low |

**Testing**: Unit tests for `write-auth.js` with mocked env vars. Integration:
run `write-auth --dry-run` in sandbox and verify output.

### Wave 2: Smoke Test API (GAP-03)

| File | Change | Risk |
|------|--------|------|
| `src/index.ts` | NEW `POST /api/sessions/:id/smoke-test` handler | Medium |
| `src/do/session-do.ts` | NEW `handleSmokeTest()` method | Medium |

**Testing**: Integration test that creates session, stores key, spawns sandbox,
sends test prompt, validates response.

### Wave 3: Modal Secret Updates (GAP-04)

| File | Change | Risk |
|------|--------|------|
| `packages/modal-infra/src/app.py` | Add `OPENAI_API_KEY` to `required_keys` | Low |
| Docs | Document that users can add any key to `llm-api-keys` | None |

**Testing**: Verify deploy doesn't break with existing secrets. Update
`.env.example` to document.

### Wave 4: Hardening (GAP-05 + GAP-06 + GAP-07)

| File | Change | Risk |
|------|--------|------|
| `.../entrypoint.py` | Reject bare model names with log warning | Low |
| `src/do/session-do.ts` | Add `TENANT_` prefix to user_env_vars keys | Low |
| `src/do/session-do.ts` | Expand `RESERVED_SYSTEM_KEYS` | Low |
| `src/do/session-do.ts` | Add audit logging for secret injection | Low |
| `.../bin/write-auth.js` | Read `TENANT_*` prefixed vars | Low |

### Wave 5: Authorization Audit + Final Docs

| File | Change | Risk |
|------|--------|------|
| `.sisyphus/drafts/multi-tenant-model-provider/*` | Finalize docs, update scores | None |

---

## Effort Estimate

| Wave | Files Changed | Lines Added | Est. Time | Risk |
|------|---------------|-------------|-----------|------|
| 1 (write-auth) | 2 | ~150 | 2-3 hours | Low |
| 2 (smoke test) | 2 | ~100 | 3-4 hours | Medium |
| 3 (Modal secrets) | 1 | ~3 | 30 min | Low |
| 4 (hardening) | 3 | ~30 | 1-2 hours | Low |
| 5 (docs) | 7 | ~100 | 1 hour | None |
| **Total** | **~10** | **~380** | **~8-10 hours** | |

## Commit Strategy

```
commit 1: feat: add write-auth CLI for env-var-to-auth.json conversion
commit 2: feat: auto-execute write-auth on sandbox start
commit 3: feat: add POST /api/sessions/:id/smoke-test endpoint
commit 4: feat: expand Modal llm-secrets to multi-provider
commit 5: chore: harden env var security (prefix, blocklist, audit log)
commit 6: docs: finalize multi-tenant model provider architecture docs
```

Each commit should be individually testable. No commit should break the build.
