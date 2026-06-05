# Implementation Plan: Hardcoded `/app/...` Paths in Sandbox Entrypoint

**Parent**: [2026 modal-hardcoded-path — Hardcoded /app/ paths assume Modal filesystem layout](../gaps-and-issues.md#2026-modal-hardcoded-path--hardcoded-app-paths-assume-modal-filesystem-layout)

**Date**: 2026-06-04

---

## 1. Problem Summary

The sandbox entrypoint at `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` contains **7 hardcoded references to `/app/...`** paths that assume the sandbox runtime is deployed at `/app/` inside the Modal container. This breaks if:

- The deployment layout changes (e.g., a different base image, a different Modal workspace config)
- The code is run outside Modal for testing (e.g., local `modal run`, or unit tests with fake filesystem)
- The container is refactored to use a different root (e.g., `/opt/`, `/home/`)
- Another sandbox provider is added with a different filesystem layout (per the `provider-adapter-contract` skill)

The path is established in `base.py:179` where `add_local_dir()` copies the runtime to `/app/agent_coordinator_sandbox_runtime`. The entrypoint hardcodes this assumption in **6 distinct path types** (one reference appears twice).

---

## 2. All 7 Hardcoded `/app/...` References

| # | Line | Code | Purpose |
|---|------|------|---------|
| 1 | 305 | `Path("/app/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js")` | Copy legacy OpenCode tool plugin |
| 2 | 307 | `Path("/app/agent_coordinator_sandbox_runtime/tools")` | Copy custom OpenCode tool plugins |
| 3 | 328 | `Path("/app/opencode-deps")` | Pre-built npm deps cache (package.json, node_modules) |
| 4 | 346 | `Path("/app/agent_coordinator_sandbox_runtime/bin")` | Standalone CLI scripts (not OpenCode tools) |
| 5 | 359 | `Path("/app/agent_coordinator_sandbox_runtime/skills")` | Bundled OpenCode skills (SKILL.md files) |
| 6 | 598 | `"bun", "run", "/app/agent_coordinator_sandbox_runtime/ttyd_proxy/server.ts"` | ttyd proxy server startup command |
| 7 | 710 | `Path("/app/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js")` | Codex auth plugin for OpenAI OAuth sessions |

**Pattern distribution**:

| Pattern | Count | Lines |
|---------|-------|-------|
| `/app/agent_coordinator_sandbox_runtime/...` | 5 | 305, 307, 346, 359, 710 |
| `/app/agent_coordinator_sandbox_runtime/ttyd_proxy/server.ts` | 1 | 598 |
| `/app/opencode-deps` | 1 | 328 |

---

## 3. Root Cause: How `/app/` Is Established

The Modal image definition at `packages/modal-infra/src/images/base.py` creates this layout:

```python
# Line 169 — PYTHONPATH is set to /app
"PYTHONPATH": "/app",

# Lines 177-181 — runtime copied to /app/
.add_local_dir(
    str(SANDBOX_RUNTIME_DIR),
    remote_path="/app/agent_coordinator_sandbox_runtime",
    copy=True,
)

# Line 183-184 — symlink for backwards compat
"ln -sf /app/agent_coordinator_sandbox_runtime /app/sandbox_runtime",
```

And `manager.py:878` sets the workdir:
```python
"workdir": "/workspace",
```

So `/app/` is a deployment convention, not a Python or OS requirement. It lives in:
- `base.py` — image build (2 references)
- `manager.py` — sandbox spawn (2 references)

The entrypoint at `__init__.py:86-88` uses a relative workspace path:
```python
self.workspace_path = Path("/workspace")
self.repo_path = self.workspace_path / self.repo_name
self.session_id_file = Path("/tmp/opencode-session-id")
```

So the entrypoint already has one path derived from a constant (`/workspace`) while the others remain hardcoded `/app/...`. This inconsistency is the fix target.

---

## 4. Options for Resolution

### Option A: Derive from `__file__` at Module Level (Recommended)

**Philosophy**: Use Python's `__file__` to discover the runtime directory at import time. This is the most robust approach — the code works regardless of where the package is installed, whether in a Modal container, local development, or another provider.

**Approach**: Add a module-level constant in `entrypoint.py`:

```python
# At module level, near the top of entrypoint.py:
RUNTIME_DIR = Path(__file__).parent.resolve()
OPENCODE_DEPS_DIR = RUNTIME_DIR.parent / "opencode-deps"
```

Then replace all `Path("/app/...")` references:

| Line | Current | Replacement |
|------|---------|-------------|
| 305 | `Path("/app/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js")` | `RUNTIME_DIR / "plugins" / "inspect-plugin.js"` |
| 307 | `Path("/app/agent_coordinator_sandbox_runtime/tools")` | `RUNTIME_DIR / "tools"` |
| 328 | `Path("/app/opencode-deps")` | `OPENCODE_DEPS_DIR` |
| 346 | `Path("/app/agent_coordinator_sandbox_runtime/bin")` | `RUNTIME_DIR / "bin"` |
| 359 | `Path("/app/agent_coordinator_sandbox_runtime/skills")` | `RUNTIME_DIR / "skills"` |
| 598 | `"bun", "run", "/app/agent_coordinator_sandbox_runtime/ttyd_proxy/server.ts"` | `"bun", "run", str(RUNTIME_DIR / "ttyd_proxy" / "server.ts")` |
| 710 | `Path("/app/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js")` | `RUNTIME_DIR / "plugins" / "codex-auth-plugin.js"` |

**Key details**:

1. **`__file__` resolution**: `Path(__file__).parent.resolve()` gives the absolute path to the `agent_coordinator_sandbox_runtime/` directory regardless of how the module was loaded (Modal's `add_local_dir`, pip install, `python -m`, etc.).

2. **`opencode-deps` location**: This directory lives at `/app/opencode-deps` in the Modal image, which is a **sibling** of the runtime directory. `RUNTIME_DIR.parent / "opencode-deps"` will be correct as long as the image build places it there. If the image build also becomes configurable, this path should also be env-configurable (see Option B).

3. **Symlink `/app/sandbox_runtime`**: The symlink at `base.py:184` (`ln -sf /app/agent_coordinator_sandbox_runtime /app/sandbox_runtime`) exists for the older `sandbox_runtime` namespace. `__file__` resolution handles both namespaces identically because the symlink resolves to the same directory. However, the symlink itself is now irrelevant to the entrypoint (the bridge uses `-m agent_coordinator_sandbox_runtime.bridge` independently). The symlink can be removed from `base.py` as a follow-up, but is out of scope here.

4. **`workdir` vs `/app/`**: The workspace path (`/workspace`) is separate from the runtime path. No need to change it — it's the user's working directory, not the code directory.

**Edge case — symlink resolution**: `Path(__file__).resolve()` follows symlinks. If the entrypoint is imported via the `/app/sandbox_runtime` symlink, `__file__` might be `/app/sandbox_runtime/entrypoint.py` and `resolve()` would give `/app/agent_coordinator_sandbox_runtime/entrypoint.py`. This is fine — both point to the same files. Use `resolve()` explicitly on the parent.

**Edge case — frozen/bundled environments**: If the sandbox runtime were ever bundled (PyInstaller, zipapp), `__file__` might not point to a real directory. In that case, fall back to an env var. Add a comment noting this:

```python
# Runtime directory: discovered from __file__ so the code is portable across
# Modal, local runs, and other sandbox providers. If ever bundled (PyInstaller,
# zipapp), override with RUNTIME_DIR env var.
RUNTIME_DIR = Path(
    os.environ.get("RUNTIME_DIR") or Path(__file__).parent.resolve()
)
```

---

### Option B: Env-Variable Override (More Flexible, More Complex)

**Philosophy**: Accept that `/app/` is the default but allow all paths to be overridden via environment variables. This preserves backward compatibility while enabling different layouts.

**Approach**: Define per-path env vars in `SandboxSupervisor.__init__()`:

```python
# In SandboxSupervisor.__init__() or as module-level constants:
self.runtime_dir = Path(os.environ.get(
    "RUNTIME_DIR",
    "/app/agent_coordinator_sandbox_runtime"
))
self.opencode_deps_dir = Path(os.environ.get(
    "OPENCODE_DEPS_DIR",
    "/app/opencode-deps"
))
```

Then replace the 7 hardcoded paths with `self.runtime_dir / ...` or `self.opencode_deps_dir / ...`.

**Comparison with Option A**:

| Aspect | Option A (`__file__`) | Option B (env vars) |
|--------|----------------------|---------------------|
| Correctness | Always matches actual install location | Requires env var to be set correctly |
| Testability | Works in tests without env setup | Needs env setup or fixture override |
| Container portability | Auto-detects | Requires deployment config change |
| Complexity | +3 lines | +6 lines + env var contract |
| Breakage if image changes | Auto-adapts | Silent — wrong paths, unclear error |
| Breakage if runtime moved via `add_local_dir` | Auto-adapts (Modal's copy lands `__file__` correctly) | Must update Modal config + env var |
| Backward compat | Full (same paths) | Full (defaults match current paths) |

**Option A is strictly better** for the runtime-relative paths (5 of 7). Option B has marginal value only for the `opencode-deps` path (line 328), which is established in the image build (`base.py:125-129`) and is not relative to the runtime. For that single path, an env var could be a reasonable addition, but the `default` of `RUNTIME_DIR.parent / "opencode-deps"` works as long as the image build places deps as a sibling of the runtime.

---

### Option C: Module-Level Constant (Minimalist)

**Philosophy**: Only deduplicate the repeated string, don't change resolution strategy.

```python
RUNTIME_PREFIX = "/app/agent_coordinator_sandbox_runtime"
```

Then: `Path(f"{RUNTIME_PREFIX}/plugins/...")`, etc.

**Downside**: Still hardcodes `/app/`. Doesn't solve the underlying portability problem. Only reduces string duplication. Not recommended.

---

## 5. Detailed Implementation (Option A — Recommended)

### Phase 1: Add module-level constants to `entrypoint.py`

Insert after line 28 (`from .log_config import configure_logging, get_logger`):

```python
# Runtime directory discovered from __file__ so the sandbox code is portable
# across Modal, local dev, and other sandbox providers. If ever bundled
# (PyInstaller, zipapp), override with RUNTIME_DIR env var.
_RUNTIME_DIR = Path(os.environ.get("RUNTIME_DIR") or Path(__file__).parent.resolve())
# Pre-built npm deps cache — sibling of runtime dir in the Modal image.
_OPENCODE_DEPS_DIR = Path(
    os.environ.get("OPENCODE_DEPS_DIR") or str(_RUNTIME_DIR.parent / "opencode-deps")
)
```

### Phase 2: Replace all 7 hardcoded paths

#### Lines 305, 307 — `_install_tools()`

```diff
-        legacy_tool = Path("/app/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js")
+        legacy_tool = _RUNTIME_DIR / "plugins" / "inspect-plugin.js"

-        tools_dir = Path("/app/agent_coordinator_sandbox_runtime/tools")
+        tools_dir = _RUNTIME_DIR / "tools"

-        deps_cache = Path("/app/opencode-deps")
+        deps_cache = _OPENCODE_DEPS_DIR
```

#### Line 346 — `_install_bin_scripts()`

```diff
-        bin_dir = Path("/app/agent_coordinator_sandbox_runtime/bin")
+        bin_dir = _RUNTIME_DIR / "bin"
```

#### Line 359 — `_install_skills()`

```diff
-        skills_dir = Path("/app/agent_coordinator_sandbox_runtime/skills")
+        skills_dir = _RUNTIME_DIR / "skills"
```

#### Line 598 — `start_ttyd_proxy()`

```diff
-        cmd = ["bun", "run", "/app/agent_coordinator_sandbox_runtime/ttyd_proxy/server.ts"]
+        cmd = ["bun", "run", str(_RUNTIME_DIR / "ttyd_proxy" / "server.ts")]
```

#### Line 710 — `start_opencode()`

```diff
-            plugin_source = Path(
-                "/app/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js"
-            )
+            plugin_source = _RUNTIME_DIR / "plugins" / "codex-auth-plugin.js"
```

### Phase 3: Update the Modal image definition (`base.py`)

Remove the `PYTHONPATH=/app` env var if nothing else depends on it. This is a **separate concern** — the entrypoint fix doesn't require it, but it's related cleanup.

| Reference | File | Line | Change |
|-----------|------|------|--------|
| `PYTHONPATH: "/app"` | `base.py` | 169 | **Keep** — other modules (bridge, types) may import via PYTHONPATH |
| `ln -sf ... /app/sandbox_runtime` | `base.py` | 184 | **Keep** — the bridge still uses `sandbox_runtime.bridge` via `-m` and PYTHONPATH resolves it |

The symlink and PYTHONPATH are separate from the entrypoint's internal file-copy paths. Don't change them in this plan — that's scope creep.

### Phase 4: Update `bridge.py` if it also hardcodes `/app/`

Check the bridge file for the same pattern:

```bash
grep -n '/app/' packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py
```

If the bridge also hardcodes `/app/`, it should be updated in the same change. This plan covers the entrypoint only; file a separate follow-up for `bridge.py` if additional instances exist there.

### Phase 5: Update the gap entry in `gaps-and-issues.md`

Mark the entrypoint portion as resolved.

---

## 6. File Inventory for This Change

| File | Lines | Change |
|------|-------|--------|
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 28–30 (new) | Add `_RUNTIME_DIR` and `_OPENCODE_DEPS_DIR` constants |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 305 | Replace `Path("/app/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js")` |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 307 | Replace `Path("/app/agent_coordinator_sandbox_runtime/tools")` |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 328 | Replace `Path("/app/opencode-deps")` |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 346 | Replace `Path("/app/agent_coordinator_sandbox_runtime/bin")` |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 359 | Replace `Path("/app/agent_coordinator_sandbox_runtime/skills")` |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 598 | Replace string in `cmd = ["bun", "run", ...]` |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` | 710 | Replace `Path("/app/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js")` |
| `docs/gaps-and-issues/gaps-and-issues.md` | ~844 | Update gap entry status |

---

## 7. Verification Checklist

- [ ] All 7 hardcoded `/app/...` strings removed from `entrypoint.py`
- [ ] `_RUNTIME_DIR` resolves correctly: `Path(__file__).parent.resolve()` points to `.../agent_coordinator_sandbox_runtime/`
- [ ] `_OPENCODE_DEPS_DIR` resolves correctly: parent of `_RUNTIME_DIR` + `opencode-deps`
- [ ] `_install_tools()` copies from correct paths: test with `pytest` on a machine with the package installed
- [ ] `_install_bin_scripts()` copies from correct path
- [ ] `_install_skills()` copies from correct path
- [ ] `start_ttyd_proxy()` spawns with correct path
- [ ] `start_opencode()` deploys codex-auth-plugin from correct path
- [ ] `RUNTIME_DIR` env var override works (e.g., `RUNTIME_DIR=/opt/runtime python -m sandbox_runtime.entrypoint`)
- [ ] `OPENCODE_DEPS_DIR` env var override works
- [ ] `modal run src/` works without path errors (end-to-end Modal test)
- [ ] `cd packages/sandbox-runtime && uv run pytest` passes
- [ ] `gaps-and-issues.md` entry updated
