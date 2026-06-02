# Agent Controller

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
