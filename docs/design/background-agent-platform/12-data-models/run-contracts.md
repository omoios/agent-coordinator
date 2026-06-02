# Run Contracts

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
