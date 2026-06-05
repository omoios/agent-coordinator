# 2026 sync-in-async — subprocess.run() blocks event loop in entrypoint.py

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-sync-in-async--subprocessrun-blocks-event-loop-in-entrypointpy)
> **Priority**: 🟡 MEDIUM (Modal / Python Infrastructure)
> **Status**: Unfixed
> **Estimated effort**: 30 minutes (code) + 15 minutes (test update)

## Problem

`packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` calls
`subprocess.run()` (synchronous, blocking) inside the `async def start_opencode()`
method at line 728. This blocks the asyncio event loop for up to 10 seconds while
the `write-auth` CLI script rewrites the OpenCode auth.json credential store.

The rest of the file already uses `asyncio.create_subprocess_exec()` for all other
subprocess invocations (opencode server, bridge, code-server, ttyd, repo hooks). This
single synchronous call is an inconsistency that wastes an event-loop cycle and adds
10 seconds of latency to every sandbox spawn.

## Root Cause

`write-auth` is a standalone Node.js script installed into `/usr/local/bin/write-auth`
by `_install_bin_scripts()` (line 339). The original author used `subprocess.run()`
(out of habit or haste) rather than the async pattern used everywhere else.

## Affected Code

### File: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`

**Current code (lines 725-738)** — synchronous, event-loop-blocking:

```python
write_auth_args = ["write-auth", "--cleanup"]

try:
    result = subprocess.run(
        write_auth_args, capture_output=True, text=True, timeout=10,
    )
    if result.returncode == 0:
        self.log.info("auth.rewritten", output=result.stdout.strip())
    else:
        self.log.warn("auth.rewrite_error", stderr=result.stderr.strip())
except FileNotFoundError:
    self.log.info("auth.write_auth_not_found")
except Exception as exc:
    self.log.warn("auth.rewrite_exception", exc=exc)
```

**Import currently active (line 21)** — only used at line 728:

```python
import subprocess
```

All other subprocess usage in the file is `asyncio.subprocess.*` — this is the sole
`subprocess.run()` call.

### File: `packages/sandbox-runtime/tests/test_write_auth.py`

**Current tests (lines 290-332)** — patch `subprocess.run`:

```python
with patch("agent_coordinator_sandbox_runtime.entrypoint.subprocess.run") as mock_run:
    mock_run.return_value = MagicMock(returncode=0, stdout="ok", stderr="")
    sup._install_tools = MagicMock()
    sup._install_skills = MagicMock()
    sup._install_bin_scripts = MagicMock()
    sup._setup_openai_oauth = MagicMock()

    # Call just the write-auth section from start_opencode
    subprocess.run(
        ["write-auth", "--cleanup"],
        capture_output=True,
        text=True,
        timeout=10,
    )

mock_run.assert_called_once_with(
    ["write-auth", "--cleanup"],
    capture_output=True,
    text=True,
    timeout=10,
)
```

## Required Changes

### Change 1: Replace `import subprocess` with `import subprocess  # noqa: F401` (keep if needed) or remove

**File**: `entrypoint.py`, line 21

If `subprocess` is only used at line 728, remove the import entirely. If any other
sync `subprocess` call exists, keep it but add the async import alongside.

Verification: `grep '\bsubprocess\.' entrypoint.py` should return only
`asyncio.subprocess.*` references after the change.

### Change 2: Replace the synchronous `subprocess.run()` block with `asyncio.create_subprocess_exec()`

**File**: `entrypoint.py`, lines 727-738

**Replacement code**:

```python
write_auth_args = ["write-auth", "--cleanup"]

try:
    process = await asyncio.create_subprocess_exec(
        *write_auth_args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(
            process.communicate(), timeout=10,
        )
        stdout_str = stdout.decode(errors="replace").strip()
        stderr_str = stderr.decode(errors="replace").strip()
    except TimeoutError:
        process.kill()
        await process.wait()
        self.log.warn("auth.rewrite_timeout", timeout=10)
        return

    if process.returncode == 0:
        self.log.info("auth.rewritten", output=stdout_str)
    else:
        self.log.warn("auth.rewrite_error", stderr=stderr_str)
except FileNotFoundError:
    self.log.info("auth.write_auth_not_found")
except Exception as exc:
    self.log.warn("auth.rewrite_exception", exc=exc)
```

**Key design decisions in the replacement**:

| Aspect | Decision | Rationale |
|--------|----------|-----------|
| `stdout`/`stderr` capture | `asyncio.subprocess.PIPE` on both, decode at end | Mirrors `capture_output=True` behavior in the sync version |
| Timeout mechanism | `asyncio.wait_for(process.communicate(), timeout=10)` | Consistent with the existing `_run_hook_script` pattern at line 1101 |
| Timeout handling | `process.kill()` + `process.wait()` + log + return | Prevents orphaned child processes on timeout |
| Text vs bytes | `.decode(errors="replace")` | Consistent with existing patterns (line 1106, 1118) |
| `write_auth_args` list reuse | Keep as list, splat with `*` | Preserves the existing variable, avoids a maintenance trap if args are extended |

### Change 3: Update test file to patch `asyncio.create_subprocess_exec`

**File**: `test_write_auth.py`, lines 281-332 (`TestEntrypointIntegration`)

The two test methods (`test_always_calls_write_auth_with_cleanup` and
`test_all_boot_modes_use_cleanup`) currently patch `subprocess.run`. They must be
rewritten to patch `asyncio.create_subprocess_exec` and return an async mock process.

**Replacement for test helper** — add an async process mock factory:

```python
import asyncio


class AsyncProcessMock:
    """Mock asyncio.subprocess.Process that returns known stdout/stderr/returncode."""

    def __init__(self, returncode=0, stdout=b"ok\n", stderr=b""):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr

    async def communicate(self, input=None):
        """Return (stdout, stderr) tuple like real Process.communicate()."""
        return self.stdout, self.stderr

    async def wait(self):
        return self.returncode

    def kill(self):
        pass
```

**Replacement for test methods**:

```python
@pytest.mark.asyncio
async def test_always_calls_write_auth_with_cleanup(self, tmp_path):
    """write-auth --cleanup is called on every boot mode, not just snapshot restore."""
    for boot_mode in ("fresh", "snapshot_restore", "repo_image"):
        sup = _make_supervisor()
        sup.boot_mode = boot_mode

        with patch(
            "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec"
        ) as mock_exec:
            mock_exec.return_value = AsyncProcessMock(returncode=0, stdout=b"ok\n")
            sup._install_tools = MagicMock()
            sup._install_skills = MagicMock()
            sup._install_bin_scripts = MagicMock()
            sup._setup_openai_oauth = MagicMock()

            await sup.start_opencode()

        mock_exec.assert_called_once_with(
            "write-auth", "--cleanup",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )


@pytest.mark.asyncio
async def test_all_boot_modes_use_cleanup(self, tmp_path):
    """write-auth --cleanup is always used since the entrypoint always passes it."""
    sup = _make_supervisor()
    sup.boot_mode = "snapshot_restore"

    with patch(
        "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec"
    ) as mock_exec:
        mock_exec.return_value = AsyncProcessMock(returncode=0, stdout=b"ok\n")
        sup._install_tools = MagicMock()
        sup._install_skills = MagicMock()
        sup._install_bin_scripts = MagicMock()
        sup._setup_openai_oauth = MagicMock()

        await sup.start_opencode()

    mock_exec.assert_called_once_with(
        "write-auth", "--cleanup",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
```

### Change 4 (optional): Add `import asyncio` if not already imported in test file

**File**: `test_write_auth.py`

The test file may need `import asyncio` added. Check current imports at the top of the
file (line 8: `import subprocess` already present, but `asyncio` is not used there yet).

## Migration Strategy

Because `chdir` / `cwd` is not needed for `write-auth` (it writes to `~/.local/share/opencode/auth.json` using the HOME env), the async conversion is a straight drop-in — no `cwd` parameter needed. This keeps the change minimal.

## Verification Steps

### 1. Code compiles and imports cleanly

```bash
cd packages/sandbox-runtime
uv run python -c "from agent_coordinator_sandbox_runtime.entrypoint import SandboxSupervisor"
```

### 2. No remaining `subprocess.run()` calls in entrypoint.py

```bash
grep -n 'subprocess\.run(' \
  src/agent_coordinator_sandbox_runtime/entrypoint.py
# Expected: no output (or only comments)
```

### 3. Existing write-auth unit tests pass (updated mocks)

```bash
cd packages/sandbox-runtime
uv run pytest tests/test_write_auth.py -v
```

### 4. Entrypoint integration tests pass

```bash
cd packages/sandbox-runtime
uv run pytest tests/test_entrypoint_build_mode.py -v
```

### 5. Provider-routing neutrality tests still pass (cf. `provider-neutrality.md`)

```bash
cd packages/sandbox-runtime
uv run pytest -v
```

### 6. Manual smoke test (sandbox spawn)

Deploy the updated sandbox-runtime via `modal deploy deploy.py`, then spawn a session
from the control plane. Watch the logs for:

```
auth.rewritten  output=...
```

...without any:

```
auth.rewrite_timeout  timeout=10
auth.rewrite_error  stderr=...
auth.write_auth_not_found
```

Confirm the spawn latency improvement by checking the time between
`opencode.starting` and `opencode.ready` in logs — the `subprocess.run(10s timeout)`
no longer holds up the event loop.

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `asyncio.create_subprocess_exec` not available | None | N/A | `asyncio` is a stdlib module available in all Python 3.7+; sandbox uses 3.11+ |
| `write-auth` not on PATH | Low (pre-existing) | Logged `auth.write_auth_not_found`, sandbox spawns anyway | Same behavior as current code — the `FileNotFoundError` path is unchanged |
| Encoding mismatch on stderr | Low | Wrong error messages in logs | `.decode(errors="replace")` handles all binary content gracefully |
| Test mocks not matching real API | Medium | Tests pass but integration fails | AsyncProcessMock uses the same `Process.communicate()` return signature `(bytes, bytes)` |
| `await` keyword missing | High (linting catches) | SyntaxError at import time | Python linter + import test (verification step 1) catches this |

## Diff Summary

```
entrypoint.py:
  - line 21:  import subprocess
  - lines 727-738: subprocess.run() block → asyncio.create_subprocess_exec() block

test_write_auth.py:
  - test method decorators: add @pytest.mark.asyncio
  - mock target: subprocess.run → asyncio.create_subprocess_exec
  - mock value: MagicMock() → AsyncProcessMock()
  - mock assertion: check args + kwargs match create_subprocess_exec signature
  - imports: add AsyncProcessMock class (or import from a shared test helper)
```

## Prior Art

This exact pattern (synchronous `subprocess.run()` inside an async function) is
already fixed elsewhere in the same file. Lines 1091-1105 show the canonical async
pattern for `_run_hook_script()`:

```python
process = await asyncio.create_subprocess_exec(
    "bash", str(script_path),
    cwd=self.repo_path,
    stdout=asyncio.subprocess.PIPE,
    stderr=asyncio.subprocess.STDOUT,
    env=self._hook_env(),
)
try:
    stdout, _ = await asyncio.wait_for(process.communicate(), timeout=timeout_seconds)
except TimeoutError:
    process.kill()
    stdout = await process.stdout.read() if process.stdout else b""
    await process.wait()
```

The write-auth fix should follow the same pattern, adapted for `PIPE` on both stdout
and stderr (since we capture both for logging).
