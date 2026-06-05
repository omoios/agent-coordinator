# Agent Controller

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Current State (as of 2026-06-05)

> What of this design is **already implemented**, and where. Everything else in this document is target design. Living gap list: [`docs/gaps-and-issues/`](../../../gaps-and-issues/).

- **Controller language — Python** — Implemented. `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` — PID-1 supervisor managing OpenCode + bridge lifecycle inside the sandbox.
- **Bridge (bidirectional command/event channel)** — Implemented. `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` — WebSocket client to the control-plane DO; heartbeat loop (30 s interval); forwards OpenCode events and handles inbound commands (`prompt`, `stop`, `snapshot`).
- **DO-side bridge event processing** — Implemented. `src/do/session-do.ts:processSandboxEvent()` — receives sandbox events, assigns `ackId` to critical events (`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`), re-sends until ACKed.
- **Sandbox spawner (Modal)** — Implemented. `packages/modal-infra/src/web_api.py` — `api_create_sandbox`, `api_warm_sandbox`, `api_snapshot_sandbox`, `api_restore_sandbox`, `api_health` endpoints; called from `src/do/session-do.ts:doSpawn()` via HMAC-authenticated `callModalCreateSandbox()`.
- **Heartbeat monitoring** — Implemented. `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py:_heartbeat_loop()` (bridge side); DO alarm-driven stale-heartbeat check at 1-minute interval (`src/do/session-do.ts`).
- **Provider-neutral SandboxProvider interface** — Partial. `src/lib/sandbox-provider.ts` defines the `create/sendCommand/stop/destroy/getStatus` interface (12-state lifecycle, matches design). Not yet wired — `doSpawn()` in `src/do/session-do.ts` is still Modal-hardwired; no adapter layer exists yet.
- **Run cancellation / orphan cleanup** — Partial. Cancellation is handled in `src/do/session-do.ts` (alarm-driven timeout + `POST /api/sessions/:id/stop`); proactive orphan GC across all sessions is not yet implemented.

## Purpose

The agent controller starts, monitors, and stops sandboxed agent runs.

It may be Python first if agent and provider SDKs fit better. Node/Hono can work if TypeScript-first infrastructure is more important.

## Responsibilities

- consume queued run requests
- choose provider adapter
- start sandbox
- pass bootstrap token
- monitor heartbeat
- stream events
- cancel runs
- cleanup orphaned sandboxes
- update run state
- collect artifacts

## Provider interface

```txt
create(input)
sendCommand(handle, command)
stop(handle)
destroy(handle)
getStatus(handle)
```

## Recommendation

Define protocol contracts so the controller can be replaced later.
