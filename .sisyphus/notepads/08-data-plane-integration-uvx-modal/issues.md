
## 2026-04-29: Integration Test Results

### Deployment: WORKS
- `uv run --project packages/modal-infra modal deploy packages/modal-infra/deploy.py` succeeds
- `uvx --from modal modal deploy ...` FAILS because it creates isolated env without sandbox_runtime
- Must use `uv run --project` to resolve local sibling package dependency

### Sandbox Creation: FAILS — base_image path mismatch
- `src/images/base.py` copies runtime to `/app/sandbox_runtime` (short name)
- `sandbox_runtime/entrypoint.py` references `/app/agent_coordinator_sandbox_runtime/...` (long name)
- Fix: change `remote_path="/app/sandbox_runtime"` to `remote_path="/app/agent_coordinator_sandbox_runtime"` in base.py line 174

### test_create_sandbox.py: Cannot run via `modal run`
- Uses `sys.path.insert(0, ...)` which doesn't work in Modal's remote container
- `src/` is mounted as PythonPackage, not a filesystem directory
- HTTP API testing (curl) is the correct integration test approach

### Health Endpoint: WORKS
- Cold start ~5s from idle
- Returns `{"success":true,"data":{"status":"healthy","service":"open-inspect-modal"}}`
