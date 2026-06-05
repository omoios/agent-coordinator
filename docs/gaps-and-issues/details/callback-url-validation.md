# Callback URL Validation Gap in `api_build_repo_image`

**Parent issue**: `2026 callback-url-validation`  
**File**: `packages/modal-infra/src/web_api.py`  
**Gap type**: Missing server-side SSRF protection  
**Risk**: **High** — unvalidated callback URLs can POST build results to arbitrary hosts

---

## The Problem

Four of five endpoints that receive a `control_plane_url` or `callback_url` call `require_valid_control_plane_url()` to gate it against the `ALLOWED_CONTROL_PLANE_HOSTS` allow-list **before** spawning any work:

| Endpoint | Line | Call present? |
|---|---|---|
| `api_create_sandbox` | 157–158 | ✅ `require_valid_control_plane_url(control_plane_url)` |
| `api_warm_sandbox` | 270–271 | ✅ `require_valid_control_plane_url(control_plane_url)` |
| `api_restore_sandbox` | 467–468 | ✅ `require_valid_control_plane_url(control_plane_url)` |
| `api_validate_environment` | 681–682 | ✅ `require_valid_control_plane_url(callback_url)` |
| **`api_build_repo_image`** | **546–630** | **❌ Missing** |

The control plane version of this check existed for `validate_environment` from day one (because the callback posts sensitive build metadata — `provider_image_id`, `base_sha`, `build_id`). `api_build_repo_image` was added later and missed the validation.

### What the async worker does (insufficient)

The downstream `build_repo_image` function in `scheduler/image_builder.py` _does_ validate the callback URL at line 205:

```python
if callback_url and not validate_control_plane_url(callback_url):
    log.error("build.invalid_callback_url", url=callback_url, build_id=build_id)
    return
```

However, this is **insufficient as the sole gate** for two reasons:

1. **The sandbox has already been created** by line 224 before validation runs. An attacker who compromises the control plane or gains Modal API access can make the system burn Modal compute on a build, then silently drop the result. The check is late — the damage (spend) already happened.

2. **The check is fire-and-forget** — it logs and returns, but the HTTP caller already received `200 {"success": true, "data": {"build_id": "...", "status": "building"}}`. The caller thinks the build succeeded when it silently aborted. This creates a confusing state: the control plane sees `status: building` forever.

3. **No error is raised** — the worker just `return`s, so no callback is ever sent, no retry fires, and the build appears to hang. The caller has no path to discover the failure.

### What the async worker callback actually posts

If the URL were malicious, the callback could POST these data to an attacker-controlled server:

```json
{
    "build_id": "…",
    "provider_image_id": "im-abc123",
    "base_sha": "abc123def",
    "build_duration_seconds": 45.2
}
```

And on failure (line 278–285), it constructs a URL by string manipulation (`base_url.rsplit("/", 1)[0] + "/build-failed"`) and POSTs the error. This is a data-exfiltration vector if the URL is not validated.

---

## The Fix

Add a `require_valid_control_plane_url(callback_url)` call at the beginning of `api_build_repo_image`, **before** the `try` block and **before** any Modal work is spawned.

### Current code (lines 570–600)

```python
start_time = time.time()
http_status = 200
outcome = "success"

require_auth(authorization)

try:
    from .scheduler.image_builder import build_repo_image

    repo_owner = request.get("repo_owner")
    repo_name = request.get("repo_name")
    default_branch = request.get("default_branch", "main")
    build_id = request.get("build_id", "")
    callback_url = request.get("callback_url", "")
```

### Required change

Insert after `require_auth(authorization)` (line 574) and before `try:` (line 576):

```python
require_auth(authorization)

# Validate callback_url against allowed hosts to prevent SSRF/misrouting
callback_url = request.get("callback_url", "")
require_valid_control_plane_url(callback_url)

try:
    from .scheduler.image_builder import build_repo_image

    repo_owner = request.get("repo_owner")
    repo_name = request.get("repo_name")
    default_branch = request.get("default_branch", "main")
    build_id = request.get("build_id", "")
    # callback_url already extracted above — do not re-read
```

**Important**: Move the `callback_url = request.get(...)` extraction **out of the `try` block** and before `require_valid_control_plane_url`. The existing `api_validate_environment` (line 681–682) does exactly this — it reads `callback_url` from the request dict, validates it, then enters `try`.

### Complete modified function (key section only)

```python
async def api_build_repo_image(
    request: dict,
    authorization: str | None = Header(None),
    x_trace_id: str | None = Header(None),
    x_request_id: str | None = Header(None),
) -> dict:
    start_time = time.time()
    http_status = 200
    outcome = "success"

    require_auth(authorization)

    # VALIDATE — read before try, gate immediately
    callback_url = request.get("callback_url", "")
    require_valid_control_plane_url(callback_url)

    try:
        from .scheduler.image_builder import build_repo_image

        repo_owner = request.get("repo_owner")
        repo_name = request.get("repo_name")
        default_branch = request.get("default_branch", "main")
        build_id = request.get("build_id", "")
        # callback_url was already extracted above
```

---

## Verification

| Check | Manual command |
|---|---|
| Endpoint rejects bad callback | POST with `callback_url: "http://evil.com/hook"` → **400** `Invalid control_plane_url` |
| Endpoint accepts valid callback | POST with valid host in `ALLOWED_CONTROL_PLANE_HOSTS` → **200** (same as before) |
| Endpoint accepts empty callback | POST with `callback_url: ""` → **200** (empty is treated as optional per `validate_control_plane_url`) |

---

## Related files

| File | Role |
|---|---|
| `packages/modal-infra/src/web_api.py` | **Primary** — add the validation call |
| `packages/modal-infra/src/app.py` | `validate_control_plane_url()` — the validation function (unchanged) |
| `packages/modal-infra/src/scheduler/image_builder.py` | Async worker — keep the existing check as a defense-in-depth layer |

---

## Implementation steps

1. Move `callback_url = request.get("callback_url", "")` before the `try` block (line 583 → before line 576).
2. Add `require_valid_control_plane_url(callback_url)` immediately after `require_auth(authorization)`.
3. Remove the duplicate `callback_url` extraction inside the `try` block (it's already in scope).
4. Run existing tests: `cd packages/modal-infra && uv run pytest tests/`.
5. Manual smoke: `modal run src/cli.py --cmd test-callback-validation <args>` (if CLI exists) or deploy + curl.
