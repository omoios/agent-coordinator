# Webhooks

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Events

```txt
agent_run.created
agent_run.started
agent_run.awaiting_approval
agent_run.pr_opened
agent_run.eval_failed
agent_run.completed
agent_run.failed
agent_run.cancelled
```

## Security

- signing secret per webhook endpoint
- timestamped signatures
- replay protection
- retry policy
- delivery logs
- disable on repeated failure

## Payload fields

- tenant ID
- run ID
- status
- repo
- environment
- PR URL if available
- summary
- dashboard URL
- metadata from run creation
