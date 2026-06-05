# Quality Gates

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Before run

- repo access allowed
- environment profile exists or setup flow approved
- API key can use selected mode
- budget exists
- secrets allowed

## During run

- command approvals
- path restrictions
- model budget
- runtime limit
- network policy

## Before PR

- tests passed
- evals passed
- no secrets detected
- diff within allowed paths
- PR title/body generated
- human approval if required

## After run

- revoke credentials
- store artifacts
- create summary
- propose memory
- send webhook
