# 03 — Supervisor bootstrap (PID 1 inside the sandbox)

> **TL;DR:** When `Modal.Sandbox.create` runs `python -m sandbox_runtime.entrypoint`, this script *is* PID 1. It detects boot mode from env vars, runs a 6-phase startup, then sits in a process-monitoring loop that restarts crashed children with exponential backoff. Repo hooks (`.openinspect/setup.sh`, `.openinspect/start.sh`) let teams customize their boot without changing the platform.

```
   Modal.Sandbox.create("python", "-m", "sandbox_runtime.entrypoint")
                                  │
                                  ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  SandboxSupervisor (PID 1)                                   │
   │                                                              │
   │  Phase 1 — Detect boot mode                                  │
   │  Phase 2 — Git sync (clone or fetch+reset)                   │
   │  Phase 3 — Run setup.sh   (only on fresh / build)            │
   │  Phase 4 — Run start.sh   (everything except build)          │
   │  Phase 5 — Start sidecars (code-server, ttyd) — best effort  │
   │  Phase 6 — Start OpenCode (4096) → wait for /health          │
   │  Phase 7 — Start Bridge → it dials WSS to control plane      │
   │  Phase 8 — Monitor processes (restart with backoff)          │
   │                                                              │
   │  ⏷ SIGTERM → cancel children → drain → exit                 │
   └──────────────────────────────────────────────────────────────┘
```

---

## Boot mode detection

Set by env vars from the spawn config. Determines which phases actually run.

```pseudo
boot_mode =
    'build'            if env.IMAGE_BUILD_MODE == 'true'           # build mode (one-shot)
    else 'snapshot_restore' if env.RESTORED_FROM_SNAPSHOT == 'true'  # fast path
    else 'repo_image'  if env.FROM_REPO_IMAGE == 'true'            # pre-built repo
    else 'fresh'                                                   # cold start

env.OPENINSPECT_BOOT_MODE = boot_mode    # surfaced to repo hooks
```

| Mode               | git sync         | setup.sh | start.sh | Bridge | Result                        |
| ------------------ | ---------------- | -------- | -------- | ------ | ----------------------------- |
| `fresh`            | clone (depth=100) | yes     | yes      | yes    | Full cold start, ~30-120s     |
| `repo_image`       | fetch + reset    | skipped  | yes      | yes    | Deps cached; ~5-15s           |
| `snapshot_restore` | best-effort fetch | skipped | yes      | yes    | Workspace intact; ~3-5s       |
| `build`            | clone            | yes      | skipped  | no     | Snapshot for `repo_image` use |

---

## The main run() loop

```pseudo
class SandboxSupervisor:                     # entrypoint.py

    OPENCODE_PORT       = 4096
    HEALTH_CHECK_TIMEOUT = 30.0
    MAX_RESTARTS        = 5
    BACKOFF_BASE        = 2.0
    BACKOFF_MAX         = 60.0
    SETUP_SCRIPT        = '.openinspect/setup.sh'
    START_SCRIPT        = '.openinspect/start.sh'
    DEFAULT_SETUP_TIMEOUT_SECONDS = 300
    DEFAULT_START_TIMEOUT_SECONDS = 120

    async def run():
        startup_start = time.time()
        boot_mode     = detectBootMode()
        env.OPENINSPECT_BOOT_MODE = boot_mode

        installSignalHandlers(SIGTERM, SIGINT, → self.shutdown())

        try:
            # ── Phase 1: Git sync ──────────────────────────────────────
            if boot_mode == 'snapshot_restore':
                await _update_existing_repo()        # best-effort, ignore errors
                git_ok = True
            elif boot_mode == 'repo_image':
                git_ok = await _update_existing_repo()  # incremental fetch + reset
            else:
                git_ok = await perform_git_sync()    # clone or fetch
            git_sync_complete.set()

            # ── Phase 2: Setup hook (fresh/build only) ────────────────
            setup_ok = None
            if boot_mode in ('fresh', 'build'):
                setup_ok = await run_setup_script()
                if boot_mode == 'build' and not setup_ok:
                    raise RuntimeError("setup hook failed in build mode")

            # ── Phase 3: Start hook (everything except build) ─────────
            start_ok = None
            if boot_mode != 'build':
                start_ok = await run_start_script()
                if not start_ok:
                    raise RuntimeError("start hook failed")

            # ── Build mode early-exit: snapshot will be taken externally ──
            if boot_mode == 'build':
                log("image_build.complete")
                await shutdown_event.wait()         # park here for snapshot_filesystem()
                return

            # ── Phase 4: Sidecars (best-effort) ──────────────────────
            for name, starter in [('code_server', start_code_server),
                                  ('ttyd',        start_ttyd)]:
                try: await starter()
                except: log.warn(f"{name}.start_failed")

            if ttyd is running:
                if await wait_for_port(TTYD_PORT, 5s):
                    try: await start_ttyd_proxy()   # auth-gating proxy
                    except: log.warn("ttyd_proxy.start_failed")

            # ── Phase 5: OpenCode server ─────────────────────────────
            await start_opencode()                  # spawns subprocess on :4096
            await wait_for_health(timeout=30s)      # GET /health until 200

            # ── Phase 6: Bridge (only after OpenCode is healthy) ─────
            await start_bridge()                    # spawns bridge.py subprocess

            log("sandbox.startup", duration_ms=elapsed, outcome='success')

            # ── Phase 7: Monitor children forever ────────────────────
            await monitor_processes()

        except Exception as e:
            log.error("supervisor.error", exc=e)
            await _report_fatal_error(str(e))       # POSTs back to control plane

        finally:
            await shutdown()                        # SIGTERM all children
```

---

## Git sync — the three flavours

```pseudo
async def perform_git_sync():
    """Used by fresh boot. Clone the repo with auth credentials."""
    repo_url = f"https://{vcs_user}:{clone_token}@github.com/{owner}/{name}.git"
    proc = await spawn(
        "git", "clone", "--depth", "100", "--branch", base_branch,
        repo_url, "/workspace/{name}"
    )
    if proc.returncode != 0:
        log.error("git.clone_error", stderr=redact(stderr))    # redact token
        return False
    return True

async def _update_existing_repo():
    """Used by snapshot_restore and repo_image. Workspace already has the repo."""
    await _ensure_remote_auth()                # set-url with new token
    if not await _fetch_branch(base_branch):
        return False
    return await _checkout_branch(base_branch) # hard reset to origin/branch
```

The token is *never* logged. `_redact_git_stderr` strips both the
`user:token@host` prefix and any bare token occurrences before any log line
goes out.

---

## Repo hooks — extension points teams own

```pseudo
async def run_setup_script():
    if not exists(SETUP_SCRIPT): return True       # no hook = success

    return await _run_hook(
        path=SETUP_SCRIPT,
        timeout_seconds=300,                       # 5 minutes hard cap
        kind='setup',
    )

async def run_start_script():
    if not exists(START_SCRIPT): return True

    return await _run_hook(
        path=START_SCRIPT,
        timeout_seconds=120,                       # 2 minutes
        kind='start',
    )

async def _run_hook(path, timeout_seconds, kind):
    # Stream stdout/stderr back to control plane as bridge events
    # so users see provisioning progress in real time
    proc = await spawn(
        "bash", path,
        cwd=repo_path,
        env={ ...inherited..., 'OPENINSPECT_BOOT_MODE': boot_mode },
    )
    forward_logs(proc, kind=kind)                  # → POST events to control plane
    try:
        rc = await asyncio.wait_for(proc.wait(), timeout_seconds)
    except TimeoutError:
        proc.kill()
        report_fatal_error(f"{kind} hook timed out after {timeout_seconds}s")
        return False
    return rc == 0
```

What teams put in these scripts:
- **setup.sh**: `pnpm install --frozen-lockfile`, `python -m venv .venv`,
  `cargo build --release`, schema bootstrap. Runs once per repo image.
- **start.sh**: dev-server prep, lazy compile, env validation, anything that
  must run *every* sandbox boot.

---

## Process monitoring — the heart of resilience

```pseudo
async def monitor_processes():
    counts = { opencode: 0, bridge: 0, code_server: 0, ttyd: 0, ttyd_proxy: 0 }

    while not shutdown_event.is_set():

        # ── OpenCode: critical, escalates to fatal ───────────────────
        if opencode_process.returncode is not None:                # crashed
            counts.opencode += 1
            log.error("opencode.crash", exit_code=..., restart_count=counts.opencode)

            if counts.opencode > MAX_RESTARTS:                     # give up after 5
                _report_fatal_error("OpenCode crashed 5 times, giving up")
                shutdown_event.set()
                break

            delay = min(BACKOFF_BASE ** counts.opencode, BACKOFF_MAX)
            await sleep(delay)                                     # 2s → 4s → 8s → 16s → 32s
            opencode_ready.clear()
            await start_opencode()

        # ── Bridge: graceful exit OK, otherwise restart ──────────────
        if bridge_process.returncode is not None:
            if bridge_process.returncode == 0:
                # Clean exit — session terminated, fatal HTTP error, etc.
                # The bridge knows when it shouldn't reconnect (e.g. HTTP 410).
                # Don't fight it. Propagate shutdown.
                log("bridge.graceful_exit")
                shutdown_event.set()
                break
            else:
                counts.bridge += 1
                if counts.bridge > MAX_RESTARTS:
                    _report_fatal_error("Bridge crashed 5 times, giving up")
                    shutdown_event.set()
                    break
                await sleep(min(BACKOFF_BASE ** counts.bridge, BACKOFF_MAX))
                await start_bridge()

        # ── Sidecars: non-fatal, capped restarts, give up silently ───
        for proc in [code_server_process, ttyd_process, ttyd_proxy_process]:
            if proc and proc.returncode is not None:
                count[proc.name] += 1
                log.warn(f"{proc.name}.crash")
                if count[proc.name] <= MAX_RESTARTS:
                    await sleep(min(BACKOFF_BASE ** count[proc.name], BACKOFF_MAX))
                    try: await proc.start()
                    except: proc = None                            # give up gracefully
                else:
                    proc = None

        await sleep(1.0)                                           # 1Hz check loop
```

The asymmetry is deliberate:
- **OpenCode crash** → restart ×5 → fatal (without OpenCode the whole sandbox is useless)
- **Bridge crash** → restart ×5 → fatal (no comms means no work)
- **Bridge graceful exit (rc=0)** → propagate shutdown (it knew what it was doing)
- **Sidecars crash** → restart ×5 → silently give up (you still have the agent)

---

## Subprocess startup details

```pseudo
async def start_opencode():
    """Spawn OpenCode server on localhost:4096."""
    cmd = [
        'opencode', 'serve',
        '--port', str(OPENCODE_PORT),
        '--cwd',  str(repo_path),
    ]
    # MCP config is pre-written from session_config.mcp_servers
    if session_config.mcp_servers:
        write_mcp_config(repo_path / '.opencode/mcp.json', mcp_servers)

    opencode_process = await asyncio.create_subprocess_exec(
        *cmd,
        cwd    = repo_path,
        stdout = subprocess.PIPE,
        stderr = subprocess.PIPE,
        env    = { ...inherited... },
    )
    asyncio.create_task(_forward_opencode_logs())   # → control plane events
    await wait_for_health(...)
    opencode_ready.set()


async def start_bridge():
    """Spawn the bridge as a subprocess. It dials WSS to the control plane."""
    bridge_process = await asyncio.create_subprocess_exec(
        sys.executable, '-m', 'sandbox_runtime.bridge',
        '--sandbox-id',         sandbox_id,
        '--session-id',         session_config.session_id,
        '--control-plane-url',  control_plane_url,
        '--auth-token',         sandbox_token,        # passed via arg, not env
        '--opencode-port',      str(OPENCODE_PORT),
        stdout = subprocess.PIPE,
        stderr = subprocess.PIPE,
    )
    asyncio.create_task(_forward_bridge_logs())
```

---

## Shutdown — drain not slam

```pseudo
async def shutdown():
    shutdown_event.set()

    # Send shutdown command via bridge first (graceful) — gives bridge
    # a chance to flush events and ACK pending criticals
    if bridge_process and bridge_process.returncode is None:
        bridge_process.send_signal(SIGTERM)
        try: await asyncio.wait_for(bridge_process.wait(), timeout=10)
        except TimeoutError: bridge_process.kill()

    for proc in [opencode_process, code_server_process, ttyd_process, ttyd_proxy_process]:
        if proc and proc.returncode is None:
            proc.send_signal(SIGTERM)
            try: await asyncio.wait_for(proc.wait(), timeout=5)
            except TimeoutError: proc.kill()

    log("supervisor.shutdown_complete")
```

---

## What earns its keep

| Mechanism                            | Why it's there                                |
| ------------------------------------ | --------------------------------------------- |
| Boot mode detection                  | One supervisor handles 4 cold-path strategies |
| Repo hooks (setup.sh / start.sh)     | Teams customize provisioning without forks    |
| Forward stdout/stderr as events      | Users see real-time provisioning logs         |
| Critical-vs-sidecar restart asymmetry | OpenCode/Bridge needed; sidecars are nice-to-have |
| Bridge graceful-exit propagation     | Bridge owns "session over" decisions          |
| Token redaction in git stderr        | App tokens never leak to logs                 |
| Drain-then-kill shutdown             | In-flight events get a chance to ACK          |

---

## Multi-tenant adaptation hint

This layer barely changes — it already runs in an isolated container. The
only real concern is whether `setup.sh` from a malicious tenant could break
out. Since each Modal sandbox is isolated, the blast radius is contained, but
you may want:

```diff
- # Hooks run with full sandbox privileges
+ # Hooks run with a non-root user, no Docker socket, restricted netns
```

For ACE-style or skill-pruning agents (your use case): you may not need
hooks at all. Skip Phase 2/3 entirely and ship a fixed image. The supervisor
becomes a much simpler "boot OpenCode, boot Bridge, monitor."
