# Authorization Boundaries — Multi-Tenant Model Provider Architecture

## Threat Model

### Actors

| Actor | Description | Trust Level |
|-------|-------------|-------------|
| **User** | End-user of the agent-coordinator system | Untrusted per-tenant |
| **Organization admin** | Manages tenant secrets for an org | Trusted per-tenant |
| **Platform operator** | Manages Modal infrastructure | Fully trusted |
| **Sandbox user** | User who gains shell access to a running sandbox | Untrusted (sandbox is semi-isolated) |

### Assets

| Asset | Sensitivity | Where Stored |
|-------|-------------|-------------|
| Tenant API keys (ANTHROPIC_API_KEY, etc.) | High | Encrypted in D1, decrypted in-memory SessionDO |
| OpenAI OAuth refresh token | High | Modal secret / env var |
| Modal shared API key (llm-secrets) | High | Modal Secret store |
| auth.json credentials | High | Sandbox filesystem (`~/.local/share/opencode/auth.json`, 0600) |
| SESSION_CONFIG | Medium | Modal env var, sandbox process env |
| Model selection | Low | Session D1 row |

---

## Current Boundaries

### Boundary 1: Tenant Secret Storage → SessionDO

```
D1 database (encrypted)
  │
  ▼
fetchTenantSecrets() → decrypts with ENCRYPTION_KEY
  │
  ▼
Not currently passed anywhere (dead code)
```

**Status**: Secure by virtue of being unused. The secrets are decrypted in the
SessionDO's memory and immediately garbage-collected when the function returns.

**Risk if wired**: The decrypted secrets would be in the SessionDO and sent to
Modal's API over HTTPS. They'd be in transit and in Modal's sandbox env vars.

### Boundary 2: SessionDO → Modal API

```
SessionDO
  │  POST api_create_sandbox (HTTPS)
  ▼
Modal web_api.py
  │  HTTP request body contains user_env_vars
  ▼
Modal sandbox process env vars
```

**Current status**: No secrets cross this boundary because `user_env_vars` is
never set.

**Risk if wired**: Secrets travel over HTTPS to Modal's API (in transit). Modal
stores them as sandbox env vars (at rest in memory, potentially in logs). The
sandbox process can read them via `/proc/self/environ`.

### Boundary 3: Env Vars → auth.json

```
Modal sandbox env vars
  │
  ▼
write-auth.js (reads env vars, writes auth.json)
  │
  ▼
~/.local/share/opencode/auth.json (0600)
```

**Current status**: No code bridges this boundary (GAP-09).

**Risk if wired**: API keys are written to sandbox filesystem with 0600 perms.
If a snapshot is taken, keys persist in the snapshot image. If an attacker gains
access to a running sandbox, they can read auth.json.

### Boundary 4: Modal Shared Secret → Sandbox

```
Modal llm-secrets (ANTHROPIC_API_KEY)
  │
  ▼
Sandbox env vars (injected at infrastructure level)
```

**Current status**: The shared `ANTHROPIC_API_KEY` reaches every sandbox.

**Risk**: The shared key conflicts with per-tenant keys. Modal's secret
injection may shadow tenant-provided env vars. There is no isolation — every
tenant gets the same key.

### Boundary 5: OpenCode → Provider API

```
OpenCode
  │  reads auth.json for credentials
  │  calls provider API (Anthropic/OpenAI/Fireworks/...)
  ▼
Provider API
```

**Current status**: OpenCode reads auth.json and uses credentials to call the
provider's API. This is the intended flow.

**Risk**: If auth.json contains the wrong credentials, the call fails or is
billed to the wrong account.

---

## Proposed Fixes and Their Authorization Implications

### Fix: Write Tenant Secrets to auth.json

```python
# After _install_bin_scripts in entrypoint.py
import subprocess
subprocess.run(["write-auth"], capture_output=True)
```

**Auth impact**: The `write-auth` script runs inside the sandbox with access to
all env vars. This is equivalent to giving OpenCode the ability to read its own
credentials — which is the intended design. No new trust boundary is crossed.

**Risk**: If `write-auth` is run before `_setup_openai_oauth()`, the OAuth
entry in auth.json would be overwritten. **Mitigation**: Run `write-auth`
AFTER `_setup_openai_oauth()`, or have `write-auth` merge, not overwrite.

### Fix: Pass Tenant Secrets via user_env_vars

```typescript
const createConfig = {
  // ...
  user_env_vars: buildSandboxEnvVars(tenantSecrets, systemVars),
};
```

**Auth impact**: The `buildSandboxEnvVars` function already filters through
`RESERVED_SYSTEM_KEYS`. But the reserved set is too narrow (GAP-14).

**Risk**: A tenant could set `PATH`, `LD_PRELOAD`, `HOME`, `NODE_OPTIONS`,
`PYTHONPATH`, or other dangerous env vars. **Mitigation**: Either:
- Expand the reserved set to block known-dangerous vars
- Switch to an **allowlist** approach where only known-safe keys pass through
- Prefix all tenant secrets with `TENANT_` (e.g., `TENANT_ANTHROPIC_API_KEY`)

### Fix: Gate OAuth/Codex behind Model Prefix

```python
uses_openai = canonical_model and canonical_model.startswith("openai/")
```

**Auth impact**: The OAuth refresh token exists in the environment but is only
used when the model explicitly targets OpenAI. The token is still in the env
(risk of exposure via `/proc`), but it can't be accidentally used for
non-OpenAI models.

**Risk**: A motivated actor inside the sandbox could still read the
`OPENAI_OAUTH_REFRESH_TOKEN` env var directly. This is an existing risk, not a
new one introduced by the fix.

---

## Remaining Authorization Gaps

### Gap A: No Per-Tenant Modal Secret Isolation

The Modal shared secret (`llm-secrets`) is a single global secret group
attached to every sandbox at the infrastructure level. There is no way to have
per-tenant Modal secrets without either:
- Removing `llm-secrets` from sandbox creation and relying entirely on
  `user_env_vars`
- Switching to Modal's **per-environment** secrets (if supported)
- Using dynamic secrets that are resolved at sandbox creation time

**Recommendation**: Remove `llm_secrets` from `manager.py` line 301 and rely
exclusively on `user_env_vars` for API key delivery. The platform operator can
still inject a default key via Modal environment variables.

### Gap B: Snapshot Credential Persistence

When a sandbox snapshot is taken, `auth.json` (containing API keys) is captured
in the snapshot. If the snapshot is restored, the old keys persist even if the
tenant rotated them.

**Recommendation**: Run `write-auth` as part of the restore process
(`entrypoint.py` restore flow) to refresh auth.json from current env vars.

### Gap C: Audit Logging

There is no audit trail for:
- Which tenant secrets were injected into which sandbox
- Which model was selected and by whom
- When auth.json was written and with what entries
- OAuth token usage

**Recommendation**: Add structured logging at each boundary crossing:
1. `tenantSecrets → user_env_vars` — log which keys were passed (not values)
2. `auth.json write` — log which providers were written
3. `smoke test` — log request, model, success/failure

### Gap D: Reserved Key Allowlist

The `RESERVED_SYSTEM_KEYS` approach is a blocklist, which is inherently
incomplete. A new dangerous env var could be added to the runtime without the
blocklist being updated.

**Recommendation**: Switch to an allowlist approach. Only allow keys matching
known patterns (`*_API_KEY`, `*_SECRET`, `*_TOKEN`, `*_OAUTH_*`) or keys
explicitly listed in the tenant's configuration. Everything else is dropped.

Alternatively, prefix all tenant vars with `TENANT_`:
- Tenant stores `FIREWORKS_API_KEY` → env becomes `TENANT_FIREWORKS_API_KEY`
- `write-auth` reads `TENANT_*` prefixed vars and maps them to provider names

This provides namespace isolation and prevents any collision with system env
vars.

### Gap E: Smoke Test API Authorization

If a `POST /api/sessions/:id/smoke-test` endpoint is created, it needs its own
authorization:
- Only the session's org can call it
- API keys passed in the request body must not be logged
- The response must not leak the API key or tokens
- Rate limiting to prevent abuse

**Recommendation**: Standard session auth (already in place via `resolveSessionAndDo`).
Add a `SENSITIVE` log level that redacts key values.

---

## Authorization Scoring After Proposed Fixes

| Boundary | Current Score | Post-Fix Score | Improvement |
|----------|--------------|----------------|-------------|
| Tenant secret storage | 8/10 | 8/10 | No change |
| Secret → env var delivery | 0/10 | 8/10 | Secrets reach sandbox |
| Env var → auth.json | 0/10 | 9/10 | write-auth bridges gap |
| Modal shared secret | 2/10 | 7/10 | If removed in favor of user_env_vars |
| OAuth isolation | 0/10 | 9/10 | Gated behind model prefix |
| Protected env vars | 5/10 | 8/10 | If allowlist implemented |
| Audit logging | 0/10 | 6/10 | If structured logging added |
| Snapshot credential hygiene | 3/10 | 7/10 | If write-auth runs on restore |

**Mean**: 2.3/10 → **7.8/10** (projected)
