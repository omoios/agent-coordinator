# Vendoring Deviations Ledger: modal-infra

## Source Information

- **Source Repository**: ~/Code/background-agents-reference/ (`ColeMurray/background-agents`)
- **Source Commit**: 6a4fdc7a5af3b8b497344e7e09f73510d01ffc84
- **Vendoring Date**: 2026-04-28
- **Last reconciled**: 2026-05-31
- **Target Location**: packages/modal-infra/
- **Version**: `0.1.0` (unchanged from upstream)

## Files Vendored

Actual vendored `src/` tree (verified 2026-05-31):

```
src/
  __init__.py
  app.py
  cli.py
  functions.py
  gen_token.py        # ADDED — not in upstream (see Additions)
  log_config.py
  web_api.py
  auth/
    __init__.py       # auth is a single module; upstream has no github_app.py / internal.py
  images/
    __init__.py
    base.py
  sandbox/
    __init__.py
    manager.py
  scheduler/
    __init__.py
    callback.py  environment_validator.py   # image_builder.py REMOVED 2026-06-12 (dead repo-image stack)
gen_token.py          # ADDED top-level module — not in upstream (see Additions)
tests/
  __init__.py  conftest.py
  test_build_sandbox.py  test_code_server.py  test_image_builder_v2.py
  test_sandbox_env_vars.py  test_ttyd.py  test_tunnel_ports.py   # test_scheduler.py REMOVED 2026-06-12
  test_sandbox_http_and_errors.py   # ADDED — not in upstream
```

> Correction: an earlier version of this ledger listed `src/auth/github_app.py`
> and `src/auth/internal.py` (neither exists — `auth/` is a single `__init__.py`)
> and omitted the `src/scheduler/` directory, the two `gen_token.py` modules, and
> the added test. This section now matches the tree on disk.

## Adaptations Made

### Package Identifiers (pyproject.toml)

| Original | Adapted | Rationale |
|----------|---------|-----------|
| `open-inspect-modal` | `agent-coordinator-modal` | Align with target project name |
| sibling dep `open-inspect-sandbox-runtime` | `agent-coordinator-sandbox-runtime` | Align with target project name |
| `[tool.uv.sources]` path | `../sandbox-runtime` | Resolve vendored sibling (T9, now complete) |

### Dependency change (functional)

- **Added dev dependency** `pytest-httpx>=0.34.0` — required by the new
  `tests/test_sandbox_http_and_errors.py` error-path suite.

## Functional Changes vs Upstream

This is **not** a rename-only vendoring. The following source files differ
beyond identifiers (verified by rename-normalized diff, 2026-05-31):

| File | Change |
|------|--------|
| `src/web_api.py` | `api_snapshot_sandbox` now accepts a **`modal_object_id`** request field (Modal's internal sandbox ID) distinct from the caller's `sandbox_id`; new `400` when both are missing; `get_sandbox_by_id` called with it (`web_api.py:347-360`). New endpoint request contract. |
| `src/sandbox/manager.py` | `get_sandbox_by_id(sandbox_id, modal_object_id=None)` — uses `modal_object_id or sandbox_id` for the `modal.Sandbox.from_id()` lookup while keeping the internal id for logging; `SandboxHandle` gains a `modal_object_id` field (`manager.py:67,313`). |
| `src/images/base.py` | **OpenCode pinned** to `1.14.35` (upstream `"latest"`) — `npm install -g opencode-ai@{OPENCODE_VERSION}`; newer OpenCode releases broke SSE streaming in the bridge. `CACHE_BUSTER` bumped `v47-opencode-refresh` → `v81-pin-opencode-1.14.35-reasoning-reconcile` plus related image-layer adjustments. Deployment-affecting. |
| `src/sandbox/manager.py` + `src/web_api.py` | **Whole-stack tracing**: `SandboxConfig` gains a `trace_id` field; `create_sandbox` sets `env_vars["TRACE_ID"]` from it; `api_create_sandbox` passes the `x-trace-id` header (already sent by the control plane) into the config. The sandbox runtime reads `TRACE_ID` and re-emits it on the bridge WS handshake — see `packages/sandbox-runtime` DEVIATIONS. |

### Additions

| File | What it is |
|------|------------|
| `src/gen_token.py` | New `@app.function` `get_token()` printing an HMAC bearer token via the existing `auth` module. Registered on the main app **via `src/__init__.py`** (which `deploy.py` imports) — so it IS deployed; `deploy.py` just doesn't name it directly. |
| `gen_token.py` (top-level) | A **separate, standalone** Modal app (`modal.App("gen-token")`) that inlines HMAC signing and exposes a `local_entrypoint` — independent code, not a copy of `src/gen_token.py`. |
| `tests/test_sandbox_http_and_errors.py` | ~625-line error-path suite for `SandboxManager` (Modal SDK errors, retries, tunnel/DNS failures). Reason `pytest-httpx` was added. |

### Unchanged (verified byte-identical after rename normalization)

`__init__.py`, `app.py`, `cli.py`, `functions.py`, `log_config.py`,
`auth/__init__.py` (HMAC auth + GitHub-App token issuance), `images/__init__.py`,
`sandbox/__init__.py`, and all pre-existing tests. Web endpoints `api_create_sandbox`,
`api_restore_sandbox`, `api_health` are unchanged (only `api_snapshot_sandbox` changed).
**Removed 2026-06-12 (deviation from upstream):** the repo-image stack — `scheduler/image_builder.py`,
`tests/test_scheduler.py`, and the `api_build_repo_image`/`api_delete_provider_image` web endpoints
(`_stream_build_logs` was preserved into `scheduler/callback.py`). The env-profile composite path
(`api_validate_environment` → `agent_runtime_layer`) is the sole pre-built-image mechanism.

## Known Issue: rename is incomplete

Unlike `sandbox-runtime`, the `open-inspect` → `agent-coordinator` rename was
**only applied to `pyproject.toml`**, not the source. Residual upstream
identifiers still ship in vendored `src/` (verified 2026-05-31):

- `src/app.py:24` — `modal.App("open-inspect")` (the live Modal app name)
- `src/web_api.py:300` & `src/functions.py:162` — `"service": "open-inspect-modal"` in `api_health`
- `src/sandbox/manager.py:282` — snapshot registry tag `open-inspect-snapshot:{id}`
- `src/app.py:77,101` — `open-inspect-control-plane-*` example hostnames

These are cosmetic except `app.py:24` (the deployed Modal app name) and the
snapshot registry tag, which are operationally load-bearing — renaming them
later changes the deployed app/registry identity, so leave them unless doing a
coordinated redeploy.

## Verification

- [x] Package name + sibling dep updated in pyproject.toml
- [x] `pytest-httpx` dev dependency present
- [x] File manifest matches disk
- [x] Functional changes (`modal_object_id`, OpenCode pin) documented
- [x] Additions (`gen_token.py` ×2, error-path test) documented
- [ ] Source-level `open-inspect` → `agent-coordinator` rename (intentionally
      deferred — see *Known Issue*; requires coordinated redeploy)

## Notes

Versions are `0.1.0` on both sides. The substantive deviations are the
`modal_object_id` snapshot-lookup change, the pinned OpenCode version (a
correctness fix for SSE streaming), and the added token-generation helpers and
error-path tests. The `modal_object_id` and OpenCode-pin changes are paired with
the `sandbox-runtime` bridge changes — keep all three packages' deviations in
sync (see root `CLAUDE.md`).
