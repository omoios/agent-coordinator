# Command Channel

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Recommended pattern

Sandbox connects outbound to the control plane.

```txt
Browser UI <-> Control Plane <-> Agent Sandbox
```

## Commands

```txt
start
cancel
approve
reject
run_command
open_pr
request_changes
```

## Guarantees needed

- authenticated run identity
- tenant binding
- sequence numbers
- idempotency keys
- acknowledgement
- timeout handling
- cancellation handling
