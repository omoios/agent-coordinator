# Duplicate GitHub Token Generation

**Parent**: [#2026 duplicate-git-token]

**Severity**: Medium — four independent replicas of the same `GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY` + `GITHUB_APP_INSTALLATION_ID` → `generate_installation_token()` pattern. Not a security risk (same env sources), but a maintenance hazard: any change to env-var names, error handling, or token-lifetime logic must be applied in four places or the system silently diverges.

---

## All four locations

| # | File | Lines | Function name | Returns on failure |
|---|---|---|---|---|
| 1 | `packages/modal-infra/src/functions.py` | 73–88 | *(inline)* | `None` (falls through, token stays `None`) |
| 2 | `packages/modal-infra/src/web_api.py` | 59–100 | `_resolve_clone_token()` | `None` — also has `SCM_PROVIDER`/`GITLAB_ACCESS_TOKEN`/`GITHUB_CLONE_TOKEN` branching |
| 3 | `packages/modal-infra/src/scheduler/image_builder.py` | 122–139 | `_generate_clone_token()` | `""` (empty string) |
| 4 | `packages/modal-infra/src/scheduler/environment_validator.py` | 70–87 | `_generate_clone_token()` | `""` (empty string) |

---

## Location 1: `functions.py` lines 73–88 (inline)

```python
# Generate GitHub App token for git operations (sync, push)
github_app_token = None
try:
    app_id = os.environ.get("GITHUB_APP_ID")
    private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
    installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")

    if app_id and private_key and installation_id:
        github_app_token = generate_installation_token(
            app_id=app_id,
            private_key=private_key,
            installation_id=installation_id,
        )
except Exception as e:
    # Log but don't fail - public repos can work without token
    print(f"Warning: Failed to generate GitHub App token: {e}")
```

**Notable**: Not extracted to a helper at all — inline in `create_sandbox()`. Uses bare `print()` instead of structured logging.

---

## Location 2: `web_api.py` lines 59–100 (`_resolve_clone_token`)

```python
def _resolve_clone_token() -> str | None:
    from .auth import generate_installation_token
    scm_provider = os.environ.get("SCM_PROVIDER", "github")

    if scm_provider == "gitlab":
        token = os.environ.get("GITLAB_ACCESS_TOKEN")
        if not token:
            log.warn("gitlab.token_missing")
        return token

    hardcoded = os.environ.get("GITHUB_CLONE_TOKEN")
    if hardcoded:
        log.info("github.clone_token.hardcoded")
        return hardcoded

    try:
        app_id = os.environ.get("GITHUB_APP_ID")
        private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
        installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")
        if app_id and private_key and installation_id:
            return generate_installation_token(
                app_id=app_id, private_key=private_key, installation_id=installation_id,
            )
    except Exception as e:
        log.warn("github.token_error", exc=e)
    return None
```

**Notable**: The richest variant. Has `SCM_PROVIDER` branching (GitLab PAT support) and a `GITHUB_CLONE_TOKEN` hardcoded-PAT bypass path. Returns `None`.

---

## Location 3: `image_builder.py` lines 122–139 (`_generate_clone_token`)

```python
def _generate_clone_token() -> str:
    """Generate a GitHub App install token for git operations. Returns empty string on failure."""
    from ..auth import generate_installation_token
    try:
        app_id = os.environ.get("GITHUB_APP_ID")
        private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
        installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")
        if app_id and private_key and installation_id:
            return generate_installation_token(
                app_id=app_id, private_key=private_key, installation_id=installation_id,
            )
    except Exception as e:
        log.warn("github.token_error", error=str(e))
    return ""
```

---

## Location 4: `environment_validator.py` lines 70–87 (`_generate_clone_token`)

```python
def _generate_clone_token() -> str:
    """Generate a GitHub App install token for git operations. Returns "" on failure."""
    from ..auth import generate_installation_token
    try:
        app_id = os.environ.get("GITHUB_APP_ID")
        private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
        installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")
        if app_id and private_key and installation_id:
            return generate_installation_token(
                app_id=app_id, private_key=private_key, installation_id=installation_id,
            )
    except Exception as e:
        log.warn("github.token_error", error=str(e))
    return ""
```

**Notable**: Byte-for-byte identical to Location 3 (copy-paste).

---

## Shared contract for extracted helper

The core extraction is the **GitHub App token generation** only. The `SCM_PROVIDER`/`GITLAB_ACCESS_TOKEN`/`GITHUB_CLONE_TOKEN` bypass path in `web_api.py` is a policy layer that should remain in `web_api.py` and *call the helper* as its fallback.

The existing `generate_installation_token()` in `sandbox_runtime/auth/github_app.py` is a **low-level token generator** (takes explicit args). What's duplicated is the **env-var-reading wrapper** around it. The extracted helper should live at:

**Target**: `packages/modal-infra/src/auth/github_token.py` (new module)

### Module contract

```python
"""Shared helper for reading GitHub App credentials from env and generating a clone token."""

import os
import logging
from ..auth import generate_installation_token  # the low-level lib

log = logging.getLogger(__name__)

def generate_clone_token_from_env() -> str | None:
    """Read GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY / GITHUB_APP_INSTALLATION_ID
    from environment and return a short-lived GitHub App installation token.

    Returns:
        The token string on success.
        None if any credential env var is missing (caller should skip auth).
        Raises/logs on crypto failure.
    """
    try:
        app_id = os.environ.get("GITHUB_APP_ID")
        private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
        installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")
        if not app_id or not private_key or not installation_id:
            return None
        return generate_installation_token(
            app_id=app_id,
            private_key=private_key,
            installation_id=installation_id,
        )
    except Exception as e:
        log.warning("Failed to generate GitHub App token: %s", e)
        return None
```

Return type: `str | None` (not `""`). `None` means "no token available / failed" — callers check `if token:` or `token or ""` inline. This is the strictest superset of the existing contracts.

---

## Migration plan

### Phase 1 — Create the shared helper

1. Create `packages/modal-infra/src/auth/github_token.py` with `generate_clone_token_from_env()` as specified above.
2. Write unit tests in `packages/modal-infra/tests/test_github_token.py`:
   - Happy path: all three env vars set → returns a token string
   - Missing env var (one missing) → returns `None`
   - `generate_installation_token` raises → returns `None`, logged
   - Token returned from the helper can be passed as `clone_token` to sandbox manager

### Phase 2 — Replace each duplicate

| Location | Current code | Replacement |
|---|---|---|
| `functions.py:73-88` | Inline token gen + `print()` | `from ..auth.github_token import generate_clone_token_from_env` then `github_app_token = generate_clone_token_from_env()` |
| `web_api.py:_resolve_clone_token()` | `try: app_id=... private_key=...` block (lines 86-98) | Replace the try/except block with `from ..auth.github_token import generate_clone_token_from_env` → `result = generate_clone_token_from_env()` — this is the fallback after `GITHUB_CLONE_TOKEN` hardcoded check fails and `SCM_PROVIDER != "gitlab"` |
| `image_builder.py:_generate_clone_token()` (lines 122-139) | Whole function | `from ..auth.github_token import generate_clone_token_from_env` → `generate_clone_token_from_env() or ""` (preserves `""` return for image_builder callers) |
| `environment_validator.py:_generate_clone_token()` (lines 70-87) | Whole function | Same as image_builder — `generate_clone_token_from_env() or ""` |

### Phase 3 — Clean up

1. Remove the four duplicated blocks after each replacement.
2. Verify no dangling imports from `..auth import generate_installation_token` are left in the four files (the low-level import can still be used if needed, but the env-var-reading wrapper should be gone).
3. Update any test mocks: tests currently patch `sandbox_runtime.auth.github_app.generate_installation_token` directly (e.g. `test_scheduler.py` lines 256, 316, 369). These should continue working as the helper delegates to the same function. Optionally add tests that patch the new `github_token` module.

---

## Test verification

Before merge, confirm:
- `pytest tests/test_github_token.py` passes (new unit tests)
- `pytest tests/test_scheduler.py` passes (existing mocks remain valid)
- `pytest tests/test_sandbox_env_vars.py` passes (clone_token flows)

---

## What stays behind

The `SCM_PROVIDER` / `GITLAB_ACCESS_TOKEN` / `GITHUB_CLONE_TOKEN` branching in `_resolve_clone_token()` (`web_api.py:59-84`) is **not** extracted — it's a policy layer specific to the HTTP API endpoint. The extracted helper becomes its **fallback path** (replacing lines 86-98). Rationale: GitLab PAT and hardcoded-GitHub-PAT bypass are `web_api.py`'s concern (only the HTTP endpoint needs those), not a general sandbox concern.
