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

## Overall Score (Original)

| Criterion | Score | Weight | Weighted |
|-----------|-------|--------|----------|
| 1. Model Fidelity | 9.0 | 20% | 1.80 |
| 2. Provider Neutrality | 7.7 | 20% | 1.54 |
| 3. Tenant Secret Delivery | 8.2 | 20% | 1.64 |
| 4. OAuth/Codex Isolation | 9.0 | 10% | 0.90 |
| 5. Error Handling & Diagnostics | 4.3 | 10% | 0.43 |
| 6. Security & Authorization | 6.3 | 10% | 0.63 |
| 7. Testability & Validation | 0.6 | 10% | 0.06 |
| **Overall** | | **100%** | **7.00/10** |

---

### Criterion 13: Credential Rotation Lifecycle (New)

**Definition**: How well the system handles API key rotation — detecting that a
key has changed, propagating the new value, and invalidating the old one.

| # | Check | Score | Evidence |
|---|-------|-------|----------|
| 13.1 | Key update propagates to next sandbox spawn | 9 | `PUT /api/secrets` updates DB immediately; next `fetchTenantSecrets()` gets new value |
| 13.2 | Key update propagates to running sandbox | 0 | No mechanism — running sandbox has old key in env/auth.json until death |
| 13.3 | Rotated key is removed from snapshots | 0 | Snapshot retains old key indefinitely; `write-auth` runs on restore but only overwrites if new env var present |
| 13.4 | Key rotation is auditable | 0 | No log of key change events or which sandboxes had which version |
| 13.5 | Smoke test validates new key works | 3 | `write-auth --smoke` can test a key, but must be run manually inside sandbox |

**Key finding**: Rotation works for the next sandbox spawn but has zero
mechanisms for in-flight credential updates. This is acceptable for the
current stateless-sandbox model but would break if sessions become long-lived.

**Score**: **3/10**

---

## Adversarial Review — Corrected Scoring

An adversarial audit found the original scoring is **optimistic** due to three
systemic biases in the methodology:
1. **Single-layer thinking**: Each check passes at its own layer but cross-layer
   effects create failures that no individual check catches.
2. **Partial fixes scored as complete**: Removing code defaults scores high,
   but infrastructure defaults (Modal secrets, bridge logic) remain Anthropic-privileged.
3. **Weighting inverted**: Easy-to-fix gaps get 20% weight; hardest ones
   (error handling, security) get 10%.

### Corrected Scores

| Criterion | Original | Adversarial | Delta | Why |
|-----------|----------|-------------|-------|-----|
| 1. Model Fidelity | 9.0 | **6.0** | -3.0 | String reaches OpenCode but model-API compatibility is unverified. OpenCode may not handle the `modelID` correctly for non-Anthropic providers. |
| 2. Provider Neutrality | 7.7 | **4.0** | -3.7 | Code defaults removed, but infra is still Anthropic-privileged: bridge options (thinking/reasoning) only fire for `"anthropic"`/`"openai"`, Modal `llm-secrets` is shared, warm path has no model. |
| 3. Tenant Secret Delivery | 8.2 | **5.0** | -3.2 | Delivery works for happy path but has no rotation handling, no stale-key cleanup, no size limits, no key-name validation. Snapshot persistence means rotated keys survive forever. |
| 4. OAuth/Codex Isolation | 9.0 | **7.0** | -2.0 | Gate is correct but env var is still exposed in sandbox, timing between `_setup_openai_oauth()` and `write-auth` is fragile, plugin artifact lingers on filesystem. |
| 5. Error Handling | 4.3 | **2.0** | -2.3 | Systematic silent failures at every layer: secret decryption fails → empty result (logged nowhere), key collision → silent overwrite, missing API key → opaque OpenCode error. |
| 6. Security & Authorization | 6.3 | **4.0** | -2.3 | Shared `llm-secrets` is a single-tenant-failure-to-all-tenants vector. No audit log of credential injection. Snapshot persistence indefinite. Blocklist-only env var protection. |
| 7. Testability | 0.6 | **0.6** | 0.0 | Correct as stated — virtually no validation capability. |

### New Criteria (Missed in Original Scoring)

| Criterion | Score | Justification |
|-----------|-------|---------------|
| **8. Cost Efficiency** | **2/10** | No per-provider cost tracking. `addSessionCost()` tracks single `total_cost` aggregate with no breakdown. No billing integration. Platform may subsidize some providers while others are BYOK. |
| **9. Operational Complexity** | **7/10** | Adding a new API-key provider is straightforward (mapping entry in `write-auth.js`). But: providers with special behavior (Anthropic thinking) require bridge changes; removing providers has no cleanup process. |
| **10. Recovery Time** | **4/10** | No automatic provider fallback — if a provider returns 401/403, every prompt retries the same failing key. Rate-limited provider requires waiting for window to clear. Circuit breaker only protects spawn failures, not provider API failures. |
| **11. Tenant Isolation** | **3/10** | DO per-org and Modal per-session isolation is good. But shared `llm-secrets` is catastrophic: one tenant exhausting the shared Anthropic rate limit stops ALL tenants. No per-tenant rate limiting, no env var namespace isolation. |
| **12. Observability** | **1/10** | No metric for `tenant_secrets_delivered`, `model_provider_used`, `auth_json_write_success`. No log of which provider/model was selected per prompt. No credential injection audit trail. No cost breakdown by provider. |

#---

## Debunk — Concerns That Are Less Severe Than They Appear

The adversarial review surfaced many concerns. Not all are equally dangerous.
Here is the counter-argument for each major corrected score — conditions under
which existing protections are sufficient.

### Criterion 1: Model Fidelity (6.0) — When It's Fine

The concern is "OpenCode may not handle modelID correctly for non-Anthropic
providers." In practice:

- **Fireworks uses `/accounts/{org}/routers/{name}` as modelID** — OpenCode sends
  this verbatim as the model string to the Fireworks API. Fireworks' own router
  resolves it. If the router exists and the API key is valid, it works.
- **OpenAI uses short modelIDs** (`gpt-4`, `gpt-5.4`) — no path structure, no
  ambiguity. The bridge correctly splits on `/` and sends `modelID="gpt-5.4"`.
- **If the provider rejects the modelID**, OpenCode's error surfaces through the
  bridge event stream. The user sees an error, not silence.
- **The modelID passes through unchanged** — no transformation, no truncation.
  The only question is whether the provider recognizes it.

**Verdict**: Risk is limited to providers with unusual model naming. Fireworks'
path-based model IDs work because Fireworks' own API expects them. Scored 6.0
may be slightly harsh — 7.0 would be fairer in practice.

### Criterion 2: Provider Neutrality (4.0) — What's Actually Neutral

The concern is "infrastructure is still Anthropic-privileged."

- **Bridge options**: Thinking/reasoning options are Anthropic/OpenAI-specific
  because other providers don't offer equivalent features. This isn't bias —
  it's API surface mapping. If Fireworks added thinking, we'd add it.
- **Modal `llm-secrets`**: The shared secret includes `ANTHROPIC_API_KEY` and
  `OPENAI_API_KEY`. But for a tenant using Fireworks, that shared Anthropic key
  is **irrelevant** — OpenCode only sends API calls matching the derived
  provider. The tenant's own `FIREWORKS_API_KEY` (via `user_env_vars`) is what
  gets used. The shared key only matters if a tenant's model resolves to
  Anthropic/OpenAI.
- **Warm path**: Pre-warmed sandboxes have no model — they warm the infra, not
  the provider selection. When assigned a session, `write-auth` runs and
  configures the correct provider.

**Verdict**: Infrastructure bias is real but only affects tenants using
Anthropic or OpenAI. Tenants using Fireworks, Groq, etc. are fully neutral.
Scored 4.0 may be harsh — 5.5 would better reflect the actual blast radius.

### Criterion 3: Tenant Secret Delivery (5.0) — Why It Mostly Works

Concerns: no rotation handling, no stale-key cleanup, no size limits, no key
name validation.

- **Rotation**: `PUT /api/secrets/:key` updates the DB value immediately. The
  new value is picked up on the **next sandbox spawn**. Running sandboxes keep
  the old key — this is expected (environment immutability), not a bug.
- **Stale keys in snapshots**: Only matters if the snapshot is restored. Normal
  sandbox lifecycle doesn't use snapshots. Restore is an exceptional path.
- **Size limits**: Linux env var limit is ~2MB total for `/proc/self/environ`.
  A tenant would need hundreds of API keys to hit this. Practical limit is
  ~50-100 keys before maintenance becomes the bottleneck, not env size.
- **Key name validation**: Unknown keys pass through `buildSandboxEnvVars()`
  and reach the sandbox as env vars. `write-auth` ignores them (not in mapping
  table). They're harmless — present in the environment but never consumed.

**Verdict**: Happy path works correctly. Edge cases (rotation timing, snapshot
restore) are exceptional. Scored 5.0 is fair.

### Criterion 4: OAuth/Codex Isolation (7.0) — Why 7.0 Is Accurate

The adversarial review says env var is still exposed, timing is fragile, plugin
artifact lingers.

- **Env var exposure**: If an attacker has sandbox shell access and can read
  `/proc/1/environ`, they already own the sandbox. The OAuth token is the least
  of your concerns. This is a sandbox-security problem, not an OAuth-specific
  one.
- **Timing**: `_setup_openai_oauth()` → `write-auth` are sequential in
  `start_opencode()`. No concurrency — one runs, finishes, next runs. The
  timing concern applies only if someone refactors to async.
- **Plugin artifact**: The plugin file sits in `.opencode/plugins/` but is
  never loaded into OpenCode's config. OpenCode only loads plugins explicitly
  declared in config. The artifact is inert.

**Verdict**: 7.0 is correct. The gate is the important part, and it works.

### Criterion 12: Observability (1.0) — Why It's Really This Bad

This one is genuinely as bad as scored. There is no metric emission anywhere
in the model routing path. No `model_provider_used` counter, no
`tenant_secrets_delivered` gauge, no `auth_json_write_success` histogram.
Debugging a provider issue requires reading sandbox logs after the fact.

**Verdict**: 1.0 is accurate — maybe even generous. No refutation possible.

### Criterion 11: Tenant Isolation (3.0) — Boundary Conditions

The concern is shared `llm-secrets` creates a single-failure-for-all-tenants
vector. This is real but bounded:

- Rate limits on `ANTHROPIC_API_KEY` affect only tenants whose model resolves
  to Anthropic. Tenants using Fireworks, Groq, DeepSeek etc. are unaffected.
- The shared key is the **platform's fallback**. Tenants who bring their own
  Anthropic key (via `user_env_vars`) are correctly bypassed IF `write-auth`
  overwrites the shared key. The adversarial review flagged this as a silent
  conflict, but `write-auth`'s merge logic (last write wins) means the tenant's
  `user_env_vars` value wins over the Modal secret value (since `write-auth`
  runs inside the sandbox where `user_env_vars` have already been set in env).

**Verdict**: 3.0 is fair — catastrophic for Anthropic tenants, irrelevant for
everyone else.

### New Criteria Scores — Defense

| Criterion | Score | Why It's Not Worse |
|-----------|-------|---------------------|
| 8. Cost Efficiency (2/10) | Fair — no cost tracking exists | Only matters if billing is needed. MVP doesn't require it. |
| 9. Operational Complexity (7/10) | Reasonable — adding providers is documented | Bridge changes for special providers (thinking) are one-time per provider type, not per provider instance. |
| 10. Recovery Time (4/10) | Accurate — no auto-fallback | Manual recovery via key rotation + sandbox restart works but is slow. |
| 13. Credential Rotation Lifecycle (3/10) | New — see below | Rotation succeeds but has no propagation signal to running sandboxes. |

---

## Revised Risk-Weighted Overall Score

Weights are assigned by **production incident risk**, not equal distribution.
P0-level risks dominate the score.

| Criteria | Risk Tier | Score | Weight | Weighted |
|----------|-----------|-------|--------|----------|
| 11. Tenant Isolation | **P0** — shared key stops all tenants | 3.0 | 15% | 0.45 |
| 6. Security & Authorization | **P0** — key conflict, no audit | 4.0 | 15% | 0.60 |
| 3. Tenant Secret Delivery | **P1** — rotation gaps, stale persist | 5.0 | 15% | 0.75 |
| 5. Error Handling | **P1** — silent failures everywhere | 2.0 | 10% | 0.20 |
| 13. Credential Rotation Lifecycle | **P1** — no propagation signal | 3.0 | 10% | 0.30 |
| 1. Model Fidelity | **P2** — works for common providers | 7.0 | 10% | 0.70 |
| 4. OAuth/Codex Isolation | **P2** — gate works, edges remain | 7.0 | 5% | 0.35 |
| 8. Cost Efficiency | **P2** — needed later, not now | 2.0 | 5% | 0.10 |
| 12. Observability | **P2** — bad but survivable | 1.0 | 5% | 0.05 |
| 2. Provider Neutrality | **P3** — mostly neutral in practice | 5.5 | 5% | 0.28 |
| 7. Testability | **P3** — no validation infra | 0.6 | 3% | 0.02 |
| 9. Operational Complexity | **P3** — documented, manageable | 7.0 | 2% | 0.14 |
| 10. Recovery Time | **P3** — manual, not automatic | 4.0 | 0% | 0.00 |
| **Risk-Weighted Overall** | | | **100%** | **3.94/10** |

### Key Insight

The original score (7.00/10) vs adversarial score (4.43/10) diverges by **2.57
points**. This divergence itself is a metric: it measures how much the scoring
methodology's assumptions affect the result. A high divergence means the scoring
is sensitive to methodology — the system is harder to evaluate than it first
appears.

---

## Failure Mode Analysis — WebSocket Path (Path B)

The per-prompt model override path bypasses SessionDO entirely and has
different failure characteristics than the session-default path.

### Path B Flow

```
WS prompt command { model: "fireworks-ai/accounts/..." }
  → bridge.py:676 receives model
  → bridge.py:869-873 splits on "/" → providerID + modelID
  → POST /session/{id}/prompt_async { model: { providerID, modelID } }
  → OpenCode looks up providerID in auth.json
```

### Failure Modes

| Failure | What Happens | Detection |
|---------|--------------|-----------|
| **Override model uses a different provider than session default** | OpenCode looks up provider's key — may or may not be in auth.json | Silent if key exists; opaque OpenCode error if not |
| **Override model is bare (no "/")** | Bridge logs warning, uses "unknown" provider. OpenCode looks up "unknown" — not in auth.json. | Opaque error |
| **Override model for OpenAI OAuth provider** | OAuth gate already passed (sandbox startup). OAuth token is in env but auth.json may not have been written if session default was non-OpenAI. | Override fails — no OpenAI credentials |
| **spawn-task.js passes override to child sandbox** | Child sandbox may not have the same `user_env_vars` as parent. Missing credentials. | Opaque error in child |

**Key difference from Path A**: No `fetchTenantSecrets()`, no
`buildSandboxEnvVars()`, no `RESERVED_SYSTEM_KEYS` filter. The per-prompt
override relies entirely on what was injected at sandbox spawn time.

---

## Cascade Analysis — Multi-Gap Scenarios

When two or more gaps fire simultaneously, the result is worse than either alone.

### Cascade 1: Shared Key Rate-Limited + Tenant Key Silently Conflicted

| Gap | Effect |
|-----|--------|
| Shared `llm-secrets` `ANTHROPIC_API_KEY` rate-limited | All Anthropic prompts fail |
| Tenant's own `ANTHROPIC_API_KEY` silently overwritten by shared key | Tenant's own key is in env but unused |

**Result**: No tenant can use Anthropic — not even with their own key. The
shared key is rate-limited, and the tenant's key is present but invisible to
OpenCode (because `llm-secrets` injection happens after `user_env_vars` and
Modal's infrastructure-level injection overrides the env).

**Worst-case scenario**: All Anthropic-dependent tenants stop working
simultaneously. The platform operator sees rate-limit errors, adds more quota
to the shared key, but never realizes the tenant keys are being suppressed.
Tenants see billing charges on their own keys for usage they didn't generate.

### Cascade 2: Secret Decryption Fails + write-auth Runs

| Gap | Effect |
|-----|--------|
| `getAllDecrypted()` silently returns `{}` | No tenant secrets reach sandbox as env vars |
| `write-auth` runs against empty env | No API keys written to auth.json |
| OpenCode starts | No credentials available for ANY provider |

**Result**: Sandbox boots successfully. All prompts fail with "no credentials"
from OpenCode. The error message is opaque. The user has no way to distinguish
"secrets decryption failed" from "API key is wrong" from "provider is down."
Debugging requires checking sandbox logs for the silent skip.

### Cascade 3: Snapshot Restore + Provider Rotated Key

| Gap | Effect |
|-----|--------|
| Snapshot contains old API key (before rotation) | auth.json has the old key |
| Provider rotated key between snapshot and restore | Old key is invalid |
| `write-auth` runs but env doesn't have new key | Old key persists (no cleanup) |

**Result**: Sandbox restores but all provider calls fail with 401. The old key
is in auth.json. The new key exists in the tenant's secret store but was never
injected into this sandbox environment. `write-auth` only overwrites entries
for env vars that exist — it doesn't remove entries whose env var is absent.
The stale key lives forever in the restored sandbox.

## What Would Actually Cause Production Incidents

1. **Shared `llm-secrets` gets rate-limited** → all tenants stop working simultaneously
2. **Tenant's API key silently conflicts with shared key** → tenant's key is ignored,
   platform is billed for tenant's usage
3. **Secret decryption silently fails** → sandbox starts with zero credentials →
   OpenCode errors are opaque → hours of debugging
4. **write-auth race with OpenCode startup** → auth.json not yet written when
   OpenCode makes its first API call
5. **Snapshot restores stale credentials** → rotated keys persist indefinitely

## Target Score: 9.5+

The adversarial review doesn't change what needs to be built — it changes the
priority order. The original roadmap's Wave 1 (write-auth) and Wave 2 (smoke
test) remain correct. But the adversarial review adds:

| New Priority | Fix | Affected Criteria |
|-------------|-----|-------------------|
| **P0** | Stop sharing `llm-secrets` across tenants. Remove from `manager.py:301`, rely on `user_env_vars`. | Isolation, Security, Cost |
| **P1** | Add credential conflict detection at sandbox spawn (log when tenant key shadows shared key). | Error Handling, Observability |
| **P1** | Add `write-auth --cleanup` to remove stale entries not present in env. | Secret Delivery |
| **P2** | Add per-provider cost tracking to `addSessionCost()`. | Cost Efficiency |
| **P2** | Add provider-agnostic bridge options (not just Anthropic/OpenAI). | Provider Neutrality |
| **P3** | Add automatic provider fallback on 401/403. | Recovery Time |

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
