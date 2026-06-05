# Eval System

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Purpose

Evals decide whether an agent run is acceptable.

## Eval types

- rubric eval
- command eval
- diff/path eval
- security eval
- policy compliance eval
- human approval eval

## Eval definition

```txt
id
tenant_id
name
scope
kind
content
execution_when
blocks_pr
auto_iterate
max_iterations
status
version
```

## Verdicts

```txt
satisfied
needs_revision
failed
grader_error
max_iterations_reached
```

## UI surfaces

- Chat eval cards
- PR review eval summary
- Run history eval results
- Agent Rules eval bindings
