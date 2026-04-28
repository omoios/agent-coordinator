# Sandbox Runtime Vendoring - DEVIATIONS.md

## Source
- **Reference Repository**: `~/Code/background-agents-reference/`
- **Source Path**: `packages/sandbox-runtime/`
- **Vendored Date**: 2026-04-28
- **Task**: T9 - Vendor sandbox runtime package and complete rename adaptation

## Namespace Adaptation

### Module Rename
The following namespace changes were applied during vendoring:

| Original | Renamed |
|----------|---------|
| `sandbox_runtime` | `agent_coordinator_sandbox_runtime` |

### Package Metadata Changes

| Field | Original | Adapted |
|-------|----------|---------|
| `name` | `open-inspect-sandbox-runtime` | `agent-coordinator-sandbox-runtime` |
| `description` | Provider-agnostic sandbox runtime for Open-Inspect coding agent | Provider-agnostic sandbox runtime for agent-coordinator multi-agent system |
| `packages` | `src/sandbox_runtime` | `src/agent_coordinator_sandbox_runtime` |
| `known-first-party` | `sandbox_runtime` | `agent_coordinator_sandbox_runtime` |

## Files Modified

All Python import statements updated:
- `from sandbox_runtime.X` → `from agent_coordinator_sandbox_runtime.X`
- `import sandbox_runtime` → `import agent_coordinator_sandbox_runtime`

Test file mocks updated:
- Mock paths like `"sandbox_runtime.bridge..."` → `"agent_coordinator_sandbox_runtime.bridge..."`

TypeScript/JavaScript references updated:
- `/app/sandbox_runtime/...` → `/app/agent_coordinator_sandbox_runtime/...`

## Bridge Protocol Semantics

**PRESERVED** - No changes to:
- WebSocket/SSE communication protocol
- Message envelope format
- Event types and schemas
- Authentication flows
- Git identity handling
- MCP server configuration
- Task lifecycle management

## Structural Integrity

The following directory structure was preserved:
```
packages/sandbox-runtime/
├── pyproject.toml          # Updated metadata
├── src/
│   └── agent_coordinator_sandbox_runtime/  # Renamed from sandbox_runtime
│       ├── __init__.py
│       ├── auth/
│       ├── bin/
│       ├── bridge.py
│       ├── constants.py
│       ├── entrypoint.py
│       ├── log_config.py
│       ├── plugins/
│       ├── skills/
│       ├── tools/
│       ├── ttyd_proxy/
│       └── types.py
└── tests/
    └── (all test files with updated imports)
```

## Verification

Post-vendoring checks:
- [x] All `from sandbox_runtime` imports replaced
- [x] All `import sandbox_runtime` statements replaced
- [x] Package name updated in pyproject.toml
- [x] ruff isort config updated
- [x] hatch build target updated
- [x] Zero remaining references to old namespace

## Notes

This is a straight vendoring with namespace adaptation only. No functional changes were made to the runtime behavior, bridge protocol, or supervisor logic. The package remains compatible with the Modal infrastructure defined in `packages/modal-infra/`.
