# 2026 deploy-py — `deploy.py` doesn't register all modules

**Parent**: [`../gaps-and-issues.md#2026-deploy-py--deploypy-doesnt-register-all-modules`](../gaps-and-issues.md#2026-deploy-py--deploypy-doesnt-register-all-modules)

## Background

Modal registers functions with an app when their defining module is **imported** at deploy
time. `deploy.py` is the canonical deployment entry point (`modal deploy deploy.py`) — it
imports `src.app` to get the `app` object, but does **not** import every module that
defines an `@app.function(...)`. Any module not reachable via the import chain will have
its functions silently omitted from the deployed app.

## Current state

`packages/modal-infra/deploy.py` — 21 lines, only imports `src.app.app`:

| Line | Code | What it registers |
|------|------|-------------------|
| 18 | `from src.app import app` | Shared resources (`app`, secrets, images, helpers) — **no functions** |

Functions are registered via `packages/modal-infra/src/__init__.py` (7 lines), which
imports the *other* modules that define `@app.function(...)`:

| Lines | Import | Modules registered |
|-------|--------|-------------------|
| 5 | `from . import functions, web_api` | `src/functions.py`, `src/web_api.py` |
| 7 | `from .scheduler import environment_validator, image_builder` | `src/scheduler/environment_validator.py`, `src/scheduler/image_builder.py` |

**Missing**: `src/gen_token.py` is never imported in either file.

## What `gen_token` does

`packages/modal-infra/src/gen_token.py` (12 lines):

```python
from __future__ import annotations

from .app import app, internal_api_secret
from .auth import generate_internal_token, require_secret


@app.function(secrets=[internal_api_secret])
def get_token():
    secret = require_secret()
    token = generate_internal_token(secret)
    print(f"Bearer {token}")
    return f"Bearer {token}"
```

A CLI utility function that:
  - Requires the `internal-api` Modal secret (HMAC shared secret).
  - Calls `generate_internal_token(secret)` to produce a `Bearer <ts>.<HMAC>` token.
  - Prints then returns the token string.

This is not called by the control plane — it is a **developer-facing CLI tool** for
generating auth tokens used when testing Modal endpoints directly with `curl`.

Because `gen_token` is never imported, the `get_token` function **does not exist in the
deployed app**. Running `modal run src/gen_token.py` works independently, but Modal
won't discover it as a function of the `agent-coordinator` app.

## Fix

Import `gen_token` in `deploy.py` so it is part of the import chain when
`modal deploy deploy.py` runs.

### File: `packages/modal-infra/deploy.py`

**Current** (lines 16–21 — the only import site; `functions/web_api/scheduler` are *not* imported here, only in `src/__init__.py`):

```python
# Import modules to register functions with the app
# This makes all web endpoints and functions available
from src.app import app

# Re-export the app for Modal
__all__ = ["app"]
```

**Change**: Add the `gen_token` import to `deploy.py` itself. This is the single
deployment entry point — adding the import here is the most explicit and testable
location, rather than hiding it in `src/__init__.py`.

**New** (add line after `from src.app import app`, before `__all__`):

```python
# Import modules to register functions with the app
# This makes all web endpoints and functions available
from src.app import app

# Import gen_token to register the get_token CLI function
import src.gen_token   # noqa: F401 — import for side effect (app.function registration)

# Re-export the app for Modal
__all__ = ["app"]
```

**Why `import src.gen_token` and not `from src import gen_token`?** Both work. Using
`import src.gen_token` is more explicit — it makes the module object the reference,
which is the standard "import for side effects" pattern in Python. The `# noqa: F401`
silences linters that flag unused imports.

**Alternative (equivalent) — add to `src/__init__.py` instead** (line 5):

```python
from . import functions, gen_token, web_api
```

This is less visible than the `deploy.py` change. Prefer the `deploy.py` approach.

## Verification

### 1. Confirm the function appears in the app

Before fix, run this to confirm `get_token` is missing:

```bash
cd packages/modal-infra
python -c "from src.app import app; print([f for f in app.registered_functions])"
```

`get_token` will be absent from the list.

After fix, run the same command with the import added:

```bash
cd packages/modal-infra
python -c "
import src.gen_token
from src.app import app
print([f for f in app.registered_functions if 'get_token' in f])
"
```

Expected output includes a key like `'open-inspect.get_token'`.

### 2. Dry-run deploy

Modal will re-deploy only changed function definitions:

```bash
cd packages/modal-infra
modal deploy deploy.py
```

Look for a log line confirming `get_token` was registered — something like:
`Registering function 'open-inspect.get_token'`.

### 3. Run `get_token` via Modal

```bash
cd packages/modal-infra
modal run src/gen_token.py
```

Should output `Bearer <timestamp>.<hmac_hex>`.

### 4. Full regression check

Confirm all previously registered functions still deploy:

```bash
cd packages/modal-infra
python -c "
import src.gen_token
import src.app
app = src.app.app
registered = list(app.registered_functions)
expected = ['api_create_sandbox', 'api_warm_sandbox', 'api_snapshot_sandbox',
            'api_restore_sandbox', 'api_health', 'rebuild_images', 'get_token']
for name in expected:
    matches = [f for f in registered if name in f]
    status = 'OK' if matches else 'MISSING'
    print(f'{status}: {name} -> {matches}')
"
```

Every entry should show `OK`.

## Scope

| Item | Value |
|------|-------|
| Files to change | 1 (`packages/modal-infra/deploy.py`) |
| Lines to add | 1 (import statement) + 1 comment |
| Risk | None — pure addition; no existing behavior changes |
| Test impact | None (no tests exercise the deploy path) |
| Doc impact | None |
