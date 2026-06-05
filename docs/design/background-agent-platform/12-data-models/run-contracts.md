# Run Contracts

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## AgentRunContract

The contract is the sandbox's source of truth.

```txt
tenant_id
workspace_id
run_id
repo
environment
model
policy
observability
callbacks
metadata
```

## Why it matters

- isolates runtime from internal DB shape
- makes provider switching easier
- makes testing easier
- makes audit easier
- reduces accidental permission expansion
