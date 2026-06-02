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

> ⚠️ This vendoring is **not** namespace-only. `bridge.py` is the one source file
> that differs beyond the rename, and the changes touch the wire contract. Any
> change here must be mirrored in `src/do/session-do.ts:processSandboxEvent`
> (see root `CLAUDE.md`).

**PRESERVED** — no changes to:
- Authentication handshake flow (`Authorization: Bearer` + token hash)
- Git identity handling
- MCP server configuration
- Task lifecycle management

**CHANGED** in `bridge.py` (functional, vs upstream `sandbox_runtime/bridge.py`):

| # | Change | Detail |
|---|--------|--------|
| 1 | WebSocket dial-back path | `/sessions/{id}/ws` → **`/api/sessions/{id}/ws`** to match the control-plane Hono router (`bridge.py:213`) |
| 2 | New `file_put` command | Control-plane→sandbox command + `file_put_ack` event (`_handle_file_put`); writes files into the workspace with a `/workspace` traversal jail. New command type **and** new event type. |
| 3 | Streaming delta throttle | `TOKEN_DELTA_THROTTLE_MS = 200` coalesces token-delta emits to ~5/sec |
| 4 | `message.part.delta` handler | New branch splitting OpenCode part deltas into two new wire event types: `token` (assistant text) and `reasoning` (chain-of-thought) |
| 5 | Reasoning final-state reconcile | Final message reconciliation now also emits a `reasoning` part, mirroring the existing `text` reconcile |
| 6 | **Whole-stack tracing** | `AgentBridge.__init__` accepts `trace_id` (from the `TRACE_ID` env injected at spawn), binds it to the bridge logger, and `_connect_and_run` adds an **`X-Trace-ID`** header to the WS handshake. `main()` reads `TRACE_ID` from env. The DO captures it via its case-insensitive `captureCorrelation`. |

Changes 2, 4, and 6 introduce **new event types / new handshake headers** — the
exact categories an earlier version of this file incorrectly listed as preserved.

**Also changed: `entrypoint.py`** — the supervisor reads `TRACE_ID` from env and
binds it to its `get_logger("supervisor", …)` context, so supervisor logs join
the trace too. (No other `entrypoint.py` behavior changed.)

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
- [x] Functional changes documented above (`bridge.py` + `entrypoint.py` differ
      beyond the rename; all other source/test files are byte-identical after
      cancelling the rename — except added trace tests)
- [x] DO-side parity confirmed — `session-do.ts` handles `file_put`/`file_put_ack`,
      `token`, `reasoning`, serves `/api/sessions/:id/ws`, and captures the
      bridge's `X-Trace-ID` (test: `test/tracing.test.ts`)

## Notes

Versions are unchanged (`0.1.0` upstream and vendored). The rename itself is a
clean, complete namespace adaptation. **However, the vendoring is not purely
cosmetic:** `bridge.py` carries six functional changes (see *Bridge Protocol
Semantics*) — `/api`-prefixed routes, the `file_put` command, throttled
`token`/`reasoning` streaming, and the `X-Trace-ID` handshake header — and
`entrypoint.py` binds the `TRACE_ID` env to the supervisor logger, and runs
`write-auth` at the end of `start_opencode()` to rebuild `auth.json` from
environment variables (see `bin/write-auth.js`). `auth`,
`tools`, `plugins`, and `skills` are unchanged. The package remains compatible
with the Modal infrastructure in `packages/modal-infra/`, which injects
`TRACE_ID` into the sandbox env (see that package's DEVIATIONS).


## Model credential path — LiteLLM gateway (T5)

As of T5 the control plane no longer injects raw provider keys (`ANTHROPIC_API_KEY`,
`OPENAI_API_KEY`, …) into the sandbox when the LiteLLM gateway is configured.
Instead `src/do/session-do.ts:doSpawn` mints a short-lived, **run-scoped LiteLLM
virtual key** and injects:

- `OPENAI_BASE_URL` → the LiteLLM gateway (`LITELLM_BASE_URL`)
- `OPENAI_API_KEY`  → the run-scoped virtual key

All raw provider secrets are stripped from `user_env_vars` first
(`stripProviderSecrets`, `src/lib/litellm.ts`), so **no BYOK secret ever reaches
the sandbox**. `bin/write-auth.js` maps `OPENAI_API_KEY` → the OpenCode `openai`
provider as before, so the virtual key is registered automatically; the model
client honours `OPENAI_BASE_URL`. The key is revoked when the sandbox is torn
down or the session is deleted (`revokeModelKey`).

**Deferred follow-up (intentional, option B):** populating the LiteLLM model
route table (`infra/litellm/config.dev.yaml` has only the `dev-mock` route today;
real routes follow `04-secrets-byok-litellm/model-routing-policy.md`) and mapping
session model identifiers (`fireworks-ai/…`, `anthropic/…`) onto those routes so
OpenCode's `openai` provider resolves real models through the gateway. Until then
the plumbing + security invariant are in place and verified against `dev-mock`.