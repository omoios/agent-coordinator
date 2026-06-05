# OTel and Event Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Trace structure

```txt
agent_run trace
  planner span
  model call span
  tool call span
  command span
  diff span
  eval span
  pr creation span
```

## Event fields

```txt
tenant_id
run_id
workspace_id
sequence
event_type
payload
source
timestamp
trace_id
span_id
redaction_status
```

## Events power

- live UI
- run replay
- audit logs
- debugging
- billing attribution
- webhook notifications
