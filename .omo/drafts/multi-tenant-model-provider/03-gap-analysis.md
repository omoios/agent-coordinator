# Gap Analysis — Multi-Tenant Model Provider Architecture

## Classification System

Each gap is classified by:
- **Severity**: Critical | High | Medium | Low
- **Layer**: Where in the stack it lives
- **Impact**: What fails as a result

---

## GAP-01: Anthropic Provider Hardcoded in SessionDO

| Field | Value |
|-------|-------|
| **Severity** | **Critical** |
| **Layer** | Control Plane → SessionDO |
| **File** | `src/do/session-do.ts:1315` |
| **Code** | `provider: "anthropic",` |
| **Impact** | Every sandbox creation sends `provider: "anthropic"` regardless of the user's selected model. The downstream `f"{provider}/{model}"` join then creates a malformed path like `"anthropic/fireworks-ai/accounts/..."` |

**Why it exists**: The original code assumed only Anthropic would be used and
separated `provider` from `model` as distinct fields for "future extensibility"
that never arrived. The Anthropic value is a placeholder that became permanent.

**Fix direction**: Derive `provider` from the model string when model contains a
`/` separator. Pass `null` when no provider can be derived.

---

## GAP-02: Anthropic Defaults in buildSessionConfig

| Field | Value |
|-------|-------|
| **Severity** | **Medium** |
| **Layer** | Control Plane → Library |
| **File** | `src/lib/mcp-config.ts:341-342` |
| **Code** | `provider: options.provider ?? "anthropic"` / `model: options.model ?? "claude-sonnet-4-6"` |
| **Impact** | If any caller omits provider/model, silently defaults to Anthropic |

**Note**: This function (`buildSessionConfig`) is currently not called anywhere
in the codebase. But it's an exported API that could be used in the future.

---

## GAP-03: Anthropic Defaults in Modal HTTP API

| Field | Value |
|-------|-------|
| **Severity** | **High** |
| **Layer** | Modal → HTTP API |
| **File** | `packages/modal-infra/src/web_api.py:165-166` |
| **Code** | `provider=request.get("provider", "anthropic")` / `model=request.get("model", "claude-sonnet-4-6")` |
| **Impact** | If the control plane sends a request without `provider`/`model`, the Modal API silently defaults to Anthropic |

**Why it exists**: Defensive programming — the API was written to be resilient
to missing fields, but the defaults chosen were Anthropic rather than `null`.

---

## GAP-04: Anthropic Defaults in SessionConfig Type

| Field | Value |
|-------|-------|
| **Severity** | **High** |
| **Layer** | Sandbox Runtime → Types |
| **File** | `packages/sandbox-runtime/src/.../types.py:132-133` |
| **Code** | `provider: str = "anthropic"` / `model: str = "claude-sonnet-4-6"` |
| **Impact** | Even if the JSON payload omits provider/model, Pydantic fills in Anthropic defaults |

**Why it exists**: Same pattern as the Modal API — defensive defaults that
should have been `Optional[str] = None`.

---

## GAP-05: Double-Qualified Model Path in Entrypoint

| Field | Value |
|-------|-------|
| **Severity** | **Critical** |
| **Layer** | Sandbox Runtime → Entrypoint |
| **File** | `packages/sandbox-runtime/src/.../entrypoint.py:657` |
| **Code** | `"model": f"{provider}/{model}"` when `model` may already contain `provider/` |
| **Impact** | Produces malformed model paths like `"anthropic/fireworks-ai/accounts/..."` that confuse OpenCode |

**Root cause**: The `provider` and `model` fields are split at the control
plane but joined at the sandbox. Neither layer checks whether `model` already
contains a provider prefix.

---

## GAP-06: Unconditional OpenAI OAuth auth.json Write

| Field | Value |
|-------|-------|
| **Severity** | **High** |
| **Layer** | Sandbox Runtime → Entrypoint |
| **File** | `packages/sandbox-runtime/src/.../entrypoint.py:377-412` |
| **Code** | `_setup_openai_oauth()` called unconditionally in `start_opencode()` |
| **Impact** | If `OPENAI_OAUTH_REFRESH_TOKEN` env var is present (from Modal secrets or env injection), auth.json gets an OpenAI entry written even when the user's model is Fireworks. This makes OpenCode think OpenAI is available and biases provider selection toward it. |

**Why it exists**: The code was written for a specific OpenAI/Codex use case and
never made conditional on the actual model selection.

---

## GAP-07: Unconditional Codex Plugin Deployment

| Field | Value |
|-------|-------|
| **Severity** | **High** |
| **Layer** | Sandbox Runtime → Entrypoint |
| **File** | `packages/sandbox-runtime/src/.../entrypoint.py:682` |
| **Code** | `if plugin_source.exists() and os.environ.get("OPENAI_OAUTH_REFRESH_TOKEN"):` |
| **Impact** | When the Codex plugin is deployed, it **deletes all non-OpenAI models** from OpenCode. Combined with GAP-06, even if a user selected Fireworks, the plugin removes all Fireworks/Anthropic models from OpenCode. |

**Why it exists**: Same as GAP-06 — the plugin was written for OpenAI/Codex
sessions only, but the deployment gate is just an env var check, not a model
check.

---

## GAP-08: Tenant Secrets Fetched But Never Used

| Field | Value |
|-------|-------|
| **Severity** | **Critical** |
| **Layer** | Control Plane → SessionDO |
| **File** | `src/do/session-do.ts:1290-1291` |
| **Code** | `const tenantSecrets = await this.fetchTenantSecrets(...)` — result never attached to `createConfig` |
| **Impact** | Per-organization API keys (e.g., a tenant's `FIREWORKS_API_KEY`) are decrypted but never reach the sandbox. The entire secret store infrastructure is wired but dead code. |

**Root cause**: The code fetches secrets but the `createConfig` object was never
updated to include a `user_env_vars` field. The plumbing stops one step short.

---

## GAP-09: No Mechanism to Write auth.json from Env Vars

| Field | Value |
|-------|-------|
| **Severity** | **Critical** |
| **Layer** | Sandbox Runtime → All |
| **File** | (missing feature) |
| **Impact** | Even if tenant secrets reach the sandbox as env vars, there's no code that reads `ANTHROPIC_API_KEY`, `FIREWORKS_API_KEY`, etc. and writes them to `~/.local/share/opencode/auth.json`. OpenCode reads credentials from auth.json, not env vars. So tenant API keys arrive in the sandbox but OpenCode has no way to discover them. |

**Root cause**: The system has two credential stores — env vars (from Modal
secrets and `user_env_vars`) and auth.json (OpenCode's credential file). No
bridge exists between them for API-key-based providers.

---

## GAP-10: Anthropic Default in Bridge Model Parsing

| Field | Value |
|-------|-------|
| **Severity** | **Medium** |
| **Layer** | Sandbox Runtime → Bridge |
| **File** | `packages/sandbox-runtime/src/.../bridge.py:873` |
| **Code** | `provider_id, model_id = "anthropic", model` |
| **Impact** | When the bridge receives a model override without a `/` separator, it silently assumes Anthropic. This can happen when a sub-task overrides the model but provides it in bare format. |

---

## GAP-11: Shared Modal llm-secrets Conflict

| Field | Value |
|-------|-------|
| **Severity** | **High** |
| **Layer** | Modal Infrastructure |
| **File** | `packages/modal-infra/src/app.py:44-47` |
| **Code** | `llm_secrets = modal.Secret.from_name("llm-api-keys", required_keys=["ANTHROPIC_API_KEY"])` |
| **Impact** | A single shared `ANTHROPIC_API_KEY` is injected into ALL sandboxes from ALL tenants. If a tenant provides their own `ANTHROPIC_API_KEY` via tenant secrets, the Modal secret's value takes precedence (Modal's secret injection happens at infrastructure level, before env vars). This means tenants can't override the shared Anthropic key with their own. |

---

## GAP-12: No Smoke Test Mechanism

| Field | Value |
|-------|-------|
| **Severity** | **High** |
| **Layer** | All |
| **File** | (missing feature) |
| **Impact** | There is no way to validate that a given API key + model combination actually works end-to-end. No test endpoint, no CLI command, no automated verification that a configured provider can complete a prompt. |

---

## GAP-13: Snapshot Restore Missing user_env_vars

| Field | Value |
|-------|-------|
| **Severity** | **Medium** |
| **Layer** | Control Plane → SessionDO |
| **Impact** | The sandbox restore path doesn't pass tenant secrets. When a session is restored from a snapshot, the API keys that were available at creation time may not be available after restore. |

**Root cause**: The `api_restore_sandbox` endpoint supports `user_env_vars` but
the SessionDO's restore flow doesn't send them.

---

## GAP-14: Reserved System Keys Too Narrow

| Field | Value |
|-------|-------|
| **Severity** | **Low** |
| **Layer** | Control Plane → SessionDO |
| **File** | `src/do/session-do.ts:22-28` |
| **Code** | `RESERVED_SYSTEM_KEYS` set — only 5 entries |
| **Impact** | A malicious tenant could inject `PATH`, `LD_PRELOAD`, `PYTHONPATH`, `NODE_OPTIONS`, or `HOME` which could compromise sandbox security. |

---

## GAP-15: No Automatic write-auth on Sandbox Start

| Field | Value |
|-------|-------|
| **Severity** | **Medium** |
| **Layer** | Sandbox Runtime → Entrypoint |
| **Impact** | Even if the write-auth script existed and tenant secrets reached the sandbox, nothing would call write-auth automatically. The tenant's API keys would be env vars that OpenCode never reads. |

---

## Gap Dependencies Map

```
GAP-01 (provider hardcoded) ──────┐
GAP-03 (Modal API defaults) ──────┤
GAP-04 (Pydantic defaults) ───────┤
                                  ├──→ GAP-05 (double-qualified model path)
GAP-02 (mcp-config defaults) ─────┘
                                       │
                                       ▼
                              OpenCode gets wrong model

GAP-08 (secrets not passed) ────┐
                                ├──→ GAP-09 (no auth.json writer)
GAP-11 (shared secrets clash) ──┘       │
                                         ▼
                                GAP-12 (no way to test)
                                GAP-15 (nothing runs it)

GAP-06 (unconditional OAuth) ───┐
                                ├──→ GAP-07 (codex plugin kills models)
                                       │
                                       ▼
                              OpenCode only sees OpenAI models
```

**Critical path to fix**: Fix GAP-01, GAP-03, GAP-04 → Fix GAP-05 → Fix
GAP-08 → Fix GAP-09 → Fix GAP-12. This is the order that unblocks the entire
chain.
