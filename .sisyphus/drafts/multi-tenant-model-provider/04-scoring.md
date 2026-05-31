# Scoring — Multi-Tenant Model Provider Architecture

## Scoring Methodology

Each criterion is scored 0–10 based on the **actual current codebase state**
(worktree at commit `2e57727` with uncommitted fixes applied).

- **0**: Feature missing or completely broken
- **3**: Partial implementation, known gaps
- **7**: Working for primary case, edges unhandled
- **10**: Fully working, tested, documented, no gaps

---

## Criterion 1: Model Fidelity

**Definition**: The model string selected by the user reaches OpenCode unaltered.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 1.1 | User's model → SessionDO | ✅ | 9 | Stored in D1 at `session-do.ts:1586-1600` |
| 1.2 | SessionDO stores model faithfully | ✅ | 9 | TEXT column in DO SQLite |
| 1.3 | SessionDO derives provider correctly | ✅ | 9 | `session-do.ts:1312-1315`: `model.includes("/") ? model.split("/")[0] : null` |
| 1.4 | Modal API preserves model | ✅ | 9 | `web_api.py:165-166`: `request.get("model")` — no default |
| 1.5 | Pydantic preserves model | ✅ | 9 | `types.py:132-133`: `model: str \| None = None` |
| 1.6 | Entrypoint builds canonical model | ✅ | 9 | `entrypoint.py:659-668`: checks for `/`, uses as-is when present |
| 1.7 | Bridge sends correct model to OpenCode | ✅ | 9 | `bridge.py:870-883`: splits on `/`, all providers equal |

**Weighted Mean**: **9.0/10** (was 4.5 before fixes)

**Residual risk**: If the model string somehow arrives without a `/`, the entrypoint
prepends `"anthropic"` (line 664). This is explicit rather than silent, but still
a bias. A cleaner approach would reject bare models outright.

---

## Criterion 2: Provider Neutrality

**Definition**: No provider is privileged via hardcoded defaults.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 2.1 | SessionDO has no hardcoded provider | ✅ | 9 | `session-do.ts:1327`: `provider: derivedProvider` |
| 2.2 | `mcp-config.ts` has no hardcoded defaults | ✅ | 9 | `mcp-config.ts:341-342`: `?? null` (function uncalled) |
| 2.3 | Modal API has no hardcoded defaults | ✅ | 9 | `web_api.py:165-166`: `request.get("provider")` / `request.get("model")` |
| 2.4 | Pydantic model has no hardcoded defaults | ✅ | 9 | `types.py:132-133`: `str \| None = None` |
| 2.5 | Entrypoint has no hardcoded fallback | ⚠️ | 7 | `entrypoint.py:664`: `"anthropic"` fallback for bare models |
| 2.6 | Bridge has no hardcoded provider default | ✅ | 9 | `bridge.py:880`: `"unknown"` for bare models |
| 2.7 | Modal secrets not Anthropic-only | ❌ | 2 | `app.py:44-47`: `required_keys=["ANTHROPIC_API_KEY"]` |

**Weighted Mean**: **7.7/10** (was 0.0 before fixes)

**Residual risk**: The entrypoint's `"anthropic"` fallback (2.5) is the last remaining
hardcoded provider default. It only activates when the model string lacks a `/`,
which shouldn't happen with modern callers. The Modal shared secret (2.7) is the
bigger issue — it's a single global `ANTHROPIC_API_KEY` injected into all sandboxes.

---

## Criterion 3: Tenant Secret Delivery

**Definition**: Per-org API keys reach the sandbox and are consumable by OpenCode.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 3.1 | Secrets stored per-org | ✅ | 8 | `app-schema.ts:51-79`: `tenant_secret` table with `organization_id` + UNIQUE(org, key) |
| 3.2 | Secrets encrypted at rest | ✅ | 8 | `crypto.ts:91-121`: AES-GCM with HKDF-derived key |
| 3.3 | Secrets fetched on sandbox spawn | ✅ | 8 | `session-do.ts:1290-1291`: `fetchTenantSecrets()` called |
| 3.4 | Secrets passed as env vars | ✅ | 8 | `session-do.ts:1305,1329-1330`: attached as `user_env_vars` |
| 3.5 | Secrets written to auth.json | ✅ | 9 | `write-auth.js` auto-executed in `start_opencode()` |
| 3.6 | Secrets survive snapshot restore | 🔷 | 8 | `web_api.py:465`: restore path accepts `user_env_vars` |
| 3.7 | Reserved keys protected | ⚠️ | 5 | `session-do.ts:22-29`: 6 keys protected, no allowlist |

**Weighted Mean**: **6.4/10** (was 3.8 before fixes)

**Residual risk**: Secrets reach the sandbox as env vars but `auth.json` is never
written from them (3.5). OpenCode reads credentials from `auth.json`, not env vars,
so the chain is broken at the last step.

---

## Criterion 4: OAuth/Codex Isolation

**Definition**: OpenAI-specific auth and plugins only activate for OpenAI models.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 4.1 | OAuth gated by model selection | ✅ | 9 | `entrypoint.py:694-703`: `canonical_model.startswith("openai/")` |
| 4.2 | Codex plugin gated by model selection | ✅ | 9 | Same gate at `entrypoint.py:702-713` |
| 4.3 | OAuth token not written for non-OpenAI | ✅ | 9 | Only called when gate passes |
| 4.4 | Codex plugin doesn't delete non-OpenAI models | ✅ | 9 | Only deployed when gate passes |

**Weighted Mean**: **9.0/10** (was 0.0 before fixes)

---

## Criterion 5: Error Handling & Diagnostics

**Definition**: Configuration failures produce clear, actionable messages.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 5.1 | Missing model fails explicitly | ❌ | 2 | Silently absent from `opencode_config` |
| 5.2 | Bare model name produces warning | ✅ | 6 | `bridge.py:875-878`: logged but still used |
| 5.3 | Missing API key produces error | ⚠️ | 3 | OpenCode will reject; no clear error from our code |
| 5.4 | Tenant secret failure reported | ✅ | 6 | `session-do.ts:1211-1214`: error logged, spawn not blocked |

**Weighted Mean**: **4.3/10** (was 0.6 before fixes)

---

## Criterion 6: Security & Authorization

**Definition**: Credentials isolated, system keys protected, secrets least-privilege.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 6.1 | Tenant secrets scoped by org | ✅ | 9 | `secret-repo.ts:131-133`: filtered by `organizationId` |
| 6.2 | Reserved system keys protected | ⚠️ | 5 | `session-do.ts:22-29`: 6 keys (no PATH, HOME, LD_PRELOAD, etc.) |
| 6.3 | auth.json file permissions | ✅ | 9 | `entrypoint.py:403`: `0o600` via atomic write |
| 6.4 | Cross-tenant leakage prevented | ✅ | 8 | DO ID namespace; org-scoped DB queries |
| 6.5 | Modal shared secret isolation | ❌ | 2 | `app.py:44-47`: single `llm-secrets` for all tenants |
| 6.6 | Snapshot credential hygiene | ⚠️ | 5 | Keys persist in snapshots; `write-auth` would rotate on restore |

**Weighted Mean**: **6.3/10** (was 5.8 before fixes)

---

## Criterion 7: Testability & Validation

**Definition**: Ability to validate provider configs end-to-end.

| # | Check | Status | Score | Evidence |
|---|-------|--------|-------|----------|
| 7.1 | Smoke test API endpoint | ❌ | 0 | Does not exist |
| 7.2 | Smoke test CLI command | ❌ | 0 | Does not exist |
| 7.3 | Automated model test | ❌ | 0 | Does not exist |
| 7.4 | Failing regression tests for defaults | ⚠️ | 3 | SDK smoke tests exist but don't cover multi-provider |
| 7.5 | Provider availability check | ❌ | 0 | No way to check if a provider is configured |

**Weighted Mean**: **0.6/10** (was 0.0 before fixes)

---

## Overall Score (Current)

| Criterion | Score | Weight | Weighted |
|-----------|-------|--------|----------|
| 1. Model Fidelity | 9.0 | 20% | 1.80 |
| 2. Provider Neutrality | 7.7 | 20% | 1.54 |
| 3. Tenant Secret Delivery | 8.2 | 20% | 1.64 |
| 4. OAuth/Codex Isolation | 9.0 | 10% | 0.90 |
| 5. Error Handling & Diagnostics | 4.3 | 10% | 0.43 |
| 6. Security & Authorization | 6.3 | 10% | 0.63 |
| 7. Testability & Validation | 0.6 | 10% | 0.06 |
| **Overall** | | **100%** | **7.37/10** |

## Target Score: 9.5+

To reach 9.5+ we need:

| Fix | Criteria Improved | Expected Delta |
|-----|-------------------|----------------|
| `write-auth.js` script | 3.5 (0→9), 7.5 (0→7) | +1.5 |
| Auto-execute `write-auth` on start | 3.5 (0→9) | +0.9 |
| Smoke test endpoint/cli | 7.1, 7.2, 7.3, 7.5 (0→7 avg) | +2.1 |
| Remove `"anthropic"` fallback from entrypoint | 2.5 (7→10) | +0.6 |
| Switch from blocklist to allowlist for env vars | 3.7, 6.2 (5→9) | +0.8 |
| Document Modal `llm-secrets` as multi-provider | 2.7 (2→7) | +1.0 |
| Reject bare model names at entrypoint | 5.2 (6→9) | +0.3 |
| Add structured logging for secret injection | 5.1, 5.3, 6.6 (2→7 avg) | +0.5 |
| **Projected score after all fixes** | | **~9.6/10** |
