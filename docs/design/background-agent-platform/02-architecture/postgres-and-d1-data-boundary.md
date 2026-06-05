# Postgres and D1 Data Boundary

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Postgres owns

```txt
tenants
users
memberships
teams
api_keys
repositories
github_installations
environment_profiles
secret_metadata
model_routes
agent_runs
audit_logs
billing_usage
eval_definitions
policy_records
```

## D1 owns

```txt
chat_sessions
chat_messages
message_chunks
session_access
session_summaries
event_cursors
```

## Cross references

D1 rows should reference Postgres IDs:

```txt
tenant_id
user_id
run_id
session_id
repo_id
```

## Retrieval flow

```txt
User requests chat logs
  -> Worker authenticates user
  -> control plane checks permission
  -> D1 retrieves messages
  -> response is filtered/redacted
```

## Concern

D1 chat logs may contain sensitive code, prompts, and model outputs. Treat them as sensitive.
