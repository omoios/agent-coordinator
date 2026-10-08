# Surface Mapping — Multi-Tenant Model Provider Architecture

## Layer 1: User-Facing Surfaces (CLI, Web UI, SDK)

### CLI (`packages/cli/src/api.ts`)

**File**: `packages/cli/src/api.ts` (lines 22-34)

```typescript
export function loadConfig(): Config {
  const url = process.env.AC_URL ?? "https://agent-coordinator.kevin-c73.workers.dev";
  const key = process.env.AC_API_KEY;
  return {
    url,
    key,
    repo: process.env.AC_REPO ?? "octocat/Hello-World",
    branch: process.env.AC_BRANCH ?? "master",
    model:
      process.env.AC_MODEL ??
      "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
  };
}
```

**Contract**:
- `AC_MODEL` env var OR default: `"fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"`
- Format: `"provider/accounts/provider/models/model-id"`
- This is the **only** fully-qualified model string in the system

### Web UI (`packages/web/src/store.ts`)

**File**: `packages/web/src/store.ts` (lines 18-20)

```typescript
const DEFAULT_MODEL =
  "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo";
```

**Contract**: Same as CLI — full Fireworks model path as default.

### SDK (`packages/sdk/test/smoke.test.ts`)

**File**: `packages/sdk/test/smoke.test.ts` (multiple locations)

```typescript
model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
```

**Contract**: Same as CLI/web — fully qualified model string.

---

## Layer 2: Control Plane API (`src/index.ts`)

### Session Creation — `POST /api/sessions`

**File**: `src/index.ts` (lines 587-649)

```typescript
type SessionCreateBody = {
  title?: string;
  repo_owner?: string;
  repo_name?: string;
  base_branch?: string;
  model?: string;        // optional — "provider/model-id" format
  reasoning_effort?: string;
};
```

**What happens**:
1. Body parsed, validated
2. Session row created in D1 via `repo.create()`
3. If repo info provided, calls `POST http://do/init` on the SessionDO with:

```typescript
body: JSON.stringify({
  session_id: row.id,
  organization_id: c.get("organizationId"),
  title: body.title,
  repo_owner: body.repo_owner,
  repo_name: body.repo_name,
  base_branch: body.base_branch ?? "main",
  model: body.model ?? null,
  reasoning_effort: body.reasoning_effort ?? null,
}),
```

**Key observation**: `model` is optional. When absent, `null` is stored.

### Secret Management — `POST /api/me/secrets`

Not yet implemented in the scanned code. The `secret-repo.ts` library exists but
there's no HTTP endpoint wired for it in `src/index.ts`. Secrets are managed
through internal library calls only.

---

## Layer 3: Session Durable Object (`src/do/session-do.ts`)

### Session Init (`handleSessionInit`)

**File**: `src/do/session-do.ts` (lines 1566-1600)

```sql
INSERT OR REPLACE INTO session
  (id, session_name, title, repo_owner, repo_name, base_branch,
   organization_id, model, reasoning_effort, status)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'created')
```

**Schema**: `session` table has `model TEXT` and `reasoning_effort TEXT` columns.

### Sandbox Spawn (`doSpawn`)

**File**: `src/do/session-do.ts` (lines 1236-1318)

The critical `createConfig` sent to Modal's API:

```typescript
const createConfig = {
  session_id: session.session_name || session.id,
  sandbox_id: sbxId,
  repo_owner: session.repo_owner,
  repo_name: session.repo_name,
  branch: session.base_branch,
  control_plane_url: env.CONTROL_PLANE_URL || "",
  sandbox_auth_token: authTok,
  provider: "anthropic",                      // ← HARDCODED
  model: session.model,                       // ← user's model (e.g. "fireworks-ai/...")
  clone_token: cloneToken,
};
```

**Critical bug**: `provider` is hardcoded to `"anthropic"` while `model` is the
user's fully-qualified Fireworks path. These are inconsistent.

### Tenant Secrets (`fetchTenantSecrets`)

**File**: `src/do/session-do.ts` (lines 1192-1216)

```typescript
private async fetchTenantSecrets(
  env: Env,
  organizationId: string,
): Promise<Record<string, string>> {
  // ...
  const secretRepo = createSecretRepo(db);
  return await secretRepo.getAllDecrypted(ctx, env.ENCRYPTION_KEY);
}
```

**Called** at line 1291 inside `doSpawn()`.
**But**: The result (tenantSecrets) is **never used** — it's fetched but not
attached to `createConfig`. Dead code.

### Prompt Sending

**File**: `src/do/session-do.ts` (lines 976-991)

```typescript
if (session?.model) {
  promptPayload.model = session.model;   // passes raw model string to bridge
}
```

**Contract**: Model is passed through to the bridge WebSocket as a prompt
command field. This is the **second path** for model selection (separate from
the sandbox creation config).

---

## Layer 4: Modal HTTP API (`packages/modal-infra/src/web_api.py`)

### Sandbox Creation (`api_create_sandbox`)

**File**: `packages/modal-infra/src/web_api.py` (lines 115-201)

```python
session_config = SessionConfig(
    session_id=request.get("session_id"),
    # ...
    provider=request.get("provider", "anthropic"),       # ← DEFAULT FALLBACK
    model=request.get("model", "claude-sonnet-4-6"),     # ← DEFAULT FALLBACK
    mcp_servers=request.get("mcp_servers"),
)
```

**Second default layer**: If the request doesn't include `provider`/`model`,
they default to Anthropic/Claude.

### Sandbox Restore (`api_restore_sandbox`)

**File**: `packages/modal-infra/src/web_api.py` (lines 425-482)

```python
session_config = request.get("session_config", {})
# ...
session_config=session_config,
```

The restore endpoint **does accept** `session_config` from the request.

---

## Layer 5: Modal Sandbox Manager (`packages/modal-infra/src/sandbox/manager.py`)

### `SandboxConfig`

**File**: `packages/modal-infra/src/sandbox/manager.py` (lines 38-50)

```python
@dataclass
class SandboxConfig:
    # ...
    user_env_vars: dict[str, str] | None = None
    session_config: SessionConfig | None = None
```

The `user_env_vars` field exists and is ready to receive tenant secrets.

### `create_sandbox` — Env Var Injection

**File**: `packages/modal-infra/src/sandbox/manager.py` (lines 250-305)

```python
env_vars: dict[str, str] = {}

if config.user_env_vars:
    env_vars.update(config.user_env_vars)       # ← tenant secrets go here

env_vars.update({
    "PYTHONUNBUFFERED": "1",
    "SANDBOX_ID": sandbox_id,
    # ...
})

if config.session_config:
    env_vars["SESSION_CONFIG"] = config.session_config.model_dump_json()

create_kwargs = {
    "secrets": [llm_secrets],   # ← Modal shared secret (Anthropic-only)
    "env": env_vars,
}
```

**Key observation**: User env vars are merged BEFORE system env vars, so system
vars override tenant vars. Modal secrets (`llm_secrets`) are injected at the
infrastructure level and can clash with tenant env vars.

### `restore_from_snapshot`

**File**: `packages/modal-infra/src/sandbox/manager.py` (lines 540-600)

```python
env_vars = {}
# ...
if user_env_vars:
    env_vars.update(user_env_vars)
```

Restore path also supports `user_env_vars`.

---

## Layer 6: Sandbox Runtime Types (`packages/sandbox-runtime/src/.../types.py`)

### `SessionConfig` Pydantic Model

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/types.py` (lines 123-134)

```python
class SessionConfig(BaseModel):
    session_id: str
    repo_owner: str
    repo_name: str
    branch: str | None = None
    base_sha: str | None = None
    opencode_session_id: str | None = None
    provider: str = "anthropic"            # ← HARDCODED DEFAULT
    model: str = "claude-sonnet-4-6"       # ← HARDCODED DEFAULT
    mcp_servers: list[McpServerConfig] | None = None
```

**Third default layer**: Even if the upstream passes `null`/`None`, Pydantic
fills in Anthropic defaults because the field types are `str` (not `Optional`).

**Note**: This file exists in two identical copies:
- `agent_coordinator_sandbox_runtime/types.py`
- `sandbox_runtime/types.py` (symlinked or identical)

---

## Layer 7: Sandbox Entrypoint (`packages/sandbox-runtime/src/.../entrypoint.py`)

### OpenCode Startup (`start_opencode`)

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` (lines 648-720)

```python
async def start_opencode(self) -> None:
    self._setup_openai_oauth()  # ← unconditionally writes auth.json if OAuth token exists

    provider = self.session_config.get("provider", "anthropic")     # ← 4th default
    model = self.session_config.get("model", "claude-sonnet-4-6")   # ← 4th default
    opencode_config = {
        "model": f"{provider}/{model}",    # ← DOUBLE-QUALIFIES model
        "permission": {"*": {"*": "allow"}},
    }
    # ...
    if plugin_source.exists() and os.environ.get("OPENAI_OAUTH_REFRESH_TOKEN"):
        # ← UNCONDITIONALLY deploys Codex plugin
```

**Four bugs here**:
1. `_setup_openai_oauth()` runs unconditionally (writes OpenAI auth.json)
2. Hardcoded `"anthropic"`/`"claude-sonnet-4-6"` fallbacks
3. `f"{provider}/{model}"` double-qualifies when model already has provider
4. Codex plugin deploys whenever OAuth token exists, regardless of model

---

## Layer 8: Bridge (`packages/sandbox-runtime/src/.../bridge.py`)

### Model Parsing (`_build_prompt_request_body`)

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` (lines 869-876)

```python
if model:
    if "/" in model:
        provider_id, model_id = model.split("/", 1)
    else:
        provider_id, model_id = "anthropic", model   # ← 5th default
```

**Fifth default layer**: If a model override is passed without a `/` separator,
it silently becomes Anthropic.

### Prompt Request Body

The model spec sent to OpenCode:

```python
model_spec = {
    "providerID": provider_id,    # e.g. "anthropic" or "fireworks-ai"
    "modelID": model_id,          # e.g. "claude-sonnet-4-6" or "accounts/fireworks/routers/..."
    "options": { ... }            # only for anthropic/openai
}
```

This is sent as `model` in the POST body to `/session/{id}/prompt_async`.

---

## Layer 9: `auth.json` — OpenCode Credential Store

**Path**: `~/.local/share/opencode/auth.json`

**Schema** (observed from live file):

```json
{
  "anthropic": { "type": "oauth", "refresh": "sk-ant-...", "access": "...", "expires": 1777351618728 },
  "openai": { "type": "oauth", "refresh": "rt_...", "access": "...", "expires": 1780996496875 },
  "opencode-go": { "type": "api", "key": "sk-..." },
  "github-copilot": { "type": "oauth", "refresh": "gho_...", "access": "...", "expires": 0 },
  "zai-coding-plan": { "type": "api", "key": "b97..." },
  "alibaba-coding-plan": { "type": "api", "key": "sk-..." },
  "ollama-cloud": { "type": "api", "key": "69f..." }
}
```

**Key types**:
- `api`: Simple API key — `{ "type": "api", "key": "sk-..." }`
- `oauth`: OAuth tokens — `{ "type": "oauth", "refresh": "...", "access": "...", "expires": <ts> }`

**Who writes it**:
1. `_setup_openai_oauth()` in `entrypoint.py` — only writes `{"openai": {...}}`
2. OpenCode itself (during auth flows) — writes OAuth tokens for Anthropic, GitHub Copilot, etc.
3. No code reads `ANTHROPIC_API_KEY` / `FIREWORKS_API_KEY` env vars and writes them here

---

## Layer 10: Modal Shared Infrastructure

### `llm_secrets` (`packages/modal-infra/src/app.py`)

**File**: `packages/modal-infra/src/app.py` (lines 42-47)

```python
llm_secrets = modal.Secret.from_name(
    "llm-api-keys",
    required_keys=["ANTHROPIC_API_KEY"],
)
```

This single shared Modal secret is injected into **every** sandbox. Only
`ANTHROPIC_API_KEY` is required. There is no per-tenant Modal secret.

### OAuth Token Injection

The `OPENAI_OAUTH_REFRESH_TOKEN` env var is set via Modal secrets or environment
configuration. The sandbox-runtime checks for it unconditionally.

---

## Surface Relationship Diagram

```
User (CLI/Web/SDK)
  │  model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
  ▼
POST /api/sessions { model }
  │
  ▼
SessionDO: store model in D1 session table
  │
  ▼
SessionDO.doSpawn():
  ├── fetchTenantSecrets() → NOT USED (dead code)
  ├── provider = "anthropic" (HARDCODED)
  ├── model = session.model (user's value)
  └── POST api_create_sandbox { provider, model, ... }
        │
        ▼
web_api.py: SessionConfig(provider, model)
  │  fallback: provider="anthropic", model="claude-sonnet-4-6"
  ▼
Modal Sandbox:
  ├── env: SESSION_CONFIG = model_dump_json()
  └── env: user_env_vars = tenant secrets (currently NOT sent)
        │
        ▼
entrypoint.py:
  ├── _setup_openai_oauth() (unconditional)
  ├── model = f"{provider}/{model}" (double-qualified!)
  └── OPENCODE_CONFIG_CONTENT = { model: ... }
        │
        ▼
Bridge:
  ├── receives model from DO via WebSocket
  └── POST /session/{id}/prompt_async { model: { providerID, modelID } }
        │
        ▼
OpenCode Server:
  ├── reads ~/.local/share/opencode/auth.json for credentials
  └── calls provider's API with the selected model
```
