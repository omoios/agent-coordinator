# Billing and Metering

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Billable dimensions

- agent runs
- sandbox runtime
- concurrent sandboxes
- artifact storage
- event volume
- model gateway coordination
- premium providers
- scheduled runs
- team seats

## Attribution

Every cost should map to:

```txt
tenant
API key
user or service account
repo
environment
run
workspace
model route
sandbox provider
```
