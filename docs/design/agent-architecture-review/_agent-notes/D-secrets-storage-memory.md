# Agent notes: D-secrets-storage-memory

## Agent D evidence — Secrets/BYOK/Runtime config + Storage/Memory

### Secrets storage & encryption
- `tenant_secret` D1 table: `src/db/app-schema.ts:51-92`. Columns: organizationId, key, encryptedValue, keyVersion, keyId, iv, tag, repoOwner, repoName, excludedRepos, createdByUserId, timestamps. Unique indexes split org-level (repoOwner IS NULL) vs repo-scoped.
- Per-tenant AES-GCM via HKDF: `src/lib/crypto.ts:105-134` `deriveTenantKey` — HMAC-SHA256(master ENCRYPTION_KEY, "tenant-secret-key:${organizationId}") -> AES-GCM key. 96-bit random IV (`crypto.ts:169`). Encrypt/decrypt at `crypto.ts:161-223`.
- Key rotation: `decryptWithFallback` tries current then ENCRYPTION_KEY_PREVIOUS (`crypto.ts:238-262`); logs `secrets.key_rotation_fallback` when previous used (`secret-repo.ts:272-277`).
- Provider keys (`PROVIDER_API_KEYS` set, `crypto.ts:67-79`) that fail decryption THROW (halt spawn); non-provider keys silently skipped (`secret-repo.ts:280-285`).
- Repo-scoping/exclusions: `getEffectiveForRepo` (`secret-repo.ts:344-425`): (org secrets − excluded_repos) + repo-scoped overrides; repo wins on collision.
- API surface: `GET/PUT/DELETE /api/secrets[/:key]` (`src/index.ts:780-917`). Values write-only; list returns keys+timestamps only. Web UI `/secrets` route (`packages/web/src/routes/Secrets.tsx`) — write-only, documents the HKDF/AES-GCM model in its own header comment.

### Runtime injection (NOT baked into images)
- Spawn flow `doSpawn`: `src/do/session-do.ts:1385-1526`. `fetchTenantSecrets` (`:1300-1365`) -> `getEffectiveForRepo`/`getAllDecrypted` -> `buildSandboxEnvVars` (`:1262-1288`) filters RESERVED_SYSTEM_KEYS so user secrets can't shadow them. systemVars built at `:1448-1455`.
- RESERVED_SYSTEM_KEYS = SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, PYTHONUNBUFFERED (`session-do.ts:26-33`). Merge order matters for privilege-escalation prevention (CLAUDE.md note).
- Decrypted secrets sent to Modal as `user_env_vars` in `createConfig` (`session-do.ts:1521-1524`), plaintext over the HMAC-authed Modal HTTP call.
- Modal side re-merges with same precedence: `manager.py:294-309` (user_env_vars first, system vars override). `_inject_fallback_secrets` (`manager.py:124-148`) fills missing provider keys from the shared `llm-secrets` Modal secret via os.environ — fallback only, tenant keys win; shared secret is NEVER passed to Sandbox.create() directly (`manager.py:330-340`, `app.py:42-53`).
- Image defs `images/base.py:163-174` `.env({...})` contain ZERO API keys — only HOME/PATH/PYTHONPATH/cache-buster. No secrets in image layers. Confirmed.
- GitHub: short-lived GitHub App installation token (`github-token-resolver.ts`) resolved at spawn (`session-do.ts:1419-1438`) and passed as `clone_token`; Modal injects as VCS_CLONE_TOKEN/GITHUB_TOKEN (`manager.py:249-268`). Matches pack's "short-lived installation tokens".

### BYOK & model proxy
- BYOK = direct passthrough. Provider keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, ZAI_API_KEY, etc.) are stored as tenant_secret rows and injected raw into the sandbox env. Bridge reads them straight from env (`bridge.py:43-52` `_PROVIDER_SECRET_MAP`, error remediation at `bridge.py:946-954`).
- NO model proxy. Pack §"Prefer a model proxy" + run-scoped proxy token + two-stage bootstrap (`POST /internal/agent-runs/{runId}/bootstrap`) — grep for model.?proxy / run.?token / bootstrap.json / runContract returns EMPTY across src + py. So no usage metering enforcement, no central redaction, no fallback routing through a proxy. provider_usage is post-hoc accounting only, not an enforcement gate.
- provider_usage table (`app-schema.ts:94-115`) recorded best-effort on `step_finish` events when cost>0 (`session-do.ts:828-860`, non-blocking insert).

### Preferences
- NO PreferenceProfile / structured resolution chain. grep PreferenceProfile|codingStyle|prStyle|agentBehavior -> EMPTY.
- Only per-session "preferences": `model` and `reasoning_effort` columns on session (`session-do.ts:88-89`), set at session/message creation (`index.ts:605-606,655-656`). `sandbox_settings` TEXT blob exists but is feature flags (terminalEnabled, tunnelPorts) not coding/PR preferences. SESSION_CONFIG passed to sandbox (`manager.py:327-328`).

### Redaction / observability
- `redactSnippet` (`src/lib/redact-snippet.ts`): best-effort regex (sk-*, key-*, Bearer, api_key/token/secret/password=value). Only used on smoke-test response_snippet (`session-do.ts:1854`). Comment self-describes as "defense-in-depth only".
- Logs use key NAMES only, never values (`session-do.ts:1457-1492` secrets.injected logs keys[], explicitly "never values").
- bridge.py `_redact_git_stderr` (`bridge.py:233-239`) strips credentials from git push URLs in error output. Pack's broader "redact known secret values + secret-looking strings everywhere" is only partially met (snippet + git stderr).

### STORAGE — what's where
- D1 (Postgres-equivalent in pack): session_index, audit_log, tenant_secret, provider_usage (`app-schema.ts`) + Better Auth tables. Migrations drizzle/0000-0008.
- Per-DO private SQLite (`session-do.ts:73-193`): session, participants, messages, events, artifacts, sandbox_state, ws_client_mapping. This is the run-scope store.
- Object storage: NONE in this repo. wrangler.jsonc has ONLY d1_databases + durable_objects (no r2_buckets, no kv_namespaces). R2 appears only in generated worker-configuration.d.ts (CF type defs), unused. So pack's "Object Storage for large logs/diffs/screenshots/archived workspaces" is NOT implemented control-plane-side.
- artifacts table stores type+url+metadata (`session-do.ts:147-154,514-522`); url presumably points to Modal-hosted tunnels/snapshots, not control-plane object storage.
- Ephemeral sandbox FS = /workspace (`entrypoint.py:85`, `bridge.py:211`); write ops path-constrained to /workspace (`bridge.py:626-666`).
- Snapshots: Modal image snapshots (snapshot_id/snapshot_image_id in sandbox_state, `session-do.ts:162-163,526-531`); cron cleanup queries a `session_snapshots` D1 table (`cron/repo-image-build.ts:287,310`) that DOES NOT EXIST in the Drizzle schema/migrations — and the cron itself is dead (not wired into default export). Pack note matches.

### MEMORY / POLICIES / SKILLS — vs pack
- NO virtual agent filesystem abstraction (/policies, /memories, /skills, /runs, /artifacts mapped to backends) — grep returns nothing; /workspace is the only path concept.
- NO agent_files / agent_file_versions / memory_candidates tables (grep EMPTY). So no DB-backed markdown files, no scoped policies, no writable/proposed/read-only memory classes, no approval-gated memory flow.
- Memory write model (pack §"Do not let agent freely mutate shared memory" + proposed->approve->durable) — NOT PRESENT. No Memory store at all; nothing is writable by agents beyond the ephemeral /workspace repo checkout.
- Skills: static. Bundled SKILL.md files baked into the image, copied into `.opencode/skills` at startup (`entrypoint.py:356-376`). Not tenant/team/repo-scoped, not durable, not editable via UI. Pack wants scoped skill storage (/skills/org|team|repo) — that does not exist.
- Run events ARE append-only: events table only ever INSERTed (`session-do.ts:581`), no UPDATE/DELETE; replayable per message via `getMessageEvents` (`session-do.ts:712,898`). This partially satisfies pack's "run events" + "replay events" but lives in per-DO SQLite (not durable cross-session Postgres + object storage as the pack envisions).
- MCP config: `mcp-config.ts` validates user MCP servers (shell-metachar/path-traversal rejection) but has ZERO production imports (grep src+test for from mcp-config -> only the file itself). Validated-but-unwired. Relevant because MCP would be the channel for agent tool/skill extension.

### Domain-object verdicts
- Tenant secret store: Exists clearly (tenant_secret + per-tenant AES-GCM/HKDF).
- Runtime injection (not baked): Exists clearly (RESERVED_SYSTEM_KEYS merge, no image secrets).
- Model proxy: Not present (BYOK is direct passthrough).
- PreferenceProfile / resolution chain: Not present (only model+reasoning_effort per session).
- EnvironmentProfile / repo_environment_profiles: Not present.
- Redaction: Exists partially (snippet + git stderr only; no global event/log scrubbing).
- Object storage (R2): Not present (D1 + DO SQLite only).
- Virtual filesystem abstraction: Not present.
- Agent Memory store (writable/proposed/approval): Not present.
- Policy store / Skill store (scoped, durable): Implied but missing (skills only static baked SKILL.md).
- Run events append-only: Exists clearly (DO SQLite events, INSERT-only, replayable).
- Artifacts table: Exists partially (metadata+url rows; no backing object storage in this repo).
