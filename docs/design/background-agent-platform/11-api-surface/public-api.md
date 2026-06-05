# Public API Surface

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Core endpoints

```txt
POST /v1/agent-runs
GET  /v1/agent-runs/:id
GET  /v1/agent-runs/:id/events
POST /v1/agent-runs/:id/cancel
POST /v1/agent-runs/:id/approvals/:approvalId/approve
POST /v1/agent-runs/:id/approvals/:approvalId/reject

GET  /v1/repos
GET  /v1/environments
GET  /v1/model-routes
GET  /v1/evals

POST /v1/api-keys
GET  /v1/api-keys
DELETE /v1/api-keys/:id
```

## Later endpoints

```txt
POST /v1/environment-profiles
POST /v1/evals
POST /v1/memories
POST /v1/webhooks
GET  /v1/audit-events
GET  /v1/usage
```

## Rule

All public endpoints must resolve tenant, actor, and authorization before doing work.
