# Conceptual Schema

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Current State (as of 2026-06-05)

> Which tables in this target schema **exist today** vs. which are target-only. Living gap list: [`docs/gaps-and-issues/`](../../../gaps-and-issues/).

- **Provisioned (Postgres):** `user`, `session` (Better Auth), `account`, `verification`, `organization`, `member`, `invitation`, `team`, `team_member`, `apikey` — auth tables in `src/db/pg/auth-schema.ts`; `agent_runs`, `agent_run_events`, `agent_run_approvals` — `src/db/pg/schema.ts` / `src/db/agent-runs-schema.ts`; `api_key_policy`, `environment_profile`, `environment_profile_version`, `environment_setup_run`, `environment_setup_event`, `environment_issue` — `src/db/pg/schema.ts`; `session_index`, `audit_log`, `tenant_secret`, `secret_versions`, `secret_access_policies`, `provider_usage`, `github_installation`, `installation_repository` — `src/db/pg/app-schema.ts`.

- **Provisioned (D1):** none of the conceptual D1 tables (`chat_sessions`, `chat_messages`, etc.) exist in the D1 migrations (`drizzle/`). The tables that were once in D1 (`session_index`, `audit_log`, `tenant_secret`, `github_installation`, etc.) have been migrated to Postgres. The SessionDO's **private per-DO SQLite** (not a public D1 binding) holds `session`, `messages`, `events`, `artifacts`, `participants`, `sandbox_state`, `ws_client_mapping` — defined inline in `src/do/session-do.ts:initSchema()`.

- **Target-only (not yet created):** `tenants` (covered by Better Auth `organization`, not a separate table), `tenant_memberships` (covered by `member`), `api_key_usage_events`, `repositories` (partially covered by `installation_repository`), `secret_metadata` (covered by `tenant_secret` under a different name), `model_provider_keys`, `model_routes`, `model_usage_events` (partially covered by `provider_usage`), `agent_run_artifacts`, `eval_definitions`, `eval_runs`, `billing_usage`, `chat_sessions`, `chat_messages`, `message_chunks`, `session_access`, `session_summaries`, `event_cursors` — no migration exists for any of these.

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
