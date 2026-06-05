# API Key Scopes and Restrictions

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Example scopes

```txt
agents:runs:create
agents:runs:read
agents:runs:cancel
agents:runs:approve
repos:read
repos:write_branch
repos:open_pr
environments:read
environments:use
secrets:read_metadata
secrets:use_runtime
evals:read
evals:run
artifacts:read
logs:read
```

## Example restrictions

```txt
repos: repo_123 only
environments: staging only
agent modes: read_only, draft_pr
model routes: coding-default only
production secrets: false
approval bypass: false
IP allowlist: optional
```

## Dangerous permissions

Warn users before allowing:

- approval bypass
- production environment access
- secret runtime use
- branch push
- ready PR creation
- admin automation
