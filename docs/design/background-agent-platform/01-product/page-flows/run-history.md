# Run History Page

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Purpose

Run history provides auditability, replayability, and operational visibility.

## Table fields

- Run ID
- Task
- Repo
- Environment
- Actor or API key
- Status
- PR link
- Tests
- Eval result
- Runtime
- Model spend
- Sandbox provider
- Created at

## Actions

- Open run
- Replay run
- Fork run
- Export report
- Convert finding to memory
- Download artifacts

## Missing if skipped

- Agents feel unaccountable.
- Cost attribution is weak.
- Auditing is weak.
- Debugging failed runs is harder.
