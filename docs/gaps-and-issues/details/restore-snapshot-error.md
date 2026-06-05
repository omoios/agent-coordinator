# 2026 restore-snapshot-error — `_inject_fallback_secrets` in restore path not wrapped in try/except

**Parent**: [`../gaps-and-issues.md#2026-restore-snapshot-error--_inject_fallback_secrets-in-restore-path-not-wrapped-in-tryexcept`](../gaps-and-issues.md#2026-restore-snapshot-error--_inject_fallback_secrets-in-restore-path-not-wrapped-in-tryexcept)

## Background

`SandboxManager` has a static method `_inject_fallback_secrets()` that injects shared
provider API keys (e.g., `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) from Modal secrets as a
fallback when the tenant hasn't provided their own key. It iterates
`PROVIDER_FALLBACK_KEYS`, reads `os.environ` for each missing key, and logs a warning
when a shared fallback is used.

This is a best-effort operation. While `os.environ` lookups are safe by themselves, an
exception can still occur if:
- The logging framework (`log.warn`) encounters a runtime issue in the hosted Modal
  context (e.g., serialization failure in a structured log field).
- The operation is refactored in the future to access something outside `os.environ`
  (e.g., a remote secret store) that can fail transiently.
- A correlated failure in the caller module corrupts the `PROVIDER_FALLBACK_KEYS`
  global or `os.environ` access.

The **`create_sandbox`** caller wraps the call in try/except with a log-and-continue
pattern. The **`restore_from_snapshot`** caller does not — so any exception from this
best-effort helper crashes the entire restore flow, preventing a session from resuming.

## Current state

### `create_sandbox` (lines 387–390) — correct, wrapped

```python
        # Inject shared provider keys as fallback only when tenant hasn't set them.
        # This runs AFTER user_env_vars (tenant keys) and system vars are merged,
        # so tenant-owned keys always win.
        try:
            self._inject_fallback_secrets(env_vars)
        except Exception:
            log.warn("secrets.fallback_failed", detail="Fallback injection failed; continuing without shared secrets")
```

### `restore_from_snapshot` (line 861) — buggy, unwrapped

```python
        # Inject shared provider keys as fallback only when tenant hasn't set them.
        # Same logic as create_sandbox — tenant keys from user_env_vars win.
        self._inject_fallback_secrets(env_vars)
```

### What `_inject_fallback_secrets` looks like (lines 157–180)

```python
    @staticmethod
    def _inject_fallback_secrets(env_vars: dict[str, str]) -> None:
        """Inject shared provider API keys as fallback when tenant hasn't set them.

        Tenant-owned provider keys are provided via user_env_vars (from D1)
        and already populate env_vars at this point. For any key that is still
        missing, we check os.environ (which reads from Modal secrets bound to
        the calling function — llm-secrets in web_api.py). If found, we inject
        it and log that a shared fallback was used so operators can audit which
        tenants are relying on the platform default rather than their own key.

        This is opt-in: tenant-set keys always win. The shared secret
        (llm-secrets) is never passed to Sandbox.create() directly;
        it's only available via os.environ on the caller side.
        """
        for key in PROVIDER_FALLBACK_KEYS:
            if key not in env_vars:
                value = os.environ.get(key)
                if value:
                    env_vars[key] = value
                    log.warn(
                        "secrets.fallback_used",
                        key=key,
                        detail=f"Tenant did not provide {key}; injected shared fallback",
                    )
```

### Which `create_sandbox` call site wraps (same file, line 387–390)

The `create_sandbox` method calls the same `_inject_fallback_secrets(env_vars)` at the
equivalent point in its env-var build (after `_inject_vcs_env_vars`, before the image
selection block). The wrapping was added intentionally to make the fallback best-effort.
`restore_from_snapshot` was written later (likely copy-pasta from `create_sandbox`) and
the try/except was dropped.

## Fix

Add the same try/except wrapper around `_inject_fallback_secrets(env_vars)` in
`restore_from_snapshot` that already exists in `create_sandbox`. This prevents a
transient failure in the fallback injection from crashing a snapshot restore
operation — a user-visible failure that blocks session resume.

### File: `packages/modal-infra/src/sandbox/manager.py`

**Location**: `restore_from_snapshot` method, within the `SandboxManager` class, line 861.

**Current** (line 861):

```python
        self._inject_fallback_secrets(env_vars)
```

**Change**: Wrap in try/except matching the `create_sandbox` pattern. Keep the same
comment structure for consistency, and use the identical log event name so operations
dashboards cover both code paths:

```python
        # Inject shared provider keys as fallback only when tenant hasn't set them.
        # Same logic as create_sandbox — tenant keys from user_env_vars win.
        try:
            self._inject_fallback_secrets(env_vars)
        except Exception:
            log.warn("secrets.fallback_failed", detail="Fallback injection failed; continuing without shared secrets")
```

**Before-and-after diff** (context: lines 857–862):

```diff
         self._inject_vcs_env_vars(env_vars, clone_token)

         # Inject shared provider keys as fallback only when tenant hasn't set them.
         # Same logic as create_sandbox — tenant keys from user_env_vars win.
+        try:
         self._inject_fallback_secrets(env_vars)
+        except Exception:
+            log.warn("secrets.fallback_failed", detail="Fallback injection failed; continuing without shared secrets")

         code_server_password: str | None = None
```

## Why this and not a more elaborate fix?

| Alternative | Rejected because |
|-------------|------------------|
| Raise an error to the caller | _inject_fallback_secrets is explicitly best-effort; failing the entire restore because fallback keys are unavailable is wrong |
| Refactor into a shared wrapper method | Only two call sites; extracting a `_inject_fallback_secrets_safe()` method adds an indirect jump for no behavioral gain |
| Make `_inject_fallback_secrets` handle its own exceptions internally | The function is `@staticmethod` and isolated — it doesn't have a reference to `log` via `self`. Adding exception handling inside would require injecting the logger as a parameter or making it module-level, which is a larger change than wrapping at the call site |

The `create_sandbox` pattern has been running in production without issue. Using the
identical approach guarantees:
- Same failure-mode behavior (log + continue, no retry).
- Same log event name (`secrets.fallback_failed`) for operational monitoring —
  one dashboard panel covers both paths.
- No behavioral divergence between the two code paths.
- Minimal diff — 3 lines added (try/except wrapping), 0 lines removed.

## Verification

### 1. Code review — manual diff

Verify the wrapped call in `restore_from_snapshot` matches the pattern in `create_sandbox`:

```bash
cd packages/modal-infra
grep -n -A3 "self._inject_fallback_secrets" src/sandbox/manager.py
```

Expected output — two blocks, both wrapped in try/except:

```
387-        try:
388:            self._inject_fallback_secrets(env_vars)
389-        except Exception:
390-            log.warn("secrets.fallback_failed", ...)

861-        try:
862:            self._inject_fallback_secrets(env_vars)
863-        except Exception:
864-            log.warn("secrets.fallback_failed", ...)
```

### 2. Unit test — restore path handles fallback failure

Add a test to `packages/modal-infra/tests/test_manager.py` (or an existing test
class for `restore_from_snapshot`):

```python
async def test_restore_from_snapshot_fallback_failure(self):
    """restore_from_snapshot should not crash if _inject_fallback_secrets raises."""
    # Arrange
    with (
        patch.object(SandboxManager, '_inject_fallback_secrets',
                     side_effect=RuntimeError("secrets unavailable")),
        patch.object(SandboxManager, '_build_sandbox_env_vars',
                     return_value=mock_env_vars),
        patch('src.sandbox.manager.modal.Image.from_id'),
        patch('src.sandbox.manager.modal.Sandbox.create',
              return_value=AsyncMock()),
    ):
        # Act — should not raise
        result = await self.manager.restore_from_snapshot(
            snapshot_image_id="img-abc123",
            session_config=mock_session_config,
            sandbox_id="test-sb-001",
        )
        # Assert — returns a valid SandboxHandle
        assert result is not None
```

### 3. Manual log check on restore

Trigger a snapshot restore (e.g., via the control plane `api_restore_sandbox` endpoint).
If the Modal `llm-secrets` binding is missing or misconfigured for the restore route,
the log should show `secrets.fallback_failed` (a warning) rather than an unhandled
500 error.

### 4. Regression — create path still logs identically

The `create_sandbox` path already emits `secrets.fallback_failed` on failure. After
the fix, both paths emit the **same event name**, so alerting rules and dashboard
panels don't need changes.

## Scope

| Item | Value |
|------|-------|
| Files to change | 1 (`packages/modal-infra/src/sandbox/manager.py`) |
| Lines to change | 1 line of code → 5 lines (3 added, 2 context, 0 removed) |
| Risk | **None** — pure safety net; existing behavior untouched |
| Test impact | New test recommended but not required for correctness |
| Doc impact | None |
