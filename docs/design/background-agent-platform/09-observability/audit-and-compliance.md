# Audit and Compliance

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Audit events

- user login
- API key created/revoked
- provider key added/rotated
- run created
- sandbox started
- approval requested
- approval granted/rejected
- PR opened
- policy blocked action
- credentials revoked
- artifact exported

## Audit properties

- append-only
- tenant-scoped
- actor-attributed
- trace-linked
- exportable later
