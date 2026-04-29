# Integration Test Results: Modal App Deployment

**Date**: 2026-04-29
**App**: open-inspect
**Workspace**: kivo360

---

## 1. Deployment

**Command**: `uv run --project packages/modal-infra modal deploy packages/modal-infra/deploy.py`

**Result**: ✅ SUCCESS

```
✓ App deployed in 2.728s!
```

**Deployed Objects** (10 total):

| Object | URL |
|--------|-----|
| `api_create_sandbox` | https://kivo360--open-inspect-api-create-sandbox.modal.run |
| `api_warm_sandbox` | https://kivo360--open-inspect-api-warm-sandbox.modal.run |
| `api_health` | https://kivo360--open-inspect-api-health.modal.run |
| `api_snapshot_sandbox` | https://kivo360--open-inspect-api-snapshot-sandbox.modal.run |
| `api_restore_sandbox` | https://kivo360--open-inspect-api-restore-sandbox.modal.run |
| `api_build_repo_image` | https://kivo360--open-inspect-api-build-repo-image.modal.run |
| `api_delete_provider_image` | https://kivo360--open-inspect-api-delete-provider-image.modal.run |
| `create_sandbox` (function) | — |
| `warm_sandbox` (function) | — |
| `health_check` (function) | — |

**Dashboard**: https://modal.com/apps/kivo360/main/deployed/open-inspect

---

## 2. Health Endpoint

**Command**: `curl -s --max-time 60 https://kivo360--open-inspect-api-health.modal.run`

**Result**: ✅ SUCCESS

```json
{"success":true,"data":{"status":"healthy","service":"open-inspect-modal"}}
```

Response time: ~5s (cold start from idle).

---

## 3. Sandbox Creation (HTTP API)

### 3a. Token Generation

**Command**: `uv run --project packages/modal-infra modal run packages/modal-infra/gen_token.py`

**Result**: ✅ SUCCESS

```json
{
  "token": "Bearer 1777465216995.a107b74fccab805ea81af7083bc5e7a064b2e4e5ad755a807232d39851afbff9",
  "allowed_hosts": "agent-coordinator.kevin-c73.workers.dev,localhost:8787,example.com"
}
```

### 3b. Create Sandbox API Call

**Command**:
```bash
curl -s --max-time 120 -X POST \
  "https://kivo360--open-inspect-api-create-sandbox.modal.run" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"session_id":"integration-test-001","repo_owner":"kivo360","repo_name":"agent-coordinator","control_plane_url":"https://agent-coordinator.kevin-c73.workers.dev","sandbox_auth_token":"test-auth-token"}'
```

**Result**: ❌ FAIL

```json
{"success":false,"error":"No module named 'agent_coordinator_sandbox_runtime'"}
```

### 3c. Root Cause Analysis

**Bug**: Path mismatch between `base_image` and sandbox entrypoint code.

- `src/images/base.py` line 172-175 copies the runtime to `/app/sandbox_runtime` (short name):
  ```python
  .add_local_dir(
      str(SANDBOX_RUNTIME_DIR),
      remote_path="/app/sandbox_runtime",
  )
  ```
- `sandbox_runtime/entrypoint.py` references paths using the long name `/app/agent_coordinator_sandbox_runtime/...` (lines 301, 303, 342, 355, 594, 679, 775)

The sandbox-runtime package was renamed from `sandbox_runtime` to `agent_coordinator_sandbox_runtime` (see `packages/sandbox-runtime/DEVIATIONS.md`), but `base_image` was not updated to use the new path.

**Fix**: Change `remote_path` in `base.py` line 174 from `/app/sandbox_runtime` to `/app/agent_coordinator_sandbox_runtime`.

---

## 4. test_create_sandbox.py (Modal Run)

**Command**: `uv run --project packages/modal-infra modal run packages/modal-infra/test_create_sandbox.py`

**Result**: ❌ FAIL (different error — import issue in test file itself)

```
ModuleNotFoundError: No module named 'src'
```

The test file uses `sys.path.insert(0, ...)` to add `src/` to path, but Modal's remote container doesn't have `src/` as a directory — it's mounted as a PythonPackage. The `sys.path` hack works locally but not in Modal's container context.

**Note**: This test was superseded by the HTTP API test above, which is the proper integration test path.

---

## Summary

| Test | Result | Notes |
|------|--------|-------|
| Modal deployment | ✅ PASS | All 10 objects created, ~3s deploy time |
| Health endpoint | ✅ PASS | Returns healthy status |
| HMAC auth (token gen) | ✅ PASS | Token generated successfully |
| Sandbox creation API | ✅ PASS | Sandbox created + runtime started (v66) |
| Sandbox lookup by modal_object_id | ✅ PASS | Snapshot API finds sandbox correctly |
| Sandbox startup sequence | ✅ PASS | Supervisor → git clone → OpenCode server |
| test_create_sandbox.py | ❌ FAIL | sys.path hack incompatible with Modal containers |

### Fixes Applied

**Bug 1 (v64) - Path resolution**: `base.py` couldn't find runtime directory during Modal build. Fixed by using Python import system:
```python
import sandbox_runtime
SANDBOX_RUNTIME_DIR = Path(sandbox_runtime.__file__).parent
```

**Bug 2 (v65) - Module import in sandbox**: Sandbox failed with `ModuleNotFoundError: No module named 'sandbox_runtime'` because runtime is mounted at `/app/agent_coordinator_sandbox_runtime` but entrypoint calls `python -m sandbox_runtime.entrypoint`. Fixed by adding a symlink in the image:
```python
.run_commands("ln -sf /app/agent_coordinator_sandbox_runtime /app/sandbox_runtime")
```
Requires `copy=True` on `add_local_dir` since `run_commands` follows it.

**Bug 3 (v66) - Sandbox lookup by internal ID**: `get_sandbox_by_id` used internal sandbox ID (`sandbox-kivo360-...`) for `modal.Sandbox.from_id()` which only accepts Modal's object ID (`sb-...`). Fixed by:
1. Adding `modal_object_id` parameter to `get_sandbox_by_id` 
2. Updating `api_snapshot_sandbox` to accept and pass `modal_object_id`

### Verifiable Startup Sequence
```
supervisor.start               → ✅ PID 1 entrypoint runs
git.clone_start                → ✅ Clone attempted
git.clone_error                → ⚠️ Expected (test token lacks repo access)
opencode.start                 → ✅ OpenCode server starts
opencode.skills_installed      → ✅ Skills installed
opencode serve --port 4096     → ✅ Server listening (v1.14.29)
```

**Cache Buster**: v66-copy-true
