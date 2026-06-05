# Sandbox Lifecycle

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## States

```txt
queued
allocating
booting
bootstrapping
running
awaiting_approval
cancelling
completed
failed
timed_out
cleanup_pending
destroyed
```

## Heartbeat

Each sandbox should heartbeat to the control plane.

If heartbeat is lost:

1. mark run degraded
2. wait for reconnect window
3. query provider status
4. cancel if timeout exceeded
5. cleanup resources

## Cleanup revokes

- run token
- LiteLLM virtual key
- GitHub token if possible
- provider runtime
- temporary secret files
- temporary artifacts if not retained
