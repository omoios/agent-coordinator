# 02 — Data plane spawn (control plane → Modal → live sandbox)

> **TL;DR:** When a session needs a sandbox, the DO calls the **Lifecycle Manager**, which assembles a config (image source, env vars, tunnels, secrets) and POSTs to the **Modal Web API** (a FastAPI function on Modal). That endpoint hands off to the **SandboxManager**, which calls `Modal.Sandbox.create` with the right image and entrypoint command. The sandbox launches, the supervisor takes over, and the bridge dials back to the DO over WSS.

```
   SessionDO                 Modal Web API           SandboxManager           Modal
   (lifecycle.ts)            (web_api.py)            (manager.py)             Platform
       │                         │                       │                       │
       │  POST /api_create_sbx   │                       │                       │
       ├────────────────────────▶│                       │                       │
       │  { sandbox_id,          │                       │                       │
       │    auth_token,          │   manager.create_     │                       │
       │    repo, branch,        │   sandbox(config)     │                       │
       │    image hints,         ├──────────────────────▶│                       │
       │    env, tunnels }       │                       │ Modal.Sandbox.create  │
       │                         │                       ├──────────────────────▶│
       │                         │                       │  python -m            │
       │                         │                       │  sandbox_runtime      │
       │                         │                       │  .entrypoint          │
       │                         │                       │                       │
       │                         │                       │ resolve tunnels       │
       │                         │                       │◀──────────────────────│
       │                         │  { sandbox_id,        │                       │
       │                         │    modal_object_id,   │                       │
       │                         │    tunnel_urls,       │                       │
       │                         │    code_server_url }  │                       │
       │  HTTP 200 + handles     │◀──────────────────────│                       │
       │◀────────────────────────│                       │                       │
       │                         │                       │                       │
       │  ── status: connecting ─────────────────────────┼──────────── (sandbox boots)
       │  ── alarm: connecting timeout watchdog ─────────┼─────────────────────  │
       │                                                 │                       │
       │  ◀══ WSS connect from bridge (X-Sandbox-ID, Bearer auth_token) ═════════│
       │      hash matches → accept · status: ready                               │
```

The DO pre-stores the **expected sandbox ID** and **hashed auth token** *before* calling the API. When the bridge later connects, the DO authenticates by comparing hashes — never the bare token. That's how a one-shot credential gets injected via Modal env vars and validated on a separate WS handshake without ever sitting on disk in plaintext.

---

## Lifecycle manager — the spawn entry

```pseudo
class SandboxLifecycleManager:

    spawnSandbox():
        if isSpawningSandbox: return         # in-flight guard
        if circuitBreaker.isOpen(): return broadcast({type:'sandbox_error',
                                                      error:'too many failures'})

        await doSpawn()

    private doSpawn():
        isSpawningSandbox = true
        try:
            session = storage.getSession()
            if not session: return

            now      = Date.now()
            authTok  = generateId()           # 32+ bytes of random
            authHash = sha256(authTok)        # only the hash is stored
            sbxId    = `sandbox-${session.repo_owner}-${session.repo_name}-${now}`

            # Reserve the slot before calling out — if Modal returns a different
            # sandbox claiming this ID, the auth hash mismatch will reject it
            storage.updateSandboxForSpawn({
                status        : 'spawning',
                authTokenHash : authHash,
                modalSandboxId: sbxId,
                createdAt     : now,
            })
            broadcaster.broadcast({type:'sandbox_status', status:'spawning'})

            # ── 3-tier image lookup (snapshot > repo image > base) ────────
            #   1. session snapshot       → fastest restore, full workspace state
            #   2. pre-built repo image   → deps installed, just incremental sync
            #   3. base image             → fresh clone + setup.sh
            repoImage = repoImageLookup.getLatestReady(
                session.repo_owner, session.repo_name, session.base_branch
            )

            # ── secrets + MCP servers (joined from D1) ────────────────────
            userEnvVars = storage.getUserEnvVars()    # AES-GCM-decrypted
            mcpServers  = mcpServerLookup.getDecryptedForSession(...)

            # ── child sessions get a tighter timeout ──────────────────────
            timeoutSeconds = (session.spawn_source == 'agent')
                             ? CHILD_SANDBOX_TIMEOUT
                             : DEFAULT_SANDBOX_TIMEOUT

            createConfig = {
                sessionId         : session.session_name or session.id,
                sandboxId         : sbxId,                # provided so DO can pre-auth
                repoOwner         : session.repo_owner,
                repoName          : session.repo_name,
                branch            : session.base_branch,
                controlPlaneUrl   : config.controlPlaneUrl,
                sandboxAuthToken  : authTok,              # bare token (only hash kept)
                provider          : 'anthropic',
                model             : session.model,
                userEnvVars       : userEnvVars,
                repoImageId       : repoImage?.provider_image_id,
                repoImageSha      : repoImage?.base_sha,
                timeoutSeconds    : timeoutSeconds,
                codeServerEnabled : session.code_server_enabled == 1,
                mcpServers        : mcpServers,
                sandboxSettings   : parseSandboxSettings(session),  # tunnelPorts, etc.
            }

            # The actual call to the data plane
            result = provider.createSandbox(createConfig)

            # Stash returned tunnels — they're rendered in the web UI
            if result.providerObjectId:
                storage.updateSandboxModalObjectId(result.providerObjectId)
            if result.codeServerUrl:
                storeAndBroadcastCodeServer(result.codeServerUrl, result.codeServerPassword)
            storeAndBroadcastTunnelUrls(result.tunnelUrls)
            if result.ttydUrl:
                storeAndBroadcastTtyd(result.ttydUrl, authTok, sessionId, sbxId)

            storage.updateSandboxStatus('connecting')
            broadcaster.broadcast({type:'sandbox_status', status:'connecting'})

            # Watchdog: if the bridge never connects, alarm fails the sandbox
            alarmScheduler.scheduleAlarm(now + connectingTimeoutMs)

            storage.resetCircuitBreaker()

        catch error:
            storage.setLastSpawnError(errorMessage, Date.now())
            if error is SandboxProviderError and error.errorType == 'permanent':
                storage.incrementCircuitBreakerFailure()
            storage.updateSandboxStatus('failed')
            broadcaster.broadcast({type:'sandbox_error', error: errorMessage})

        finally:
            isSpawningSandbox = false
```

---

## Modal Web API — the data plane HTTP boundary

A handful of FastAPI endpoints exposed as Modal functions. Each runs in a small "function image" (lightweight) but spawns sandboxes that use the heavy sandbox image.

```python
# web_api.py — runs as a Modal function

@app.function(image=function_image, secrets=[github_app_secrets, internal_api_secret])
@fastapi_endpoint(method="POST")
async def api_create_sandbox(request: dict, authorization: Header):
    require_auth(authorization)                        # internal shared secret
    require_valid_control_plane_url(request['control_plane_url'])

    session_config = SessionConfig(**request)          # Pydantic validation
    config = SandboxConfig(
        sandbox_id        = request['sandbox_id'],     # pre-allocated by DO
        repo_owner        = request['repo_owner'],
        repo_name         = request['repo_name'],
        snapshot_id       = request.get('snapshot_id'),
        repo_image_id     = request.get('repo_image_id'),
        repo_image_sha    = request.get('repo_image_sha'),
        session_config    = session_config,
        control_plane_url = request['control_plane_url'],
        sandbox_auth_token= request['sandbox_auth_token'],
        clone_token       = _resolve_clone_token(),    # GitHub App token from secret
        user_env_vars     = request.get('user_env_vars'),
        code_server_enabled = bool(request.get('code_server_enabled')),
        settings          = request.get('sandbox_settings'),
    )

    handle = await SandboxManager().create_sandbox(config)
    return {'success': True, 'data': {
        'sandbox_id'      : handle.sandbox_id,
        'modal_object_id' : handle.modal_object_id,    # needed for snapshot API later
        'status'          : handle.status.value,
        'code_server_url' : handle.code_server_url,
        'code_server_password': handle.code_server_password,
        'ttyd_url'        : handle.ttyd_url,
        'tunnel_urls'     : handle.tunnel_urls,
    }}

# Sister endpoints — same shape, different image strategy
api_warm_sandbox       # speculative: spawn with no session_config, base image
api_restore_sandbox    # uses snapshot_image_id; sets RESTORED_FROM_SNAPSHOT=true
api_snapshot_sandbox   # calls handle.modal_sandbox.snapshot_filesystem()
api_build_repo_image   # IMAGE_BUILD_MODE=true: clone, setup.sh, snapshot, exit
```

---

## SandboxManager — the actual `Modal.Sandbox.create` call

This is the only place that talks to Modal's SDK. It's deliberately the
narrowest possible interface to the data plane.

```python
class SandboxManager:

    async def create_sandbox(self, config: SandboxConfig) -> SandboxHandle:

        # 1. Build env. User vars FIRST so system vars can override them
        #    (a malicious .env can't steal SANDBOX_AUTH_TOKEN this way)
        env_vars = {}
        if config.user_env_vars:
            env_vars.update(config.user_env_vars)
        env_vars.update({
            'SANDBOX_ID'         : sandbox_id,
            'CONTROL_PLANE_URL'  : config.control_plane_url,
            'SANDBOX_AUTH_TOKEN' : config.sandbox_auth_token,
            'REPO_OWNER'         : config.repo_owner,
            'REPO_NAME'          : config.repo_name,
            'PYTHONUNBUFFERED'   : '1',
        })
        self._inject_vcs_env_vars(env_vars, config.clone_token)

        if config.code_server_enabled:
            env_vars['CODE_SERVER_PASSWORD'] = secrets.token_urlsafe(16)
        if (config.settings or {}).get('terminalEnabled'):
            env_vars['TERMINAL_ENABLED'] = 'true'
        if config.session_config:
            env_vars['SESSION_CONFIG'] = config.session_config.model_dump_json()

        # 2. Pick the image — 3-tier lookup
        if config.snapshot_id:
            image = modal.Image.from_registry(f"open-inspect-snapshot:{config.snapshot_id}")
            # supervisor sees this and skips git clone (uses RESTORED_FROM_SNAPSHOT)
        elif config.repo_image_id:
            image = modal.Image.from_id(config.repo_image_id)
            env_vars['FROM_REPO_IMAGE'] = 'true'                 # → boot_mode='repo_image'
            env_vars['REPO_IMAGE_SHA']  = config.repo_image_sha or ''
        else:
            image = base_image                                   # → boot_mode='fresh'

        # 3. Compute exposed ports → encrypted Modal tunnels
        exposed_ports, tunnel_ports = self._collect_exposed_ports(
            code_server_enabled = config.code_server_enabled,
            terminal_enabled    = bool((config.settings or {}).get('terminalEnabled')),
            settings            = config.settings,
        )
        # (validates: ints, 1-65535, max 10 ports, dedupes against reserved)

        # 4. The Modal SDK call. Note the entrypoint command — it runs
        #    sandbox_runtime.entrypoint as PID 1 inside the container.
        sandbox = await modal.Sandbox.create.aio(
            "python", "-m", "sandbox_runtime.entrypoint",
            image           = image,
            app             = app,
            secrets         = [llm_secrets],          # provider API keys
            timeout         = config.timeout_seconds, # default 7200s = 2h
            workdir         = "/workspace",
            env             = env_vars,
            encrypted_ports = exposed_ports,          # for tunnels
        )

        # 5. Resolve tunnel URLs (with retries — tunnels take a moment to come up)
        code_server_url, ttyd_url, extra_urls = await self._resolve_and_setup_tunnels(
            sandbox, sandbox_id,
            config.code_server_enabled, terminal_enabled, tunnel_ports,
        )

        return SandboxHandle(
            sandbox_id       = sandbox_id,
            modal_sandbox    = sandbox,
            modal_object_id  = sandbox.object_id,    # for snapshot/lookup later
            status           = SandboxStatus.WARMING,
            created_at       = time.time(),
            code_server_url  = code_server_url,
            code_server_password = code_server_password,
            ttyd_url         = ttyd_url,
            tunnel_urls      = extra_urls,
        )
```

---

## restore_from_snapshot — the fast path

```python
async def restore_from_snapshot(self, snapshot_image_id, session_config, ...):
    # The image *is* the saved filesystem
    image = modal.Image.from_id(snapshot_image_id)

    env_vars = { ...same as above..., 
                 'RESTORED_FROM_SNAPSHOT': 'true' }   # → supervisor skips clone+setup

    sandbox = await modal.Sandbox.create.aio(
        "python", "-m", "sandbox_runtime.entrypoint",
        image=image, app=app, secrets=[llm_secrets], ...
    )
    # Same return shape as create_sandbox
```

The supervisor reads `RESTORED_FROM_SNAPSHOT` and goes straight to:
incremental git fetch → start.sh → start OpenCode → start Bridge. No re-clone,
no re-install, no re-build. Restore typically lands in <5 seconds.

---

## snapshot_filesystem — the inverse path

```python
def take_snapshot(self, handle: SandboxHandle) -> str:
    # Modal's native API: returns an Image you can spawn from later
    image = handle.modal_sandbox.snapshot_filesystem()
    return image.object_id    # → store as snapshot_image_id on the session
```

Snapshots are calculated as a diff from the base image, so they're cheap to
store and instant to restore. The DO writes `snapshot_image_id` back into the
`sandbox` row in SQL. Next spawn for this session uses the snapshot path.

---

## What earns its keep

| Mechanism                              | Why it's there                                    |
| -------------------------------------- | ------------------------------------------------- |
| Pre-allocated sandbox_id + hashed auth | Token never compared in plaintext; replay-proof   |
| 3-tier image lookup                    | Cold start: minutes → seconds → near-instant      |
| User env vars merged BEFORE system     | Malicious user vars can't shadow SANDBOX_AUTH_TOKEN |
| Tunnel resolution with retries         | Modal tunnels take a beat; never block on first call |
| Circuit breaker on permanent errors    | Stops flapping when Modal/auth is genuinely broken |
| Connecting-timeout alarm               | Catches "Modal accepted but bridge never showed up" |
| Per-spawn type tightenings             | Child sandboxes time out faster than user sessions |

---

## Multi-tenant adaptation hint

The data plane itself doesn't change much — Modal sandboxes are already
isolated. What changes is the **clone token**:

```diff
-_inject_vcs_env_vars(env_vars, config.clone_token)   # global GitHub App
+_inject_vcs_env_vars(env_vars, lookupTenantCloneToken(tenant_id, repo))
```

Plus per-tenant Modal app namespaces if you want billing isolation, and
per-tenant secrets so the user_env_vars / MCP servers can't leak across
tenants. The sandbox boundary you already get for free.
