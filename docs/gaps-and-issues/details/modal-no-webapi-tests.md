# Zero Tests for `web_api.py` Endpoints

**Parent issue**: `2026 modal-no-webapi-tests`  
**File**: `packages/modal-infra/src/web_api.py` (817 lines)  
**Gap type**: Missing test infrastructure  
**Risk**: **High** — zero coverage on 8 endpoints with authentication, parameter validation, error handling, and logging

---

## The Gap

`packages/modal-infra/src/web_api.py` contains 8 HTTP endpoints (817 lines total) with **zero dedicated tests**. No existing test file in `tests/` imports from `web_api` or exercises any of the 8 functions. The existing test suite (13 files, ~2k+ lines) covers `SandboxManager`, `sandbox.py`, `image_builder.py` helper functions, and environment validation, but intentionally avoids the `@fastapi_endpoint`-decorated `web_api` functions.

### The 8 endpoints

| # | Endpoint | Lines | Auth | URL validation | Key dependencies |
|---|---|---|---|---|---|
| 1 | `api_health` | 312–316 | None | N/A | None |
| 2 | `api_create_sandbox` | 125–237 | ✅ HMAC | ✅ | `SandboxManager`, `SessionConfig`, `github-token` |
| 3 | `api_warm_sandbox` | 244–309 | ✅ HMAC | ✅ | `SandboxManager` |
| 4 | `api_snapshot_sandbox` | 321–415 | ✅ HMAC | N/A | `SandboxManager.get_sandbox_by_id`, `take_snapshot` |
| 5 | `api_restore_sandbox` | 420–539 | ✅ HMAC | ✅ | `SandboxManager.restore_from_snapshot` |
| 6 | `api_build_repo_image` | 546–630 | ✅ HMAC | ❌ | `build_repo_image.spawn` (Modal async) |
| 7 | `api_validate_environment` | 638–746 | ✅ HMAC | ✅ | `validate_environment.spawn` (Modal async) |
| 8 | `api_delete_provider_image` | 754–817 | ✅ HMAC | N/A | None (best-effort log) |

### Common concerns across all endpoints

Every endpoint shares the same structural issues for testing:

1. **`@app.function(...)` + `@fastapi_endpoint(...)` decorators** — these are Modal SDK decorators that wire the function into Modal's container runtime. They are impossible to import or call directly outside a Modal container (`modal run`) without patching.

2. **`require_auth(authorization)`** — the HMAC verification function `verify_internal_token` reads `MODAL_API_SECRET` from the environment. Tests need a secret to pass.

3. **`require_valid_control_plane_url(url)`** — reads `ALLOWED_CONTROL_PLANE_HOSTS` from `os.environ`. Tests need to seed this.

4. **Logging `finally` blocks** — every endpoint has the same pattern (log http_method, http_path, http_status, duration_ms, outcome) which calls `time.time()`. The logging itself is side-effect-only, but the `finally` block runs even on exception.

5. **`HTTPException` re-raise** — endpoints catch `HTTPException` and re-raise (so FastAPI returns the right status), but catch all other `Exception` and return `{"success": False, "error": str(e)}` with status 200 (yes, the HTTP status code from the endpoint response dict is 200, but the returned JSON signals failure — FastAPI's `fastapi_endpoint` wraps this).

6. **Sliding import in `try` block** — most endpoints do `from .sandbox.manager import SandboxManager` **inside** the `try`, so monkeypatching the import target works.

---

## Test infrastructure needed

### A. Test fixture file: `tests/test_web_api.py`

A single new file (~400-500 lines) with the following structure.

### B. Shared patching patterns

The endpoints cannot be called directly. They must be **patched at the module level** before import. The cleanest approach: a conftest or test-file-level fixture that replaces the Modal decorators with no-ops.

#### B1. Modal decorator no-op

```python
# tests/conftest.py addition (or web_api conftest)

@pytest.fixture(autouse=True)
def patch_modal_decorators(monkeypatch):
    """Replace Modal @app.function and @fastapi_endpoint with no-ops."""
    # modal.app.function returns a decorator that just registers the function
    # fastapi_endpoint returns a decorator that wraps with FastAPI routing
    # For unit tests, we just want the raw function back.

    # Option A: patch at the import site
    import src.web_api as web_api_module

    # The module uses these correctly; we can't easily undo decorators on
    # already-decorated functions. Better approach: test via function references
    # by importing and calling the inner logic, OR...
```

**Recommended approach**: Do **not** try to call the decorated functions at all. Instead, **extract the core logic into package-private helpers** and test those. However, since the current code is 817 lines and the request is to test the existing code (not refactor it), the pragmatic approach is:

**Recommended approach for MVP**: Create a `_make_fake_web_api_module()` pattern that patches `modal.app.function`, `modal.fastapi_endpoint`, and `os.environ` **before** the module is imported, then exercises each function by calling it directly (it will be undecorated since the decorators are no-ops).

```python
# tests/test_web_api.py

from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

import pytest


@pytest.fixture(autouse=True)
def env(monkeypatch):
    """Seed environment variables needed by web_api."""
    monkeypatch.setenv("MODAL_API_SECRET", "test-secret-123")
    monkeypatch.setenv("INTERNAL_CALLBACK_SECRET", "test-callback-456")
    monkeypatch.setenv("ALLOWED_CONTROL_PLANE_HOSTS", "localhost:8789,test.workers.dev")


@pytest.fixture(autouse=True)
def patch_modal(monkeypatch):
    """Replace Modal SDK decorators with pass-throughs so functions are callable."""
    # modal.app.function is a decorator factory. Make it return identity.
    identity_decorator = lambda f: f
    monkeypatch.setattr("modal.App.function", lambda self, **kw: identity_decorator)
    monkeypatch.setattr("modal.fastapi_endpoint", lambda **kw: identity_decorator)
```

### C. Test categories per endpoint

#### C1. `api_health` (simplest — no auth)

```python
class TestApiHealth:
    """GET /api_health — no auth required."""

    def test_returns_healthy(self):
        from src.web_api import api_health
        result = api_health()
        assert result["success"] is True
        assert result["data"]["status"] == "healthy"

    # No error paths — function is pure, no auth, no deps
```

#### C2. Auth-gated endpoints — parameter validation

```python
class TestApiCreateSandbox:
    """POST /api_create_sandbox — parameter validation."""

    def test_requires_valid_auth_token(self):
        from src.web_api import api_create_sandbox
        with pytest.raises(HTTPException, match="Unauthorized"):
            await api_create_sandbox(
                request={"session_id": "test-123", "repo_owner": "acme", "repo_name": "repo"},
                authorization=None,
            )

    def test_requires_control_plane_url(self):
        from src.web_api import api_create_sandbox
        # Patch require_auth to no-op, then test URL validation
        import src.web_api as web_api
        with patch.object(web_api, "require_auth"):
            with pytest.raises(HTTPException, match="Invalid control_plane_url"):
                await api_create_sandbox(
                    request={"session_id": "...", "repo_owner": "acme", "repo_name": "repo",
                             "control_plane_url": "http://evil.com"},
                    authorization="Bearer valid",
                )

    def test_missing_required_fields(self):
        from src.web_api import api_create_sandbox
        import src.web_api as web_api
        with patch.object(web_api, "require_auth"):
            with patch.object(web_api, "require_valid_control_plane_url"):
                with pytest.raises(HTTPException, match="session_id is required"):
                    await api_create_sandbox(
                        request={"repo_owner": "acme", "repo_name": "repo"},
                        authorization="Bearer valid",
                    )
```

#### C3. Sandbox endpoints — patching SandboxManager

```python
@pytest.fixture
def mock_manager():
    """Create a mocked SandboxManager that returns a fake sandbox handle."""
    fake_handle = AsyncMock()
    fake_handle.sandbox_id = "sb-test-123"
    fake_handle.status = MagicMock()
    fake_handle.status.value = "running"
    fake_handle.modal_sandbox = MagicMock()
    return fake_handle


class TestApiWarmSandbox:
    async def test_warm_sandbox_success(self, mock_manager, monkeypatch):
        """Happy path: warm sandbox returns sandbox_id + status."""
        monkeypatch.setattr("src.sandbox.manager.SandboxManager", lambda: mock_manager)
        # Also mock the import — it's inside the try block
        import src.web_api as web_api
        with patch.object(web_api, "require_auth"):
            with patch.object(web_api, "require_valid_control_plane_url"):
                result = await web_api.api_warm_sandbox(
                    request={"repo_owner": "acme", "repo_name": "repo",
                             "control_plane_url": "http://localhost:8789"},
                    authorization="Bearer valid",
                )
                assert result["success"] is True
                assert result["data"]["sandbox_id"] == "sb-test-123"
```

#### C4. Async-spawning endpoints (`api_build_repo_image`, `api_validate_environment`)

These are different: they call `build_repo_image.spawn.aio(...)` and `validate_environment.spawn.aio(...)`. These are Modal `Cls`/`Function` `.spawn` mechanisms. Patching requires mocking at the module level.

```python
class TestApiBuildRepoImage:
    async def test_spawns_build(self, monkeypatch):
        """Happy path: spawns build_repo_image and returns build_id."""
        spawn_mock = AsyncMock()
        monkeypatch.setattr("src.web_api.build_repo_image", MagicMock(spawn=spawn_mock))
        # ^ This won't work because import is inside try block

        # Correct: patch the attribute AFTER import but before it's used
        from src.web_api import api_build_repo_image
        builder = MagicMock()
        builder.spawn.aio = AsyncMock()
        import src.web_api as web_api
        with patch.object(web_api, "require_auth"):
            with patch.object(web_api, "require_valid_control_plane_url"):
                with patch("src.web_api.build_repo_image", builder):
                    result = await api_build_repo_image(
                        request={"repo_owner": "acme", "repo_name": "repo",
                                 "build_id": "build-123", "callback_url": "http://localhost:8789/cb"},
                        authorization="Bearer valid",
                    )
                    assert result["success"] is True
                    assert result["data"]["build_id"] == "build-123"
                    builder.spawn.aio.assert_called_once()
```

#### C5. Error propagation tests

```python
class TestApiErrors:
    """Error handling across all endpoints."""

    async def test_http_exception_is_raised(self):
        """HTTPException should be re-raised, not caught by the except Exception handler."""
        ...

    async def test_unexpected_error_returns_500_shape(self):
        """Generic exceptions should be caught and returned as {'success': False, 'error': ...}."""
        ...

    async def test_logging_finally_block_runs_on_success(self, caplog):
        """The logging finally block should execute with correct metadata."""
        ...
```

---

## Full test matrix

| # | Test case | Endpoint(s) | What it proves | Priority |
|---|---|---|---|---|
| 1 | Health endpoint returns healthy | `api_health` | No regressions | P0 |
| 2 | Missing auth → 401 | All except health | Auth gating works | P0 |
| 3 | Invalid token → 401 | All except health | HMAC verification works | P0 |
| 4 | Auth misconfig → 503 | All except health | `AuthConfigurationError` handled | P0 |
| 5 | Invalid `control_plane_url` → 400 | create, warm, restore, validate | SSRF protection | P0 |
| 6 | Invalid `callback_url` → 400 | build_repo_image | SSRF protection (gap fix) | P0 |
| 7 | Missing required field → 400 | All POST endpoints | Parameter validation | P0 |
| 8 | Happy path: create sandbox | `api_create_sandbox` | Core flow works | P1 |
| 9 | Happy path: warm sandbox | `api_warm_sandbox` | Core flow works | P1 |
| 10 | Happy path: snapshot sandbox | `api_snapshot_sandbox` | Core flow works | P1 |
| 11 | Happy path: restore from snapshot | `api_restore_sandbox` | Core flow works | P1 |
| 12 | Happy path: build repo image | `api_build_repo_image` | Core flow works | P1 |
| 13 | Happy path: validate environment | `api_validate_environment` | Core flow works | P1 |
| 14 | Sad path: unknown sandbox_id → 404 | `api_snapshot_sandbox` | 404 handling | P1 |
| 15 | Sad path: modal SDK error → 500 | All sandbox endpoints | Error wrapping | P1 |
| 16 | Empty required field treated as missing | All POST endpoints | `request.get("", "")` behavior | P2 |
| 17 | Empty `callback_url` allowed (optional field) | build, validate | URL optional semantics | P2 |
| 18 | Request headers propagate to log | All | `x_trace_id`/`x_request_id` logged | P2 |
| 19 | Duration_ms correctly computed | All | Timing instrumentation | P2 |
| 20 | Concurrent requests don't interfere | All | No shared mutable state | P2 |

---

## Implementation plan

### Phase 1 (MVP — 1 PR, ~300 lines of tests)

Add a single `tests/test_web_api.py` with:

1. **Fixture block**: `env(monkeypatch)`, `patch_modal(monkeypatch)`, `fake_builder_spawn`, `fake_validator_spawn`, `fake_manager`.
2. **`TestApiHealth`**: 1 test (happy path).
3. **`TestApiAuth`**: 3 tests (missing auth, invalid token, auth misconfig) — applies to all auth-gated endpoints via parametrize.
4. **`TestApiUrlValidation`**: 2 tests (invalid URL, missing URL) — parametrized across 5 endpoints that accept URLs.
5. **`TestApiCreateSandbox`**: 3 tests (missing session_id, missing repo_owner, happy path with mocked SandboxManager).
6. **`TestApiBuildRepoImage`**: 2 tests (missing build_id, happy path with mocked builder.spawn).
7. **`TestApiValidateEnvironment`**: 2 tests (missing run_id, happy path with mocked validator.spawn).

### Phase 2 (Full coverage — follow-up PR, ~200 more lines)

1. Remaining sad paths and error propagation tests.
2. Logging assertion tests (using `caplog`).
3. Snapshot/restore/snapshot tests with fake sandbox handles.
4. 404 tests for `api_snapshot_sandbox` (unknown sandbox).

### Phase 3 (Integration — follow-up PR)

1. A Modal sandbox-level integration test (deploys app, exercises endpoints via HTTP).
2. This would require Modal credentials in CI, which is a separate infrastructure discussion.

---

## Key dependencies and mocking surface

| Dependency | What to mock | Where to apply patch |
|---|---|---|
| `modal.App.function` | Return identity decorator | Auto-use fixture |
| `modal.fastapi_endpoint` | Return identity decorator | Auto-use fixture |
| `src.web_api.require_auth` | No-op | `patch.object` per test |
| `src.web_api.require_valid_control_plane_url` | No-op (when testing other things) | `patch.object` per test |
| `src.sandbox.manager.SandboxManager` | AsyncMock returning fake handle | `monkeypatch.setattr` per test class |
| `build_repo_image.spawn.aio` | AsyncMock | `patch("src.web_api.build_repo_image", ...)` — must be inside try block |
| `validate_environment.spawn.aio` | AsyncMock | Same as above |
| `_resolve_clone_token` | Return fixed token | `monkeypatch.setattr` per test |
| `log.info` / `log.error` | `caplog` (pytest built-in) | Inline — no setup needed |

---

## Files that will be created/modified

| File | Action | Purpose |
|---|---|---|
| `packages/modal-infra/tests/test_web_api.py` | **Create** | Primary test file |
| `packages/modal-infra/tests/conftest.py` | **Modify** | Add `patch_modal_decorators` fixture and shared env setup |

---

## Verification

```bash
cd packages/modal-infra
uv run pytest tests/test_web_api.py -v --tb=short
# Expected: 10-15 tests, all green
uv run pytest tests/ --tb=short -x
# Expected: all existing tests + new tests, 100% pass
```
