# Flow Analysis — Multi-Tenant Model Provider Architecture

## Flow 1: Session Creation (Normal Path)

```
User (CLI/Web/SDK)
  │
  │  POST /api/sessions
  │  { title: "...", model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo" }
  │
  ▼
src/index.ts:587  POST /api/sessions handler
  │  Parses body, validates title, creates session row in D1
  │  If repo info present, calls SessionDO.init()
  │
  ├──→ D1: session table (model stored as text)
  │
  └──→ SessionDO.fetch("http://do/init") 
       POST body: { model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo" }
       │
       ▼
       session-do.ts:1566  handleSessionInit()
       │  INSERT OR REPLACE INTO session (...) VALUES (..., model, ...)
       │  model stored as TEXT column
       │
       └──→ D1: session.model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
```

**State after Flow 1**:
- D1 `session` table: `model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"`
- No Modal resources created yet
- No sandbox spawned

---

## Flow 2: Sandbox Spawn

```
User/System
  │
  │  POST /api/sessions/:id/start
  │
  ▼
session-do.ts:403  POST /api/sessions/:id/start handler
  │  Forwards to SessionDO.fetch("http://do/start")
  │
  ▼
session-do.ts:1220  spawnSandbox()
  │  Circuit breaker check
  │
  ▼
session-do.ts:1236  doSpawn()
  │
  │  Load session from D1:
  │  session.model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
  │
  │  Fetch tenant secrets:
  ├──→ fetchTenantSecrets(env, orgId)
  │   │  Decrypts all secrets for this org
  │   │  Returns { ANTHROPIC_API_KEY: "sk-ant-...", FIREWORKS_API_KEY: "fw_..." }
  │   └──→ tenantSecrets ← result (CURRENTLY UNUSED)
  │
  │  Build system vars:
  │  systemVars = { SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_*, PYTHONUNBUFFERED }
  │
  │  *** GAP-01 ***
  │  provider: "anthropic"  (HARDCODED)
  │  model: session.model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
  │
  │  *** GAP-08 ***
  │  tenantSecrets NOT attached to createConfig
  │  No user_env_vars in payload
  │
  │  POST api_create_sandbox {
  │    provider: "anthropic",                    ← WRONG (should be "fireworks-ai")
  │    model: "fireworks-ai/accounts/.../kimi-k2p5-turbo",
  │    clone_token: "...",
  │    sandbox_auth_token: "tok_..."
  │  }
  │
  ▼
packages/modal-infra/src/web_api.py:115  api_create_sandbox()
  │
  │  *** GAP-03 ***
  │  SessionConfig(
  │    provider=request.get("provider", "anthropic"),    ← "anthropic" (from request)
  │    model=request.get("model", "claude-sonnet-4-6"),  ← "fireworks-ai/..." (from request)
  │  )
  │
  │  No user_env_vars → config.user_env_vars stays None
  │
  ▼
packages/modal-infra/src/sandbox/manager.py:228  create_sandbox()
  │
  │  env_vars = {}
  │  config.user_env_vars is None → nothing added
  │
  │  Merge system env vars:
  │  env_vars = { PYTHONUNBUFFERED, SANDBOX_ID, CONTROL_PLANE_URL, ... }
  │
  │  session_config.model_dump_json() → env_vars["SESSION_CONFIG"]
  │
  │  *** GAP-11 ***
  │  create_kwargs["secrets"] = [llm_secrets]  ← shared ANTHROPIC_API_KEY injected
  │
  │  Modal.Sandbox.create(
  │    env=env_vars,
  │    secrets=[llm_secrets],
  │    ...
  │  )
  │
  ▼
Modal Sandbox Container starts
  │
  │  Env vars:
  │  - SESSION_CONFIG = '{"provider":"anthropic","model":"fireworks-ai/accounts/...","session_id":"...",...}'
  │  - ANTHROPIC_API_KEY = "sk-ant-..." (from Modal llm-secrets)
  │  - SANDBOX_AUTH_TOKEN = "tok_..."
  │  - OPENAI_OAUTH_REFRESH_TOKEN = "rt_..." (if configured)
  │  (No FIREWORKS_API_KEY — tenant secrets not delivered)
```

---

## Flow 3: Sandbox Startup

```
entrypoint.py:__init__
  │  Reads SESSION_CONFIG from env → self.session_config
  │  self.session_config = {
  │    "provider": "anthropic",                             ← from createConfig
  │    "model": "fireworks-ai/accounts/.../kimi-k2p5-turbo", ← from createConfig
  │    ...
  │  }
  │
  ▼
entrypoint.py:648  start_opencode()
  │
  │  1. _setup_openai_oauth()  ← *** GAP-06 ***
  │     │  If OPENAI_OAUTH_REFRESH_TOKEN exists:
  │     │  Write ~/.local/share/opencode/auth.json
  │     │  { "openai": { "type": "oauth", "refresh": "managed-by-control-plane", ... } }
  │     │
  │     │  Result: auth.json has ONLY OpenAI entry. No Fireworks key.
  │     ▼
  │
  │  2. Build opencode_config:
  │     provider = self.session_config.get("provider", "anthropic")     ← "anthropic"
  │     model = self.session_config.get("model", "claude-sonnet-4-6")   ← "fireworks-ai/..."
  │
  │     *** GAP-05 ***
  │     opencode_config["model"] = f"{provider}/{model}"
  │     = "anthropic/fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
  │     ← MALFORMED: double-qualified
  │
  │  3. _install_tools(), _install_skills(), _install_bin_scripts()
  │
  │  4. *** GAP-07 ***
  │     if plugin exists and OPENAI_OAUTH_REFRESH_TOKEN set:
  │       deploy codex-auth-plugin.js to .opencode/plugins/
  │       ← Plugin will DELETE all non-OpenAI models
  │
  │  5. Start OpenCode server:
  │     opencode serve --port 4096
  │     env: OPENCODE_CONFIG_CONTENT = { "model": "anthropic/fireworks-ai/...", "permission": {...} }
  │     env: OPENCODE_CLIENT = "serve"
  │
  ▼
OpenCode Server starts on http://localhost:4096
  │  Reads:
  │  - OPENCODE_CONFIG_CONTENT.model = "anthropic/fireworks-ai/accounts/..." (malformed)
  │  - ~/.local/share/opencode/auth.json = { "openai": { ... } } (only OpenAI)
  │  - .opencode/plugins/codex-auth-plugin.js (deletes non-OpenAI models)
  │
  │  OpenCode sees:
  │  - Provider: "anthropic" (from model string)
  │  - Model ID: "fireworks-ai/accounts/..." (from model string — wrong as model ID)
  │  - Available credentials: OpenAI only (from auth.json + plugin)
  │  → Contradiction: anthropic provider requested but only OpenAI credentials available
  │  → OpenCode can't resolve this and either errors or falls back
```

---

## Flow 4: Prompt Execution

```
User sends message
  │
  ▼
session-do.ts:976  Send prompt to bridge via WebSocket
  │
  │  promptPayload = {
  │    type: "prompt",
  │    messageId: "...",
  │    content: "Hello",
  │    model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
  │  }
  │  ← NOTE: This is the USER's original model, not the malformed one
  │
  ▼
bridge.py:672  _handle_prompt()
  │
  │  model = cmd.get("model")  ← "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
  │
  ▼
bridge.py:949  _stream_opencode_response_sse()
  │
  ▼
bridge.py:847  _build_prompt_request_body(content, model, ...)
  │
  │  model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
  │
  │  *** GAP-10 ***
  │  if "/" in model:  ← YES, it does contain "/"
  │    provider_id, model_id = model.split("/", 1)
  │    = "fireworks-ai", "accounts/fireworks/routers/kimi-k2p5-turbo"
  │
  │  model_spec = {
  │    "providerID": "fireworks-ai",
  │    "modelID": "accounts/fireworks/routers/kimi-k2p5-turbo",
  │  }
  │
  │  POST /session/{id}/prompt_async { body with model_spec }
  │
  ▼
OpenCode receives prompt
  │
  │  model: { providerID: "fireworks-ai", modelID: "accounts/fireworks/routers/..." }
  │
  │  Looks up "fireworks-ai" in auth.json:
  │  → NOT FOUND! (only "openai" and "anthropic" are in auth.json)
  │  → OpenCode can't authenticate with Fireworks
  │  → Error: no credentials for provider "fireworks-ai"
  │
  ▼
User sees error or fallback to Anthropic
```

---

## Flow 5: What SHOULD Happen (After Fixes)

```
User creates session with model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"

1. SessionDO derives provider from model:
   provider = "fireworks-ai"
   model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"

2. Tenant secrets attached as user_env_vars:
   user_env_vars = { "FIREWORKS_API_KEY": "fw_...", "ANTHROPIC_API_KEY": "sk-ant-..." }

3. Modal receives payload, no defaults applied:
   SessionConfig(provider="fireworks-ai", model="fireworks-ai/accounts/...")
   user_env_vars = { "FIREWORKS_API_KEY": "fw_..." }

4. Sandbox env vars include:
   - FIREWORKS_API_KEY = "fw_..." (from user_env_vars)
   - SESSION_CONFIG with correct provider and model

5. Entrypoint:
   - OAuth gated: model starts with "fireworks-ai/", not "openai/" → SKIP OAuth
   - Codex gated: same → SKIP plugin
   - Model has "/" → use as-is
   - opencode_config["model"] = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"

6. write-auth auto-runs:
   Reads FIREWORKS_API_KEY from env
   Writes ~/.local/share/opencode/auth.json
   { "fireworks-ai": { "type": "api", "key": "fw_..." }, ... }

7. Bridge sends prompt:
   model spec: { providerID: "fireworks-ai", modelID: "accounts/fireworks/..." }
   OpenCode reads auth.json → finds "fireworks-ai" entry → calls Fireworks API

8. ✅ Success! Fireworks model works as intended.
```

---

## Surface Routing Map

```
┌─────────────────────────────────────────────────────────────────────┐
│                     USER-FACING LAYERS                              │
│                                                                     │
│  CLI (packages/cli)      Web UI (packages/web)    SDK (packages/sdk)│
│  AC_MODEL env or default  Zustand store default    hardcoded default│
│  ↓                       ↓                        ↓                 │
│  model = "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"  │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ POST /api/sessions { model }
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                      CONTROL PLANE (src/)                           │
│                                                                     │
│  src/index.ts: POST /api/sessions handler                           │
│    → stores model in D1 session table                               │
│    → forwards to SessionDO.init()                                   │
│                                                                     │
│  src/do/session-do.ts: SessionDO                                    │
│    → handleSessionInit(): stores model in DO SQLite                 │
│    → doSpawn(): builds createConfig with provider + model           │
│      *** GAP-01: provider hardcoded to "anthropic" ***              │
│      *** GAP-08: tenantSecrets fetched but not attached ***         │
│    → fetchTenantSecrets(): decrypts per-org secrets                 │
│    → buildSandboxEnvVars(): filters reserved keys                   │
│      *** GAP-14: reserved set too narrow ***                        │
│                                                                     │
│  src/lib/mcp-config.ts: buildSessionConfig()                        │
│    *** GAP-02: defaults to anthropic/claude ***                     │
│                                                                     │
│  src/lib/secret-repo.ts: encrypted secret storage                   │
│    → set(), get(), getAllDecrypted()                                │
│    → encrypt/decrypt with org-scoped encryption key                 │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ POST api_create_sandbox { provider, model,
                               │   user_env_vars, ... }
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    MODAL INFRASTRUCTURE (packages/modal-infra/)      │
│                                                                     │
│  web_api.py: api_create_sandbox()                                   │
│    *** GAP-03: provider defaults to "anthropic" ***                 │
│    *** passes user_env_vars (if present) ***                        │
│                                                                     │
│  web_api.py: api_restore_sandbox()                                  │
│    *** GAP-13: may not get user_env_vars ***                        │
│                                                                     │
│  sandbox/manager.py: create_sandbox()                               │
│    → merges user_env_vars first, then system vars                   │
│    → injects SESSION_CONFIG as env var                              │
│    → attaches llm_secrets (shared ANTHROPIC_API_KEY)                │
│      *** GAP-11: shared secret conflicts with per-tenant ***        │
│                                                                     │
│  app.py: llm_secrets definition                                     │
│    → required_keys=["ANTHROPIC_API_KEY"] only                       │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ Sandbox starts with env vars:
                               │ SESSION_CONFIG, ANTHROPIC_API_KEY, ...
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    SANDBOX RUNTIME (packages/sandbox-runtime/)       │
│                                                                     │
│  types.py: SessionConfig Pydantic model                             │
│    *** GAP-04: provider defaults to "anthropic" ***                 │
│                                                                     │
│  entrypoint.py: SandboxSupervisor                                   │
│    → reads SESSION_CONFIG → self.session_config                    │
│    → start_opencode():                                              │
│      *** GAP-06: _setup_openai_oauth() unconditional ***            │
│      *** GAP-05: f"{provider}/{model}" double-qualifies ***         │
│      *** GAP-07: codex plugin unconditional ***                     │
│      *** GAP-15: write-auth never called ***                        │
│    → _install_bin_scripts(): copies bin/* to /usr/local/bin         │
│                                                                     │
│  bridge.py: BridgeServer                                            │
│    → receives model from SessionDO via WebSocket                    │
│    → _build_prompt_request_body()                                   │
│      *** GAP-10: slashless models default to anthropic ***          │
│    → POST /session/{id}/prompt_async { model: { providerID, ... } } │
│                                                                     │
│  bin/write-auth.js: (planned)                                       │
│    → reads env vars, writes auth.json                               │
│                                                                     │
│  plugins/codex-auth-plugin.js                                       │
│    → filters models to only ALLOWED_MODELS                          │
│    → injects Codex-specific models                                  │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ HTTP localhost:4096
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                         OPENCODE SERVER                             │
│                                                                     │
│  Reads:                                                             │
│  - OPENCODE_CONFIG_CONTENT (model, permissions, MCP)                │
│  - ~/.local/share/opencode/auth.json (credentials)                  │
│  - .opencode/plugins/ (codex-auth-plugin.js may be present)         │
│                                                                     │
│  Model resolution:                                                  │
│  1. OPENCODE_CONFIG_CONTENT.model → "anthropic/fireworks-ai/..."    │
│     (malformed, but providerID is "anthropic" from first segment)   │
│  2. Looks up "anthropic" in auth.json → found (OAuth entry)        │
│  3. Uses Anthropic OAuth to call model → FALLS BACK TO ANTHROPIC   │
│  4. User's Fireworks intent is completely lost                     │
└─────────────────────────────────────────────────────────────────────┘
```
