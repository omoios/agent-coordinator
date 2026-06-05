# Cloudflare Stack Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Intended use

Cloudflare can host much of the frontend and API layer:

- Vite-built React frontend on Pages or Workers assets
- Workers for API endpoints
- D1 for chat/session data
- R2 for artifacts if useful
- Queues for asynchronous jobs if useful
- Durable Objects for per-run coordination if useful

## D1 role

Use D1 for edge-adjacent chat/session records:

- chat sessions
- messages
- session UI state
- session summaries
- access records
- event cursors

## Postgres role

Use Postgres for authoritative metadata:

- tenants
- users
- memberships
- API keys
- repositories
- GitHub installations
- environment profiles
- secrets metadata
- agent runs
- audit logs
- billing
- evals
- policies

## Main caution

Avoid dual-write ambiguity. Define which database owns which data.
