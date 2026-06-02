# Conceptual Schema

## Postgres tables

```txt
tenants
users
tenant_memberships
teams
team_memberships

api_keys
api_key_usage_events

github_installations
repositories

environment_profiles
environment_profile_versions
environment_issues

secret_metadata
secret_versions
secret_access_policies

model_provider_keys
model_routes
model_usage_events

agent_runs
agent_run_events
agent_run_artifacts
agent_run_approvals

eval_definitions
eval_runs

audit_events
billing_usage
```

## D1 tables

```txt
chat_sessions
chat_messages
message_chunks
session_access
session_summaries
event_cursors
```

## Important indexes

- tenant_id everywhere
- run_id for events/artifacts
- api_key_id for attribution
- repo_id + environment_id
- trace_id for observability
