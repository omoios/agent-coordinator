# agent-coordinator-sandbox-runtime

Python runtime that executes **inside** every sandbox (Modal, Daytona, local). The sandbox's PID 1 — runs the supervisor loop, bridges the sandbox to the control plane, and integrates OpenCode as the agent loop.

## What it does

The sandbox is an ephemeral compute environment (container) provisioned by the control plane. This package is the code that runs inside it:

- **Supervisor** (`entrypoint.py`) — starts as PID 1. Git-syncs the repo, runs setup/start hooks, launches the OpenCode server, spawns the bridge as a subprocess, monitors both with exponential-backoff restart, and gracefully shuts down on SIGTERM/SIGINT.
- **Bridge** (`bridge.py`) — WebSocket client that connects to the `SessionDO` Durable Object at `/api/sessions/{id}/ws`. Forwards events from OpenCode to the DO (tokens, tool calls, execution results, heartbeats, errors) and relays DO commands back into the sandbox (prompt, stop, snapshot, file_put). Handles reconnection with at-least-once delivery via ACK/resend.
- **OpenCode integration** — configures the OpenCode editor server on port 4096, monitors its SSE stream for agent turns, and extracts token/reasoning deltas. The `bin/` directory contains helpers (`write-auth.js` for credential provisioning).
- **Provider secret map** (`provider_secret_map.json`) — maps model provider names to expected env vars, shared with `write-auth.js` so LiteLLM virtual keys and BYOK secrets land in the right OpenCode provider slot.

## Key files

| File | Role |
|------|------|
| `entrypoint.py` | Supervisor process — lifecycle management, git sync, OpenCode launch, bridge spawn, crash recovery |
| `bridge.py` | WebSocket client — bidirectional event tunnel between OpenCode and the control-plane DO |
| `constants.py` | Ports, timeouts, and other shared constants |
| `types.py` | Pydantic models for git identity, events, and OpenCode parts |
| `log_config.py` | Structured logging (JSON, trace-id aware) |
| `provider_secret_map.py` / `.json` | Provider → env-var mapping for credential injection |
| `bin/write-auth.js` | Rebuilds OpenCode's `auth.json` from env vars at startup |
| `redact.py` | Sanitizes git credentials from stderr output |
| `ttyd_proxy/` | WebSocket proxy for ttyd terminal access |
| `auth/` | OpenCode authentication plugin setup |
| `tools/` | Built-in tool implementations (bash, edit, search, etc.) |
| `plugins/` / `skills/` | OpenCode plugin and skill management |

### Entrypoint → bridge relationship

`entrypoint.py` (`SandboxSupervisor`) is the top-level orchestrator. It:
1. Starts OpenCode, waits for its SSE endpoint to be healthy
2. Spawns `bridge.py` as a subprocess with the session URL, auth token, and optional trace ID
3. Monitors both processes — if the bridge exits fatally (410 Gone, bad token) the supervisor shuts down the sandbox; if it crashes transiently it restarts with exponential backoff

## Namespace rename

This package was vendored from a reference repository where it was named `sandbox_runtime` / `open-inspect-sandbox-runtime`. It was renamed to `agent_coordinator_sandbox_runtime` / `agent-coordinator-sandbox-runtime` throughout the source, tests, and packaging metadata. See `DEVIATIONS.md` for the full change log.

**Important:** `bridge.py` carries six functional changes beyond the rename — `/api`-prefixed WS route, `file_put` command, streaming delta throttle, token/reasoning split events, trace-ID propagation, and `write-auth.js` at supervisor startup. Any further changes to the bridge protocol must be mirrored in `src/do/session-do.ts:processSandboxEvent`.

## Bridge protocol

Events flow sandbox → DO (bridge emits, DO processes with side effects). Commands flow DO → sandbox. Both sides are pinned by a parity test:

- **Event types** defined in `src/do/sandbox-event-contract.ts` — `DO_CRITICAL_EVENTS` (execution_complete, error, snapshot_ready, push_complete, push_error), `DO_SPECIAL_HANDLED_EVENTS`, and `DO_GENERIC_HANDLED_EVENTS`
- **Command types** emitted by the DO: prompt, stop, snapshot, ack, smoke_test, file_put
- **Critical events** are ACK'd — the bridge re-sends on reconnect until the DO acknowledges

The cross-language contract is also expressed in Python at `tests/harness/protocol.py`. The parity test (`test/bridge-protocol-parity.test.ts`) fails the TypeScript build if the two sides disagree.

## How to test

```bash
cd packages/sandbox-runtime
pip install -e ".[dev]"
pytest
```

Tests are organized as:

- `tests/test_*.py` — unit tests for individual modules (bridge, entrypoint, types, auth, tools, etc.)
- `tests/harness/` — seam tests that run bridge.py against a fake control plane (real WebSocket) and mock OpenCode, no Modal or Cloudflare needed. Covers the full prompt→stream→execution_complete loop, ACK replay across reconnect, and fatal-handshake exit.

## Dependencies

- Python ≥ 3.12
- `httpx` — HTTP client for OpenCode SSE monitoring
- `websockets` — WebSocket client for DO bridge
- `pydantic` — event/type schemas
- `PyJWT[crypto]` — auth token verification
