# Routing Reference — How Everything Connects

## 1. Organization Scoping

```
Organization (tenant)
  │
  ├── User membership (via Better Auth organization plugin)
  │   ├─── user(s) belong to organization(s)
  │   └─── session.activeOrganizationId = current tenant
  │
  ├── Tenant secrets (encrypted)
  │   ├─── scope: organization_id (UNIQUE per organization + key name)
  │   ├─── API: GET/PUT/DELETE /api/secrets/:key
  │   ├─── encryption: HKDF(master_key, orgId) → AES-GCM
  │   └─── delivery: fetchTenantSecrets(orgId) → user_env_vars → sandbox
  │
  ├── Sessions
  │   ├─── DO ID namespace: "{organizationId}:{sessionId}"
  │   │    (Cloudflare DO idFromName() scopes by org)
  │   ├─── D1 session row has organization_id FK
  │   └─── model stored as TEXT, nullable
  │
  └─── GitHub repos
      ├─── repo_owner/repo_name stored per session
      └─── clone token from GitHub App (org-level installation)
```

**Key constraint**: A user can only access sessions and secrets within their
organization. The DO ID namespace and DB queries are org-scoped.

---

## 2. Secret Management Flow

```
User stores a secret:
  PUT /api/secrets/ANTHROPIC_API_KEY  { "value": "sk-ant-..." }
    │
    ├── Auth: requireAuth() → userId, organizationId
    ├── Encrypt: crypto.encrypt(ENCRYPTION_KEY, orgId, value)
    │   ├── HKDF-SHA256(ENCRYPTION_KEY, "tenant-secret-key:{orgId}") → aesKey
    │   └── AES-256-GCM(aesKey, 96-bit random IV, plaintext) → { ciphertext, iv, tag }
    └── DB: INSERT INTO tenant_secret (orgId, key, encryptedValue, iv, tag, ...)
              ON CONFLICT(orgId, key) DO UPDATE

Sandbox creation reads secrets:
  SessionDO.fetchTenantSecrets()
    ├── DB: SELECT * FROM tenant_secret WHERE organization_id = ?
    ├── Decrypt: for each row, crypto.decrypt(ENCRYPTION_KEY, orgId, row)
    │            → skip rows that fail decryption (key rotation tolerance)
    └── Returns: { "ANTHROPIC_API_KEY": "sk-ant-...", "FIREWORKS_API_KEY": "fw_..." }

Secrets become sandbox env vars:
  buildSandboxEnvVars(tenantSecrets, systemVars)
    ├── Copy user's secrets, filtering out RESERVED_SYSTEM_KEYS
    │   (SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_*,
    │    PYTHONUNBUFFERED — 6 keys)
    └── System vars override user vars (security: user cannot shadow system)
```

**Supported secret names** (convention — not enforced by schema):

| Secret Name | Purpose | Example Value |
|-------------|---------|---------------|
| `ANTHROPIC_API_KEY` | Anthropic Claude API | `sk-ant-...` |
| `OPENAI_API_KEY` | OpenAI API | `sk-...` |
| `FIREWORKS_API_KEY` | Fireworks AI API | `fw_...` |
| `GEMINI_API_KEY` | Google Gemini API | `AIza...` |
| `GROQ_API_KEY` | Groq API | `gsk_...` |
| `OPENROUTER_API_KEY` | OpenRouter API | `sk-or-...` |
| Any other key | Passed through as env var | Any string |

---

## 3. Model Routing

```
User specifies model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo"
                              │
                    split on first "/"
                      │            │
                 provider          model-id
              "fireworks-ai"    "accounts/fireworks/.../kimi-k2p5-turbo"

Provider → auth.json lookup → API key → API call
Model-ID → provider's model name → what the API bills
```

### Provider-to-Key Mapping

| Provider ID | Credential Source | auth.json Entry |
|-------------|-------------------|-----------------|
| `anthropic` | `ANTHROPIC_API_KEY` env var → write-auth | `{ "anthropic": { "type": "api", "key": "sk-ant-..." } }` |
| `openai` | `OPENAI_API_KEY` env var → write-auth | `{ "openai": { "type": "api", "key": "sk-..." } }` |
| `fireworks-ai` | `FIREWORKS_API_KEY` env var → write-auth | `{ "fireworks-ai": { "type": "api", "key": "fw_..." } }` |
| `opencode-go` | Built-in OpenCode auth | `{ "opencode-go": { "type": "api", "key": "sk-..." } }` |
| `github-copilot` | OAuth flow | `{ "github-copilot": { "type": "oauth", ... } }` |
| `zai-coding-plan` | `ZAI_API_KEY` env var → write-auth | `{ "zai-coding-plan": { "type": "api", "key": "..." } }` |
| `ollama-cloud` | `OLLAMA_API_KEY` env var → write-auth | `{ "ollama-cloud": { "type": "api", "key": "..." } }` |
| `openai` (OAuth) | `OPENAI_OAUTH_REFRESH_TOKEN` → existing code | `{ "openai": { "type": "oauth", ... } }` |

### Two Model Paths Exist

**Path A — Session default model** (set at session creation):
```
POST /api/sessions { model }
  → DO stores in session table
  → doSpawn() builds SESSION_CONFIG with model
  → entrypoint.py sets OPENCODE_CONFIG_CONTENT.model
  → OpenCode uses this as default for all prompts
```

**Path B — Per-prompt model override** (set per message):
```
WS prompt command { model: "fireworks-ai/..." }
  → bridge.py receives model
  → POST /session/{id}/prompt_async { model: { providerID, modelID } }
  → OpenCode uses this override for this prompt only
```

Path B takes precedence over Path A. If absent, Path A's default is used.

---

## 4. Repo Routing

```
POST /api/sessions { repo_owner: "kevinhill", repo_name: "agent-coordinator" }
  │
  ├── Stored in DO SQLite: session.repo_owner, session.repo_name
  │
  ├── doSpawn() passes to Modal:
  │   createConfig.repo_owner = session.repo_owner
  │   createConfig.repo_name = session.repo_name
  │
  ├── Modal resolves clone token:
  │   _resolve_clone_token() in web_api.py
  │   → GitHub App JWT → installation token (org-level GitHub App install)
  │   → Injected as VCS_CLONE_TOKEN env var in sandbox
  │
  └── Sandbox uses it:
      entrypoint.py: _build_repo_url(authenticated=True)
      → https://x-access-token:{VCS_CLONE_TOKEN}@github.com/{owner}/{name}.git
      → Clones the repo into /workspace/{name}
```

**Repo-specific vs org-specific**:
- **Repo-specific**: Session, clone token, git operations inside sandbox
- **Org-specific**: Secrets, user membership, GitHub App installation
- A user can create sessions for multiple repos within their org

---

## 5. Surface Routing Map (Full)

```
┌─────────────────────────────────────────────────────────────────────┐
│                   USER-FACING LAYERS                                │
│                                                                     │
│  CLI                          Web UI              SDK              │
│  AC_MODEL env                 store.model         .create({model})  │
│    ↓                            ↓                    ↓              │
│  adapter.ts:35               NewSession.tsx:28   sessions.ts:45    │
│    ↓                            ↓                    ↓              │
└───┴────────────────────────────┴────────────────────┴──────────────┘
    │                            │                    │
    └──────────── ALL ───────────┴────────────────────┘
                                │
                    POST /api/sessions { model, repo_owner, repo_name }
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     CONTROL PLANE (Cloudflare Worker)               │
│                                                                     │
│  src/index.ts: POST /api/sessions                                   │
│    ├── requireAuth() → userId, organizationId                       │
│    ├── D1: create session row (model nullable)                      │
│    └── SessionDO.fetch("http://do/init", { model, orgId, ... })     │
│                                                                     │
│  src/do/session-do.ts: SessionDO Durable Object                     │
│    ├── handleInit(): INSERT session with model into DO SQLite       │
│    ├── doSpawn():                                                   │
│    │   ├── getSession() → { model, repo_owner, repo_name, orgId }  │
│    │   ├── fetchTenantSecrets(env, orgId)                           │
│    │   │   └── secretRepo.getAllDecrypted()                         │
│    │   ├── buildSandboxEnvVars(secrets, systemVars)                 │
│    │   │   └── filter through RESERVED_SYSTEM_KEYS                  │
│    │   ├── derive provider from model (split on "/")                │
│    │   └── POST api_create_sandbox { provider, model,               │
│    │              user_env_vars, clone_token, ... }                  │
│    └── handlePrompt():                                              │
│        └── WS.send({ model: session.model, content, ... })          │
│                                                                     │
│  src/lib/secret-repo.ts                                             │
│    ├── set(orgId, key, value) → encrypt + upsert                   │
│    ├── get(orgId, key) → decrypt + return                          │
│    └── getAllDecrypted(orgId) → { key: value, ... }                │
│                                                                     │
│  src/lib/mcp-config.ts                                              │
│    └── buildSessionConfig({ provider, model, ... })                 │
│                                                                     │
│  src/lib/crypto.ts                                                  │
│    ├── HKDF(master_key, "tenant-secret-key:{orgId}") → tenant_key  │
│    └── AES-256-GCM(tenant_key, iv, plaintext) → ciphertext         │
│                                                                     │
│  src/env.ts                                                         │
│    ENCRYPTION_KEY: hex string, master key for secret derivation     │
│    MODAL_API_URL: Modal workspace endpoint                          │
│    MODAL_API_SECRET: HMAC auth for Modal API calls                  │
│    CONTROL_PLANE_URL: this worker's public URL                      │
│    GITHUB_APP_ID/PRIVATE_KEY/INSTALLATION_ID: for clone tokens      │
└──────────────────────────┬──────────────────────────────────────────┘
                           │ POST api_create_sandbox
                           │ { provider, model, user_env_vars, ... }
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                   MODAL INFRASTRUCTURE                              │
│                                                                     │
│  web_api.py: api_create_sandbox()                                   │
│    ├── require_auth(authorization) ← HMAC verified                  │
│    ├── require_valid_control_plane_url() ← SSRF protection          │
│    ├── _resolve_clone_token() ← GitHub App JWT                      │
│    └── SessionConfig(provider, model, ...)                          │
│    └── SandboxConfig(user_env_vars=request.get("user_env_vars"))    │
│         → manager.create_sandbox(config)                            │
│                                                                     │
│  app.py:                                                             │
│    llm_secrets = Secret.from_name("llm-api-keys",                   │
│                    required_keys=["ANTHROPIC_API_KEY"])              │
│                                                                     │
│  manager.py: create_sandbox(config)                                 │
│    ├── env_vars = {}                                                │
│    ├── env_vars += config.user_env_vars (user secrets first)        │
│    ├── env_vars += system vars (override user)                      │
│    ├── env_vars["SESSION_CONFIG"] = config.session_config.json()    │
│    └── Modal.Sandbox.create(image, secrets=[llm_secrets],           │
│                              env=env_vars)                          │
└──────────────────────────┬──────────────────────────────────────────┘
                           │ Sandbox starts
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    SANDBOX RUNTIME                                  │
│                                                                     │
│  entrypoint.py: SandboxSupervisor                                   │
│    ├── __init__: read SESSION_CONFIG from env → self.session_config │
│    ├── start_opencode():                                            │
│    │   ├── Resolve model:                                          │
│    │   │   if "/" in model → use as-is                             │
│    │   │   elif model → f"{provider or 'anthropic'}/{model}"       │
│    │   │   else → None (OpenCode default)                          │
│    │   ├── Gate OAuth: only if model.startswith("openai/")         │
│    │   ├── Deploy codex plugin: only if same gate                  │
│    │   ├── _install_tools(), _install_skills(), _install_bin()     │
│    │   ├── OPENCODE_CONFIG_CONTENT = { model, permission, mcp }    │
│    │   └── subprocess: opencode serve --port 4096                   │
│    └── _install_bin_scripts():                                      │
│        └── copies bin/*.js to /usr/local/bin (write-auth missing)  │
│                                                                     │
│  bridge.py: AgentBridge                                             │
│    ├── constructor: opencode_base_url = http://localhost:4096       │
│    ├── _create_opencode_session(): POST /session (empty body)       │
│    ├── _handle_prompt(cmd):                                         │
│    │   ├── model = cmd.get("model")  ← from WS                     │
│    │   ├── _build_prompt_request_body(content, model, ...)         │
│    │   │   ├── split model on "/" → providerID + modelID           │
│    │   │   └── return { parts, messageID, model: {providerID, ...}}│
│    │   └── POST /session/{id}/prompt_async { request_body }        │
│    │       → SSE stream back events                                │
│    └── tools: spawn-task.js passes model to child sandboxes        │
│                                                                     │
│  types.py: SessionConfig                                            │
│    provider: str | None = None                                      │
│    model: str | None = None                                         │
└──────────────────────────┬──────────────────────────────────────────┘
                           │ HTTP localhost:4096
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                         OPENCODE SERVER                             │
│                                                                     │
│  Reads from env:                                                    │
│    OPENCODE_CONFIG_CONTENT.model → default model string             │
│    ~/.local/share/opencode/auth.json → credentials (provider keys)  │
│    .opencode/plugins/*.js → tool/hook plugins                       │
│                                                                     │
│  Per-prompt model override:                                         │
│    POST /session/{id}/prompt_async                                  │
│    { model: { providerID, modelID, options } }                      │
│                                                                     │
│  Model resolution:                                                  │
│    1. If prompt body has model → use { providerID, modelID }        │
│    2. Else → use OPENCODE_CONFIG_CONTENT.model                      │
│    3. Look up providerID in auth.json → get API key or OAuth token  │
│    4. Call provider API with modelID                                 │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 6. Key Architectural Invariants

| Invariant | Enforcement | Breaking Would Cause |
|-----------|-------------|---------------------|
| Model string is never transformed | All layers pass-through | Malformed model path |
| Provider is derived from model | `split("/")[0]` at 2 points | Provider/model mismatch |
| System env vars override user vars | `buildSandboxEnvVars()` | Tenant could shadow system |
| Secrets scoped by org | DB queries filtered by `organization_id` | Cross-tenant leakage |
| DO ID namespaced by org | `idFromName("{orgId}:{sessionId}")` | Wrong org's session |
| auth.json permissions 0600 | Atomic write with mode | Credential exposure |
| OAuth only for OpenAI models | `model.startswith("openai/")` | Wrong OAuth activation |
| No code changes committed yet | git status shows worktree changes | Lost fixes |

---

## 7. Who Can Do What

| Action | User | Org Admin | Platform Operator |
|--------|------|-----------|-------------------|
| Create session with model | ✅ | ✅ | ✅ |
| Store tenant secrets | ❌ | ✅ | ✅ |
| View sessions | Own org only | Own org only | All |
| Configure Modal secrets | ❌ | ❌ | ✅ |
| Deploy worker | ❌ | ❌ | ✅ |
| Rotate ENCRYPTION_KEY | ❌ | ❌ | ✅ |
| Run `write-auth` in sandbox | ✅ | ✅ | ✅ |
| Access auth.json in sandbox | ✅ | ✅ | ✅ |
