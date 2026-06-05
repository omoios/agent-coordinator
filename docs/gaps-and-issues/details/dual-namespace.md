# Dual Namespace Cleanup — `sandbox_runtime/` vs `agent_coordinator_sandbox_runtime/`

**Parent entry**: [`2026 dual-namespace`](../gaps-and-issues.md#2026-dual-namespace--stale-8230-line-sandbox-runtime-namespace-still-on-disk)

## Problem

`packages/sandbox-runtime/src/` contains **two copies** of every source file:

| Directory | Status | Contents |
|-----------|--------|----------|
| `sandbox_runtime/` | **STALE** — the upstream name, never deleted after rename | 21 source files + `__pycache__/` dirs (8174 lines) |
| `agent_coordinator_sandbox_runtime/` | **ACTIVE** — the renamed namespace, what tests and imports actually use | 21 source files + `__pycache__` dirs (8174 lines) |

Both directories are byte-for-byte identical (proven by `wc` line counts: `entrypoint.py` = 1665, `bridge.py` = 2105, etc.), and `diff -rq` produces zero output.

The stale `sandbox_runtime/` is harmless today because:

1. `pyproject.toml` declares `packages = ["src/agent_coordinator_sandbox_runtime"]` — the build system never packages the stale dir.
2. `modal-infra` uses runtime imports via a symlink at `/app/sandbox_runtime → /app/agent_coordinator_sandbox_runtime` — it never resolves to the stale local dir.

However, the stale directory:

- Confuses anyone reading the source tree ("which one is real?")
- Can cause import ambiguity if `PYTHONPATH` accidentally picks up `src/sandbox_runtime` first
- Takes up disk and cognitive space
- Contains `__pycache__/` bytecode that could contain stale (pre-rename) symbols

## Cleanup Plan

### Step 1: Delete the stale directory

```bash
rm -rf packages/sandbox-runtime/src/sandbox_runtime/
```

That's it — a single `rm -rf`. There are no recursive dependencies: nothing in the codebase imports from the stale namespace.

### Step 2: Verify zero references to the stale namespace

Search for any reference to `sandbox_runtime` as a **source import** (not a runtime symlink or CI path reference):

```bash
# Find any Python import or string reference to the stale namespace
grep -rn "from sandbox_runtime" packages/ --include="*.py"
grep -rn "import sandbox_runtime" packages/ --include="*.py"
```

Expected results — the **only** remaining references should be in `packages/modal-infra/`:

| File | Reference | Why it's OK |
|------|-----------|-------------|
| `packages/modal-infra/pyproject.toml:75` | `known-first-party = ["src", "sandbox_runtime"]` | Import is resolved at runtime via Modal image symlink |
| `packages/modal-infra/src/app.py:14` | `import sandbox_runtime` | Import is resolved at runtime via Modal image symlink |
| `packages/modal-infra/src/images/base.py:19` | `import sandbox_runtime` | Used to get `__file__` for local dir copy — sees the **active** local dir at build time, then creates `/app/sandbox_runtime` symlink at runtime |
| `packages/modal-infra/src/sandbox/manager.py:24-26` | `from sandbox_runtime.xxx import yyy` | Runtime import resolved via Modal image symlink |
| `packages/modal-infra/src/sandbox/manager.py:441,543,650,890` | `"sandbox_runtime.entrypoint"` | String reference for Modal `cls.run` command |
| `packages/modal-infra/src/sandbox/manager.py:531` | `ln -sf /app/agent_coordinator_sandbox_runtime /app/sandbox_runtime` | Creates the runtime symlink — this is intentional! |
| `packages/modal-infra/src/sandbox/__init__.py:7` | `from sandbox_runtime import ...` | Runtime import via symlink |
| `packages/modal-infra/src/log_config.py:3` | `from sandbox_runtime.log_config import ...` | Runtime import via symlink |
| `packages/modal-infra/src/auth/__init__.py:6` | `from sandbox_runtime.auth import ...` | Runtime import via symlink |
| `packages/modal-infra/tests/test_*.py` | `from sandbox_runtime import ...` | Test imports — resolved via `modal-infra`'s `pyproject.toml` which lists `sandbox_runtime` as known-first-party |

**All of these are intentional runtime references.** None import from the stale local `src/sandbox_runtime/` directory. They resolve either:
- Via Modal's image symlink (`/app/sandbox_runtime → /app/agent_coordinator_sandbox_runtime`) at runtime
- Via the installable `agent-coordinator-sandbox-runtime` wheel (for tests)

### Step 3: Clear stale `__pycache__/` bytecode

```bash
# The pycache goes with the rm -rf, so this is automatic.
# But verify no pycache remains:
ls packages/sandbox-runtime/src/sandbox_runtime/__pycache__/
# Should report: "No such file or directory"
```

### Step 4: Run the test suite

```bash
cd packages/sandbox-runtime && uv run pytest
cd packages/modal-infra && uv run pytest
```

Both should pass without changes — nothing depends on the stale directory.

### Step 5: Commit

```bash
git add -A
git commit -m "chore: remove stale sandbox_runtime/ namespace (dual-namespace cleanup)"
```

## Why Not Remove Modal-Infra's `sandbox_runtime` Imports?

The `modal-infra` package uses `import sandbox_runtime` at **runtime** because:

1. Modal's image build (`base.py`) copies the **active** `agent_coordinator_sandbox_runtime/` directory to `/app/agent_coordinator_sandbox_runtime` in the container.
2. It then creates a symlink at `/app/sandbox_runtime → /app/agent_coordinator_sandbox_runtime`.
3. Python code inside the container imports `sandbox_runtime` — the symlink resolves it.

If you wanted to remove all traces of the `sandbox_runtime` name, you would need to:

1. Rename all imports in `modal-infra/` from `sandbox_runtime` → `agent_coordinator_sandbox_runtime`
2. Update `modal-infra/pyproject.toml` `known-first-party`
3. Update `modal-infra/src/images/base.py` to remove the symlink creation
4. Update `modal-infra/src/sandbox/manager.py` string references like `"sandbox_runtime.entrypoint"`
5. Re-deploy Modal images

**That is a separate, higher-risk cleanup** — it changes the runtime image and requires Modal re-deploy. This plan covers only deleting the stale local copy.

## Summary

| Action | Command |
|--------|---------|
| Delete stale dir | `rm -rf packages/sandbox-runtime/src/sandbox_runtime/` |
| Verify no refs left | `grep -rn "from sandbox_runtime" packages/ --include="*.py"` |
| Verify no `import sandbox_runtime` left in sandbox-runtime | `grep -rn "import sandbox_runtime" packages/sandbox-runtime/ --include="*.py"` |
| Run sandbox-runtime tests | `cd packages/sandbox-runtime && uv run pytest` |
| Run modal-infra tests | `cd packages/modal-infra && uv run pytest` |

**Risk level**: LOW. The stale directory is not referenced by any import, test, or build script. The deletion is purely cosmetic/cognitive-cleanup.
