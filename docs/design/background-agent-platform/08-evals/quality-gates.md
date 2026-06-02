# Quality Gates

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
