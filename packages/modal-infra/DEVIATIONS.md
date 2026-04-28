# Vendoring Deviations Ledger: modal-infra

## Source Information

- **Source Repository**: ~/Code/background-agents-reference/
- **Source Commit**: 6a4fdc7a5af3b8b497344e7e09f73510d01ffc84
- **Vendoring Date**: 2026-04-28
- **Target Location**: packages/modal-infra/

## Files Vendored

All files copied from reference repository:

```
.env.example
deploy.py
pyproject.toml
README.md
uv.lock
src/
  __init__.py
  app.py
  cli.py
  functions.py
  log_config.py
  web_api.py
  auth/
    __init__.py
    github_app.py
    internal.py
  images/
    __init__.py
    base.py
  sandbox/
    __init__.py
    manager.py
tests/
  __init__.py
  conftest.py
  test_build_sandbox.py
  test_code_server.py
  test_image_builder_v2.py
  test_scheduler.py
  test_sandbox_env_vars.py
  test_ttyd.py
  test_tunnel_ports.py
```

## Adaptations Made

### Package Identifiers

| Original | Adapted | Rationale |
|----------|---------|-----------|
| `open-inspect-modal` | `agent-coordinator-modal` | Align with target project name |
| `open-inspect-sandbox-runtime` | `agent-coordinator-sandbox-runtime` | Align with target project name |
| `open-inspect-*` endpoints | `agent-coordinator-*` endpoints | Consistent naming |

### Dependency Resolution

- **Sibling package**: `sandbox-runtime` is not yet vendored in this project
  - Path reference in `pyproject.toml` updated to `../sandbox-runtime`
  - Will need to be vendored separately (Task T9)
  - Current state: placeholder reference only

### Unchanged

- All source code logic remains identical
- No architectural modifications
- All test files preserved as-is
- uv.lock preserved (will update when sibling package is available)

## Verification

- [x] All source files copied
- [x] Package name updated in pyproject.toml
- [x] README references updated
- [x] DEVIATIONS.md created
- [ ] Sibling package dependency resolved (pending T9)

## Notes

This is a straight vendoring with minimal identifier alignment. The sibling package dependency (`sandbox-runtime`) is expected to be vendored in a subsequent task. Until then, the package cannot be fully installed/used.
