# Design Alternatives — Multi-Tenant Model Provider Architecture

## Design Dimension: Model Representation

The core question: how should `provider` and `model` be represented across
layers?

### Option A: Canonical Single String

**Approach**: `model` is the single canonical value in `"provider/model-id"`
format everywhere. The `provider` field is eliminated or derived.

**Changes**:
- Remove separate `provider` field from `createConfig`, `SessionConfig`, etc.
- `entrypoint.py` uses model string as-is (no `f"{provider}/{model}"`)
- Bridge splits on `/` as before

**Pros**:
- Eliminates the double-qualification bug at root
- Single source of truth
- Minimal API change

**Cons**:
- Breaking change for any caller sending `provider` separately
- Need to handle backward compatibility for sessions without `/` in model
- Some OpenCode internals may need the split format

**Score**: 8/10 — minimal change, maximum impact

### Option B: Provider Derived from Model

**Approach**: Keep both fields but derive `provider` from `model` when
available. Only use `provider` as fallback for bare model names.

**Changes**:
- `session-do.ts`: `const provider = model?.includes("/") ? model.split("/")[0] : null`
- `web_api.py`, `types.py`: Default to `None` instead of `"anthropic"`
- `entrypoint.py`: If model has `/`, use as-is. If bare, qualify with provider.

**Pros**:
- Backward compatible
- Eliminates all 5 Anthropic defaults
- Explicit fallback path

**Cons**:
- Still carries the dual-field baggage
- Callers could still pass inconsistent values

**Score**: 9/10 — backward compatible, solves the core issue

### Option C: Provider as Metadata Only

**Approach**: `provider` is purely informational metadata. Only `model` is used
for routing. Provider is never consulted for decision-making.

**Changes**:
- Strip all `provider` references from routing logic
- Model string is always the canonical identifier
- Provider is read from the model string's prefix when needed

**Pros**:
- Cleanest separation
- No possibility of inconsistency

**Cons**:
- Larger refactor
- Need to audit every `provider` reference

**Score**: 6/10 — clean but more work than needed

**Recommendation**: **Option B** for this codebase's maturity level. It fixes
the bugs without breaking changes and is auditable commit-by-commit.

---

## Design Dimension: Tenant Secret Delivery

How should per-tenant API keys reach the sandbox?

### Option A: user_env_vars Passthrough

**Approach**: Tenant secrets are passed through the existing
`user_env_vars` mechanism already supported by Modal's API. The SessionDO
attaches decrypted secrets to `createConfig.user_env_vars`.

**Changes**:
- `session-do.ts`: `tenantSecrets` → `createConfig.user_env_vars`
- `web_api.py`: Already reads `request.get("user_env_vars")` — minimal change
- `entrypoint.py`: Already merges into `env_vars` — no change needed
- Add `write-auth` auto-execution after `_install_bin_scripts()`

**Pros**:
- Leverages existing Modal infrastructure
- Minimal code change
- Backward compatible
- Secrets already encrypted at rest

**Cons**:
- Env vars visible via `ps aux` in the sandbox
- No per-key granularity (all or nothing)

**Score**: 9/10

### Option B: SESSION_CONFIG Extension

**Approach**: Add a `secrets` field to `SessionConfig` that carries API keys
separately from regular env vars.

**Changes**:
- Extend `SessionConfig` Pydantic model with `secrets: dict[str, str]`
- `entrypoint.py` reads secrets from `SessionConfig`, not env vars
- `write-auth` reads from `SESSION_CONFIG.secrets`

**Pros**:
- Cleaner separation of concerns
- Secrets not exposed as regular env vars
- Type-safe

**Cons**:
- Larger Pydantic change
- Need Modal-side plumbing changes

**Score**: 6/10 — cleaner but more work

### Option C: Auth.json Direct Injection

**Approach**: Pass auth.json entries directly from the control plane. The
sandbox receives a pre-built auth.json structure and writes it on startup.

**Changes**:
- Extend `SessionConfig` with `auth_entries: dict[str, dict]`
- `entrypoint.py` writes entries to `~/.local/share/opencode/auth.json`
- No need for `write-auth` script

**Pros**:
- Most direct path
- OpenCode sees credentials immediately
- No intermediate env var step

**Cons**:
- New field across the entire API surface
- auth.json format leak into API contract

**Score**: 5/10 — leaky abstraction

**Recommendation**: **Option A**. The `user_env_vars` path already exists and
is ready to receive data. Adding `write-auth` auto-execution completes the
chain.

---

## Design Dimension: OAuth/Codex Gating

When should OpenAI OAuth and Codex plugin activate?

### Option A: Model-Prefix Gate

**Approach**: Only activate OAuth and Codex plugin when `canonical_model.startswith("openai/")`.

**Changes**:
- `entrypoint.py`: Check model prefix before calling `_setup_openai_oauth()`
- `entrypoint.py`: Same check before deploying Codex plugin
- Log a skip message when OAuth token exists but model isn't OpenAI

**Pros**:
- Dead simple
- Single condition to reason about
- No new config surface

**Cons**:
- Doesn't handle `gpt-5.4` (no "openai/" prefix) — requires canonical form
- Requires model to be set (if null, gate prevents OAuth)

**Score**: 9/10

### Option B: Explicit Feature Flag

**Approach**: Add a boolean `enable_openai_oauth` to `SessionConfig` or
`sandbox_settings`.

**Changes**:
- Extend session creation API with `enable_openai_oauth?: boolean`
- Pass through to sandbox config
- Entrypoint checks flag instead of model prefix

**Pros**:
- Explicit intent
- Works regardless of model naming convention

**Cons**:
- More API surface
- Requires coordination between user and sandbox

**Score**: 5/10 — more complexity for marginal benefit

### Option C: Remove OAuth/Codex from Sandbox Runtime

**Approach**: Remove `_setup_openai_oauth()` and Codex plugin deployment from
`entrypoint.py` entirely. Make them external concerns managed by OpenCode's own
config.

**Pros**:
- Cleanest separation of concerns
- Sandbox runtime only manages infra, not auth
- No accidental activation

**Cons**:
- Breaks existing OpenAI/Codex users
- Requires alternative mechanism

**Score**: 3/10 — breaking change for clarity

**Recommendation**: **Option A**. The model-prefix gate is the minimal change that
fixes the incorrect behavior. Users who want OpenAI/Codex should use
`model: "openai/..."` which is the canonical form.

---

## Design Dimension: write-auth Script

How should the `write-auth` script work?

### Option A: Simple Env Var Scanner

**Approach**: A script that scans known env vars (`ANTHROPIC_API_KEY`,
`FIREWORKS_API_KEY`, etc.) and writes matched entries to auth.json.

**Design**:
```
write-auth                    # rebuild from current env
write-auth --dry-run          # preview changes
write-auth --help             # usage
```

**Supported env vars**:
- `ANTHROPIC_API_KEY` → provider `anthropic`
- `OPENAI_API_KEY` → provider `openai`
- `FIREWORKS_API_KEY` → provider `fireworks-ai`
- `GEMINI_API_KEY` → provider `google`
- `GROQ_API_KEY` → provider `groq`
- `OPENROUTER_API_KEY` → provider `openrouter`
- `DEEPSEEK_API_KEY` → provider `deepseek`
- `TOGETHER_API_KEY` → provider `together`
- `OPENAI_OAUTH_REFRESH_TOKEN` → provider `openai` (OAuth)

**Entry format**:
```json
{
  "fireworks-ai": { "type": "api", "key": "fw_..." },
  "openai": { "type": "api", "key": "sk-..." }
}
```

**Auto-call**: After `_install_bin_scripts()` in entrypoint.py, run
`subprocess.run(["write-auth"], capture_output=True)`.

**Pros**:
- Simple, predictable
- Works with any env var source (Modal secrets, user_env_vars, etc.)
- Auto-runs on sandbox start

**Cons**:
- Hardcoded mapping table needs updating for new providers
- OAuth token is a sentinel value, not real token

**Score**: 9/10

### Option B: Dynamic Config Reader

**Approach**: Read a structured JSON from an env var (e.g.,
`AUTH_JSON_ENTRIES`) that contains the exact entries to write.

**Design**:
```bash
AUTH_JSON_ENTRIES='{"fireworks-ai":{"type":"api","key":"fw_..."}}' write-auth
```

**Pros**:
- No hardcoded mapping
- Supports any provider
- Full control over entry format

**Cons**:
- More complex
- Requires tenant secret naming convention
- Harder to debug

**Score**: 6/10 — more powerful but higher complexity

### Option C: Hybrid

**Approach**: Option A's scanner + Option B's explicit entries. If
`AUTH_JSON_ENTRIES` is set, use it directly. Otherwise scan env vars.

**Score**: 7/10 — best of both, but more code

**Recommendation**: **Option A** for v1. Add Option C if explicit override is
needed.

---

## Design Dimension: Smoke Test Mechanism

How should the system validate that a model provider actually works?

### Option A: Sandbox-Local CLI

**Approach**: A `test-model` command inside the sandbox that takes a model
string and API key, writes a temporary auth.json, fires a test prompt, and
reports success/failure.

**Design**:
```bash
test-model fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo
# → "✓ Prompt succeeded (200ms, 142 tokens)"
```

**Pros**:
- Works inside any sandbox
- No API changes
- Good for debugging

**Cons**:
- Requires shell access to sandbox
- Not automatable from outside

**Score**: 7/10

### Option B: HTTP API Endpoint

**Approach**: A `POST /api/sessions/:id/smoke-test` endpoint that takes a model
string and optional API key, spawns/uses a sandbox, and returns pass/fail.

**Design**:
```json
POST /api/sessions/:id/smoke-test
{ "model": "fireworks-ai/...", "api_key": "fw_...", "prompt": "Reply 'ok'" }
→ { "success": true, "latency_ms": 200, "tokens": 42, "response": "ok" }
```

**Pros**:
- External automation
- Integration testable
- Can run before committing to a model

**Cons**:
- Requires sandbox to be running
- API key transmitted over network
- Slower (full sandbox lifecycle)

**Score**: 8/10

### Option C: CI/CD Integration

**Approach**: A GitHub Action or script that:
1. Stores an API key as a tenant secret
2. Creates a session with the target model
3. Sends a test prompt
4. Validates the response
5. Reports pass/fail

**Pros**:
- Full end-to-end validation
- Runs in CI pipeline
- No manual steps

**Cons**:
- Slow (minutes per test)
- Requires sandbox availability

**Score**: 6/10

**Recommendation**: **Option B** as the primary mechanism, with Option A as a
developer-friendly fallback.

---

## Recommended Implementation Wave

Based on all analyses:

| Wave | Changes | Est. Effort | Risk |
|------|---------|-------------|------|
| 1 | Remove Anthropic defaults (GAP-01,02,03,04,10) | 5 files × 1-3 lines | Low |
| 2 | Fix model path building (GAP-05) + gate OAuth (GAP-06,07) | 1 file × ~30 lines | Medium |
| 3 | Pass tenant secrets (GAP-08) | 2 files × ~5 lines | Low |
| 4 | Create write-auth script + auto-execute (GAP-09,15) | 1 new file + ~10 lines in entrypoint | Low |
| 5 | Create smoke test endpoint (GAP-12) | 2-3 files | Medium |
| 6 | Fix restore path (GAP-13) + protect env vars (GAP-14) | 2 files × few lines | Low |
| 7 | Authorization audit & documentation | 1 doc file | None |

**Total estimated effort**: ~7 waves, ~100-150 lines of production code changed,
~2-3 new files created.
