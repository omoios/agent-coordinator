# Dead Code: `functions.py` — Three Unused `@app.function` Definitions

**Parent gap**: `2026 modal-functions-dead`  
**File**: `packages/modal-infra/src/functions.py` (162 lines)

---

## Summary

`functions.py` defines three Modal functions decorated with `@app.function()`. One (`health_check`) has a single caller in `cli.py`. The other two (`create_sandbox`, `warm_sandbox`) have **zero callers** anywhere — they are dead code.

Looking at how `__init__.py` registers the module:

```python
from . import functions, web_api
```

The module is imported so that Modal discovers the `@app.function` decorators. The decorators register the functions with Modal's deployment system. But since nobody calls `functions.create_sandbox.remote()` or `functions.warm_sandbox.remote()`, they create **zombie Modal endpoints** — they're deployed and consume a function slot, but serve no traffic.

Meanwhile `web_api.py` (817 lines, already in production) implements the **actual** HTTP endpoints by calling `SandboxManager` directly (not via `functions.py`). The comment in `web_api.py` line 7–8 says:

```python
# These endpoints call the underlying Python logic directly rather than
# using .remote() to avoid nested Modal function calls.
```

---

## Dead Function 1: `create_sandbox` (lines 34–120)

**Signature**:

```python
@app.function(image=function_image, secrets=[github_app_secrets])
async def create_sandbox(
    session_id: str, repo_owner: str, repo_name: str, ...  # 11 params
) -> dict:
```

**Implementation**: Creates `SessionConfig` + `SandboxConfig` inline, calls `manager.create_sandbox(config)`, returns a thin response dict with 6 fields.

**`:param` | `functions.py` | `web_api.py` `api_create_sandbox` |** |---|---|---| | Sandbox ID | `sandbox_id` from handle | `handle.sandbox_id`, also `handle.modal_object_id` | | Status | 4 fields | 8 fields (`modal_object_id`, `ttyd_url`, `tunnel_urls`) | | Clone token | Generates GitHub App token inline | Uses `_resolve_clone_token()` (supports GitLab PAT + GitHub PAT fallback) | | Error handling | Exceptions propagate as-is | Wrapped in `log.error("api.error", ...)` + `{"success": False}` | | Auth | None (no HMAC check) | `require_auth(authorization)` | | URL validation | None | `require_valid_control_plane_url(control_plane_url)` | | User env vars | Not supported | `user_env_vars` passed to `SandboxConfig` | | Code server | Not supported | `code_server_enabled` and settings | | Snapshot restore | `snapshot_id` field only | Full `repo_image_id`/`repo_image_sha` support |

The `functions.py` version is a **stripped-down subset** of `api_create_sandbox`. It's missing auth, URL validation, user env vars, code-server config, and Modal object ID support.

---

## Dead Function 2: `warm_sandbox` (lines 123–152)

**Signature**:

```python
@app.function(image=function_image)
async def warm_sandbox(
    repo_owner: str, repo_name: str, control_plane_url: str = "",
) -> dict:
```

**Implementation**: Calls `manager.warm_sandbox(...)`, returns `{sandbox_id, status}`.

**`:param` | `functions.py` | `web_api.py` `api_warm_sandbox` |** |---|---|---| | Auth | None | `require_auth(authorization)` | | URL validation | None | `require_valid_control_plane_url()` | | Error handling | Raw exception | Wrapped in `log.error` + `{"success": False}` | | Logging | None | `log.info("modal.http_request", ...)` with timing/trace |

Same decoder-ring problem: missing auth, validation, error handling, logging. Identical underlying `manager.warm_sandbox()` call, but the wrapper is inferior.

---

## Function 3: `health_check` (lines 155–162) — Single Caller

**Signature**:

```python
@app.function(image=function_image)
def health_check() -> dict:
```

**Caller**: `src/cli.py` line 9–11:

```python
@app.local_entrypoint()
def check_health():
    from .functions import health_check
    result = health_check.remote()
    print(f"Health: {result}")
```

This is a local development utility (`modal run src/cli.py::check_health`). Modal also has `web_api.py` `api_health()` (lines 312–316) which is the **production** health endpoint. The `functions.health_check` is redundant — the `api_health` endpoint returns `{"success": True, "data": {"status": "healthy", "service": "open-inspect-modal"}}` vs `functions.health_check` returns `{"status": "healthy", "service": "open-inspect-modal"}` (no `success` envelope).

---

## Cleanup Options

### Option A: Delete `functions.py` entirely (recommended)

Delete the file and remove the import from `__init__.py`.

**Verdict**: Cleanest outcome.

**Files to change**:
- Delete `packages/modal-infra/src/functions.py`
- `packages/modal-infra/src/__init__.py` — remove line `from . import functions` and remove `"functions"` from `__all__`
- `packages/modal-infra/src/cli.py` — replace `functions.health_check.remote()` with a direct call to `api_health.remote()` from `web_api`:

  ```python
  """CLI utilities for Open-Inspect Modal functions."""
  from .app import app

  @app.local_entrypoint()
  def check_health():
      """Check service health."""
      from .web_api import api_health

      result = api_health.remote()
      print(f"Health: {result}")
  ```

- `packages/modal-infra/DEVIATIONS.md` — check if `functions.py` is mentioned
- `packages/modal-infra/README.md` — check if `functions.py` is referenced

**Verification**:
1. `modal run src/cli.py::check_health` still works
2. `modal deploy deploy.py` completes
3. Modal WebSocket endpoints (`api_create_sandbox`, `api_warm_sandbox`, etc.) are unaffected — they're in `web_api.py`
4. No import errors when Modal loads `web_api` functions

---

### Option B: Keep `health_check`, delete `create_sandbox` and `warm_sandbox`

Delete `create_sandbox()` and `warm_sandbox()` from `functions.py`, keep `health_check()` and update `cli.py` or not.

**Verdict**: Less clean — the file is reduced to a 6-line function. At that point Option A is better.

---

### Option C: Do nothing but document as dead

Add a docstring and `# DEPRECATED — unused` comments.

**Verdict**: Preferable only if the functions are planned to replace `web_api.py` in a future refactor. Given `web_api.py` already supports auth, URL validation, user env vars, Modal object IDs, and is in production, there's no path where `functions.py` versions supersede it.

---

## Recommendation

**Option A** — delete entirely. The level of effort is ~5 minutes with zero risk:

1. The `create_sandbox` and `warm_sandbox` functions have no callers — confirmed by grep.
2. The `health_check` function's sole caller (`cli.py`) can trivially switch to `web_api.api_health`.
3. The real HTTP endpoints live in `web_api.py` and are already in production.
4. `functions.py`'s `@app.function` decorators register zombie Modal function slots that are deployed but never invoked, wasting deployment bandwidth and confusing future readers.
