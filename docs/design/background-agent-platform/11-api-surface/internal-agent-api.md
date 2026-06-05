# Internal Agent API

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Used by sandboxes only

```txt
Authorization: Bearer <run_token>
```

## Endpoints

```txt
POST /internal/runs/:runId/bootstrap
POST /internal/runs/:runId/events
POST /internal/runs/:runId/artifacts
GET  /internal/runs/:runId/commands
POST /internal/runs/:runId/heartbeat
POST /internal/runs/:runId/complete
```

## Bootstrap returns

- run contract
- model gateway URL
- LiteLLM virtual key
- GitHub token or token reference
- environment profile
- policies
- preferences
- memory/policy context
- event stream config

## Rule

Internal agent API must not accept customer platform API keys.
