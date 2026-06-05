# 2026 duplicate-callback-retry — `_callback_with_retry` duplicated in scheduler

**Parent**: [`../gaps-and-issues.md#2026-duplicate-callback-retry--_callback_with_retry-duplicated-in-scheduler`](../gaps-and-issues.md#2026-duplicate-callback-retry--_callback_with_retry-duplicated-in-scheduler)

## Background

Two scheduler modules — `image_builder.py` and `environment_validator.py` — each define
their own `_callback_with_retry()` function. Both do the same thing: POST a JSON payload
to a callback URL with HMAC auth and exponential backoff retries.

The duplication exists because:
1. `image_builder.py` was written first with a private `_callback_with_retry`.
2. `environment_validator.py` was written later (modelled on image_builder's pattern) and
   duplicated the function rather than importing it — partly because the two use different
   secrets (`INTERNAL_CALLBACK_SECRET` vs `MODAL_API_SECRET`) and the retriever function
   sources its own secret internally.

The two functions have diverged slightly in log event names (`callback.success` vs
`validation_callback.success`, `callback.retry` vs `validation_callback.retry`), which
makes operational monitoring harder — an operator needs two dashboard panels instead of
one.

A third caller — `image_builder.py`'s `_report_build_result` (which also POSTs callbacks
to the control plane) — does the HTTP call inline rather than reusing the retry wrapper.
This is a **third** code path that should also converge on the shared helper.

## Current state

### `image_builder.py` (lines 63–119)

```python
async def _callback_with_retry(
    url: str,
    payload: dict,
    secret: str | None = None,
) -> bool:
    """
    POST a JSON payload to the callback URL with HMAC auth and retries.

    Args:
        url: The callback URL to POST to
        payload: JSON body to send
        secret: INTERNAL_CALLBACK_SECRET for auth. If None, reads from env.

    Returns:
        True if the callback succeeded, False if all retries failed
    """
    if secret is None:
        secret = _outbound_secret()
    for attempt in range(CALLBACK_MAX_RETRIES):
        try:
            token = generate_internal_token(secret)
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                    },
                )
                response.raise_for_status()
                log.info(
                    "callback.success",
                    url=url,
                    attempt=attempt + 1,
                    status=response.status_code,
                )
                return True
        except Exception as e:
            delay = CALLBACK_BACKOFF_BASE ** (attempt + 1)
            log.warn(
                "callback.retry",
                url=url,
                attempt=attempt + 1,
                max_retries=CALLBACK_MAX_RETRIES,
                delay_s=delay,
                error=str(e),
            )
            if attempt < CALLBACK_MAX_RETRIES - 1:
                await asyncio.sleep(delay)

    log.error(
        "callback.failed",
        url=url,
        max_retries=CALLBACK_MAX_RETRIES,
    )
    return False
```

### `environment_validator.py` (lines 90–142)

```python
async def _callback_with_retry(
    url: str,
    payload: dict,
    secret: str | None = None,
) -> bool:
    """
    POST a JSON payload to the callback URL with HMAC auth and retries.

    Args:
        url: The callback URL to POST to
        payload: JSON body to send
        secret: MODAL_API_SECRET for auth. If None, reads from env.

    Returns:
        True if the callback succeeded, False if all retries failed
    """
    if secret is None:
        secret = _callback_secret()
    for attempt in range(CALLBACK_MAX_RETRIES):
        try:
            token = generate_internal_token(secret)
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                    },
                )
                response.raise_for_status()
                log.info(
                    "validation_callback.success",    # <-- DIFFERENT log event
                    url=url,
                    attempt=attempt + 1,
                    status=response.status_code,
                )
                return True
        except Exception as e:
            delay = CALLBACK_BACKOFF_BASE ** (attempt + 1)
            log.warn(
                "validation_callback.retry",          # <-- DIFFERENT log event
                url=url,
                attempt=attempt + 1,
                max_retries=CALLBACK_MAX_RETRIES,
                delay_s=delay,
                error=str(e),
            )
            if attempt < CALLBACK_MAX_RETRIES - 1:
                await asyncio.sleep(delay)

    log.error("validation_callback.failed", url=url, max_retries=CALLBACK_MAX_RETRIES)
    return False
```

### `image_builder.py` `_report_build_result` (inline HTTP, not using retry)

The third call site is in `image_builder.py` itself — `_report_build_result` constructs
its own `httpx.AsyncClient` POST, with its own retry logic. It should use the shared
helper instead.

## Differences between the two copies

| Aspect | `image_builder.py` | `environment_validator.py` |
|--------|-------------------|---------------------------|
| Default secret | `INTERNAL_CALLBACK_SECRET` (via `_outbound_secret()`) | `MODAL_API_SECRET` (via `_callback_secret()`) |
| Log events | `callback.success`, `callback.retry`, `callback.failed` | `validation_callback.success`, `validation_callback.retry`, `validation_callback.failed` |
| Function name | `_callback_with_retry` | `_callback_with_retry` (identical) |
| Caller signature | `callback_with_retry(url, payload)` or `callback_with_retry(url, payload, secret)` | `callback_with_retry(url, payload)` or `callback_with_retry(url, payload, secret)` |
| Retry constants | `CALLBACK_MAX_RETRIES = 3`, `CALLBACK_BACKOFF_BASE = 2` | `CALLBACK_MAX_RETRIES = 3`, `CALLBACK_BACKOFF_BASE = 2` (identical, separately defined) |
| HTTP client | `httpx.AsyncClient(timeout=30.0)` | `httpx.AsyncClient(timeout=30.0)` (identical) |
| Auth token | `generate_internal_token(secret)` | `generate_internal_token(secret)` (identical) |

**Everything is identical except the default secret source and the log event names.**

## Fix

Extract the shared logic into a new module `packages/modal-infra/src/scheduler/callback.py`
that exports a single `post_with_retry` function. Both callers import and use it, passing
their secret explicitly. The secret resolvers (`_outbound_secret`, `_callback_secret`) stay
in their original modules — they are domain-specific (knowing which environment variable
name to read). The retry loop, HTTP call, and logging move to the shared module.

### Step 1 — Create `packages/modal-infra/src/scheduler/callback.py`

New module with the extracted helper:

```python
"""Shared callback retry logic for scheduler modules.

This module provides a single `post_with_retry()` function that POSTs a JSON
payload to a callback URL with HMAC auth and exponential-backoff retries.

Callers pass the secret explicitly — they decide which secret to use
(e.g., INTERNAL_CALLBACK_SECRET vs MODAL_API_SECRET). The shared module is
secret-agnostic.

Usage:
    from .callback import post_with_retry

    secret = _outbound_secret()  # or _callback_secret()
    success = await post_with_retry(url, payload, secret,
                                    log_prefix="image_builder")
"""

import asyncio

import httpx

from ..auth import generate_internal_token
from ..log_config import get_logger

log = get_logger("scheduler.callback")

# Retry config for callbacks
CALLBACK_MAX_RETRIES = 3
CALLBACK_BACKOFF_BASE = 2  # seconds: 2, 4, 8


async def post_with_retry(
    url: str,
    payload: dict,
    secret: str,
    log_prefix: str = "callback",
) -> bool:
    """
    POST a JSON payload to the callback URL with HMAC auth and retries.

    Args:
        url: The callback URL to POST to.
        payload: JSON body to send.
        secret: HMAC signing secret for auth (required — no default).
        log_prefix: Prefix for log event names (e.g. "image_builder"
                    emits "image_builder.success"). Defaults to "callback".

    Returns:
        True if the callback succeeded, False if all retries failed.
    """
    for attempt in range(CALLBACK_MAX_RETRIES):
        try:
            token = generate_internal_token(secret)
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                    },
                )
                response.raise_for_status()
                log.info(
                    f"{log_prefix}.success",
                    url=url,
                    attempt=attempt + 1,
                    status=response.status_code,
                )
                return True
        except Exception as e:
            delay = CALLBACK_BACKOFF_BASE ** (attempt + 1)
            log.warn(
                f"{log_prefix}.retry",
                url=url,
                attempt=attempt + 1,
                max_retries=CALLBACK_MAX_RETRIES,
                delay_s=delay,
                error=str(e),
            )
            if attempt < CALLBACK_MAX_RETRIES - 1:
                await asyncio.sleep(delay)

    log.error(
        f"{log_prefix}.failed",
        url=url,
        max_retries=CALLBACK_MAX_RETRIES,
    )
    return False
```

**Design decisions:**
- **`secret` is a required parameter** — no default. Each caller must explicitly
  resolve its own secret. This makes the secret source visible at the call site
  and eliminates the hidden-secret divergence that led to the duplication.
- **`log_prefix` parameter** — callers pass a prefix like `"image_builder"` or
  `"env_validator"`. This replaces the diverged log event names with uniform
  `{prefix}.success` / `{prefix}.retry` / `{prefix}.failed` which are still
  distinguishable in log aggregation but consistently structured.
- **No `asyncio` import needed** — only `asyncio.sleep` is used; just import `asyncio`.
- **Constants moved from both files** — `CALLBACK_MAX_RETRIES` and `CALLBACK_BACKOFF_BASE`
  are defined once in `callback.py` and removed from both callers.

### Step 2 — Update `image_builder.py`

**Changes:**

1. Remove the duplicated `_callback_with_retry` function (lines 63–119).
2. Remove the local `CALLBACK_MAX_RETRIES` / `CALLBACK_BACKOFF_BASE` constants (lines 45–46).
3. Remove the `import asyncio` if it's no longer used (keep if used elsewhere).
4. Update the import: add `from .callback import post_with_retry`.
5. Update callers of `_callback_with_retry` to call `post_with_retry(...)` instead.
6. Update `_report_build_result` to use `post_with_retry` instead of inline HTTP.

**Diff** (conceptual):

```diff
 # file: image_builder.py
-import asyncio
 import json
 import os
 import subprocess
 import time

-import httpx
 import modal

 from ..app import (
     app,
     function_image,
     github_app_secrets,
     internal_api_secret,
     validate_control_plane_url,
 )
-from ..auth import generate_internal_token
 from ..log_config import get_logger
+from .callback import post_with_retry

 log = get_logger("image_builder")

-# Retry config for callbacks
-CALLBACK_MAX_RETRIES = 3
-CALLBACK_BACKOFF_BASE = 2  # seconds: 2, 4, 8

 class BuildError(Exception):
     """Raised when a build sandbox fails."""
     pass

 def _outbound_secret() -> str:
     """Get INTERNAL_CALLBACK_SECRET for authenticating outbound calls to the control plane."""
     secret = os.environ.get("INTERNAL_CALLBACK_SECRET")
     if not secret:
         raise RuntimeError("INTERNAL_CALLBACK_SECRET not configured")
     return secret

-async def _callback_with_retry(
-    url: str,
-    payload: dict,
-    secret: str | None = None,
-) -> bool:
-    # ... (63–119, removed entirely)
```

**Update callers** — there are two call sites in `image_builder.py`:

```python
# Before (wherever _callback_with_retry(url, payload) was called):
success = await _callback_with_retry(url, payload)

# After:
secret = _outbound_secret()
success = await post_with_retry(url, payload, secret, log_prefix="image_builder")
```

For `_report_build_result`, replace the inline HTTP call:

```python
# Before — inline httpx.AsyncClient POST with manual retry
async def _report_build_result(result: BuildResult, callback_url: str, request_id: ...):
    # ... constructs payload ...
    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.post(
            callback_url,
            json=payload,
            headers={"Authorization": f"Bearer {token}", ...},
        )
        ...

# After — reuse post_with_retry
async def _report_build_result(result: BuildResult, callback_url: str, request_id: ...):
    # ... constructs payload ...
    secret = _outbound_secret()
    success = await post_with_retry(callback_url, payload, secret, log_prefix="image_builder")
```

### Step 3 — Update `environment_validator.py`

**Changes:**

1. Remove the duplicated `_callback_with_retry` function (lines 90–142).
2. Remove the local `CALLBACK_MAX_RETRIES` / `CALLBACK_BACKOFF_BASE` constants (lines 45–46).
3. Remove `import asyncio` and `import httpx` if no longer used (but `_stream_validation_report`
   may still need other imports — keep what's needed).
4. Update the import: add `from .callback import post_with_retry`.
5. Update callers to use `post_with_retry` with explicit `_callback_secret()`.

**Diff** (conceptual):

```diff
 # file: environment_validator.py
-import asyncio
 import json
 import os
 import time

-import httpx

 from ..app import (
     app,
     function_image,
     github_app_secrets,
     internal_api_secret,
     validate_control_plane_url,
 )
-from ..auth import generate_internal_token
 from ..log_config import get_logger
 from .image_builder import _stream_build_logs
+from .callback import post_with_retry

 log = get_logger("environment_validator")

-# Retry config for callbacks (mirrors image_builder).
-CALLBACK_MAX_RETRIES = 3
-CALLBACK_BACKOFF_BASE = 2  # seconds: 2, 4, 8

 VALIDATION_TIMEOUT_SECONDS = 1800  # 30 minutes

 class ValidationError(Exception):
     """Raised when a validation sandbox fails to complete."""
     pass

 def _callback_secret() -> str:
     """Get MODAL_API_SECRET for signing the validation callback."""
     ...

-async def _callback_with_retry(
-    url: str,
-    payload: dict,
-    secret: str | None = None,
-) -> bool:
-    # ... (90–142, removed entirely)
```

**Update callers** — there is one call site in `environment_validator.py`:

```python
# Before:
success = await _callback_with_retry(url, payload)

# After:
secret = _callback_secret()
success = await post_with_retry(url, payload, secret, log_prefix="env_validator")
```

### Step 4 — Update `scheduler/__init__.py`

No changes needed. The existing re-export `from . import environment_validator, image_builder`
continues to work. The new `callback` module is imported as a dependency of those two modules
and doesn't need to be re-exported from the package init.

## Verification

### 1. Unit test — shared module works

Add a test in `packages/modal-infra/tests/test_callback.py`:

```python
"""Tests for scheduler/callback.py — shared callback retry logic."""

from unittest.mock import AsyncMock, patch

import pytest
import httpx

from src.scheduler.callback import post_with_retry


class TestPostWithRetry:
    """post_with_retry() should POST with HMAC auth and retry on failure."""

    async def test_success(self):
        """Returns True on HTTP 200."""
        with patch("httpx.AsyncClient") as mock_client:
            mock_instance = AsyncMock()
            mock_instance.post.return_value.__aenter__.return_value.status_code = 200
            mock_client.return_value.__aenter__.return_value = mock_instance

            result = await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="test-secret",
                log_prefix="test",
            )

        assert result is True

    async def test_failure_then_success(self):
        """Retries on error and succeeds on second attempt."""
        with patch("httpx.AsyncClient") as mock_client:
            mock_instance = AsyncMock()
            mock_instance.post.side_effect = [
                httpx.HTTPError("first fail"),
                AsyncMock(status_code=200),
            ]
            mock_client.return_value.__aenter__.return_value = mock_instance

            result = await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="test-secret",
                log_prefix="test",
            )

        assert result is True
        assert mock_instance.post.call_count == 2

    async def test_all_failures(self):
        """Returns False after all retries exhausted."""
        with patch("httpx.AsyncClient") as mock_client:
            mock_instance = AsyncMock()
            mock_instance.post.side_effect = httpx.HTTPError("always fails")
            mock_client.return_value.__aenter__.return_value = mock_instance

            result = await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="test-secret",
                log_prefix="test",
            )

        assert result is False
```

### 2. Import check — both modules load

```bash
cd packages/modal-infra
python -c "from src.scheduler.image_builder import _outbound_secret, post_with_retry; print('OK')"
python -c "from src.scheduler.environment_validator import _callback_secret, post_with_retry; print('OK')"
```

Both should print `OK`.

### 3. Log event consistency

Before the fix, log event names differ between the two modules. After the fix,
both emit events structured as `image_builder.success`, `image_builder.retry`,
`image_builder.failed` and `env_validator.success`, `env_validator.retry`,
`env_validator.failed`. Verify by inspecting the callback paths:

```bash
cd packages/modal-infra
grep -rn "log_prefix=" src/scheduler/
```

Expected output:
```
src/scheduler/callback.py:    log_prefix: str = "callback",
src/scheduler/image_builder.py:  success = await post_with_retry(url, payload, secret, log_prefix="image_builder")
src/scheduler/environment_validator.py:  success = await post_with_retry(url, payload, secret, log_prefix="env_validator")
```

### 4. No remaining references to deleted functions

```bash
cd packages/modal-infra
grep -rn "_callback_with_retry" src/scheduler/
```

Expected output: no matches. Both original definitions and all references are removed.

### 5. No stale imports

```bash
cd packages/modal-infra
grep -rn "from ..auth import generate_internal_token" src/scheduler/image_builder.py src/scheduler/environment_validator.py
```

Expected output: no matches — `generate_internal_token` is only imported in `callback.py`.

## Scope

| Item | Value |
|------|-------|
| Files created | 1 (`packages/modal-infra/src/scheduler/callback.py`, ~65 lines) |
| Files changed | 2 (`image_builder.py`, `environment_validator.py`) |
| Lines removed | ~55 (`_callback_with_retry` definitions + constants + stale imports in both files) |
| Lines added | ~65 (shared module) + ~6 (2 import lines + 4 caller updates) |
| Net diff | ~+70 / ~-55 = ~+15 lines net (slight growth, but eliminated 2/3 of the duplicate paths) |
| Risk | **Low** — the extracted logic is identical; only the log event names change (from `callback.*` / `validation_callback.*` to `{prefix}.*`) |
| Test impact | New `test_callback.py` with 3 basic tests recommended |
| Doc impact | None |
